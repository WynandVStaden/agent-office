#!/usr/bin/env node
// agent-office: watch Claude Code subagents work, live, as workers in an office.
// Reads the transcripts Claude Code writes to ~/.claude/projects. It never writes to them and
// only listens on this computer. No dependencies.
// This file: startup flags, the http server, static files and the /events stream. The transcript
// reading lives in transcripts.js, the interaction links in links.js, the --demo office in demo.js,
// firing and hiring in control.js, the permanent staff in staff.js, messages, breaks, sections and floors
// in office.js. The hook that carries messages, breaks and firing into Claude is hooks/office-hook.js,
// installed by scripts/install-hook.mjs. The only writes are the POST /api/... routes below, which need the page's token, a local Origin and a
// JSON body.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const T = require("./transcripts.js"), Links = require("./links.js"), C = require("./control.js");
const O = require("./office.js"), D = require("./demo.js"), S = require("./staff.js");

const argv = process.argv.slice(2);
const flag = (n) => argv.includes("--" + n);
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
if (flag("help")) {
  console.log(`agent-office [options]
  --port 4321       port on 127.0.0.1
  --root DIR        where the transcripts live (default ~/.claude/projects)
  --session ID      only agents of this session
  --since MINUTES   only agents active in the last MINUTES (default 60)
  --private         hide file names and commands (for streaming or screenshots)
  --demo            made-up agents, no transcripts read
  --crowd N         a demo with N agents across 3 projects (implies --demo)`);
  process.exit(0);
}
const PORT = +opt("port", 4321), ROOT = opt("root", path.join(os.homedir(), ".claude", "projects"));
const SESSION = opt("session", ""), SINCE = +opt("since", 60) * 60e3, PRIVATE = flag("private");
const CROWD = Math.max(0, parseInt(opt("crowd", "0"), 10) || 0), DEMO = flag("demo") || CROWD > 0;
T.configure({ root: ROOT, session: SESSION, since: SINCE, private: PRIVATE, demo: DEMO, start: Date.now() });

// A fresh secret per start; the page reads it from index.html and sends it back on fire/hire.
// control.js makes it (Control.TOKEN) so its own checks agree; this is only the fallback.
let TOKEN = typeof C.TOKEN === "string" && C.TOKEN ? C.TOKEN : crypto.randomBytes(24).toString("hex");
// The office key: other accounts on this Mac can reach 127.0.0.1 too, so outside --demo the page,
// /events and the API need the key. It lives in ~/.agent-office/key (only you can read it) and the
// start-up line prints a link with it; the first visit swaps it for a cookie. Kept across restarts
// so an open tab or headset bookmark keeps working. The page's fire/hire token is the same key.
const readKey = (f) => { try { const k = fs.readFileSync(f, "utf8").trim(); return /^[0-9a-f]{48}$/.test(k) && (fs.statSync(f).mode & 0o077) === 0 ? k : ""; } catch { return ""; } };
function loadKey() {
  const dir = path.join(os.homedir(), ".agent-office"), f = path.join(dir, "key");
  const had = readKey(f); if (had) return had;
  const k = crypto.randomBytes(24).toString("hex"), tmp = `${f}.${process.pid}.tmp`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(tmp, k + "\n", { mode: 0o600 }); fs.chmodSync(tmp, 0o600);
  try { fs.linkSync(tmp, f); fs.unlinkSync(tmp); return k; }   // only one of two servers starting together makes it
  catch { const other = readKey(f); if (other) { fs.unlinkSync(tmp); return other; } }
  fs.renameSync(tmp, f); return k;
}
const LOCKED = require.main === module && !DEMO;
if (LOCKED) TOKEN = loadKey();
const cookieName = () => `office_key_${portOf()}`;
function cookieOf(req) {
  for (const part of String(req.headers.cookie || "").split(";")) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i).trim() === cookieName()) return part.slice(i + 1).trim(); }
  return "";
}
const keyed = (req) => !LOCKED || same(cookieOf(req), TOKEN);
const fn = (o, n) => (o && typeof o[n] === "function" ? o[n] : null);

// The page's view, plus fired/hired wherever transcripts.js has not passed them through yet:
// from the agent itself (demo sets them) or from control.js (firedInfo).
function view() {
  const v = T.view();
  if (!v || !Array.isArray(v.agents)) return v;
  const info = fn(C, "firedInfo");
  let hired = {}; try { hired = (fn(C, "state") && C.state().hired) || {}; } catch { hired = {}; }
  for (const o of v.agents) {
    const a = T.agents.get(o.id) || {};
    if (o.fired === undefined) {
      let f = a.fired ? { firedAt: a.firedAt } : null;
      if (!f && info) { try { f = info(o.id); } catch { f = null; } }
      if (f) { o.fired = true; if (o.firedAt === undefined) o.firedAt = +f.firedAt || 0; }
    }
    if (o.hired === undefined && (a.hired || Object.prototype.hasOwnProperty.call(hired, o.id))) o.hired = true;
  }
  return v;
}
const clients = new Set();
// every push is the whole state, so a tab that has not read the last one yet just skips this one
function push() { const s = `data: ${JSON.stringify(view())}\n\n`; for (const c of clients) if (!c.writableNeedDrain) c.write(s); }

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".json": "application/json; charset=utf-8" };
const PUB = path.join(__dirname, "public"), INDEX = path.join(PUB, "index.html");
const MAX_BODY = 16 * 1024;
// The page only ever runs its own script files: HTML that slips into it from a transcript cannot run or call out
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const send = (res, status, obj) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); res.end(JSON.stringify(obj)); };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const portOf = () => (server.address() && server.address().port) || PORT;
// the token goes into index.html as <meta name="office-token">
function withToken(html) {
  const inj = fn(C, "injectToken");
  if (inj) { try { const out = inj(html); if (typeof out === "string" && out.includes(TOKEN)) return out; } catch { /* fall back */ } }
  return html.replace(/<meta charset="utf-8">/i, (m) => `${m}\n<meta name="office-token" content="${TOKEN}">`);
}

// A write from our own page: right token, a local Origin (or Referer) on our port, a JSON body
function allowed(req, port) {
  if (!same(req.headers["x-office-token"] || "", TOKEN)) return false;
  if (!/^application\/json\s*(;|$)/i.test(String(req.headers["content-type"] || ""))) return false;
  const ours = [`http://localhost:${port}`, `http://127.0.0.1:${port}`], origin = req.headers.origin, ref = req.headers.referer;
  if (origin !== undefined) return ours.includes(String(origin));
  return typeof ref === "string" && ours.some((o) => ref === o || ref.startsWith(o + "/"));
}
// Each route returns { status, body }. control.js hands fire and hire to demo.js itself under --demo;
// the rest goes to demo.js here, so a demo never touches a real file.
const ROUTES = { fire: C.fire, hire: C.hire, staff: S.api };
for (const what of ["message", "break", "section", "project"]) ROUTES[what] = (DEMO ? D : O)[what];
function api(req, res, url) {
  const what = url.slice(5), run = Object.prototype.hasOwnProperty.call(ROUTES, what) ? ROUTES[what] : null;
  if (!run) return send(res, 404, { ok: false, error: "not found" });
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return send(res, 405, { ok: false, error: "use POST" }); }
  if (!keyed(req) || !allowed(req, portOf())) { req.resume(); return send(res, 403, { ok: false, error: "forbidden" }); }
  const chunks = []; let size = 0, over = false;
  req.on("data", (d) => { if (over) return; size += d.length; if (size > MAX_BODY) { over = true; send(res, 413, { ok: false, error: "body too large" }); req.destroy(); } else chunks.push(d); });
  req.on("error", () => {});
  req.on("end", async () => {
    if (over) return;
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(res, 400, { ok: false, error: "bad JSON" }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return send(res, 400, { ok: false, error: "expected a JSON object" });
    let status = 500, out = { ok: false, error: "failed" };
    try { ({ status, body: out } = await run(body)); } catch (e) { console.error("agent-office:", what, (e && e.message) || e); }
    send(res, status, out);
    if (status < 300) try { push(); } catch { /* the next push tries again */ }
  });
}

const server = http.createServer((req, res) => {
  // only answer pages opened on this computer: transcripts are private
  const host = String(req.headers.host || "").replace(/:\d+$/, "");
  if (!["127.0.0.1", "localhost"].includes(host)) { res.writeHead(403); return res.end("local only"); }
  let full; try { full = new URL(req.url, "http://localhost"); } catch { res.writeHead(400); return res.end(); }   // "//" does not parse
  const url = full.pathname;
  // the start-up link: ?key=... becomes a cookie for this port, then a clean address
  if (LOCKED && (url === "/" || url === "/index.html") && full.searchParams.has("key")) {
    if (!same(full.searchParams.get("key") || "", TOKEN)) { res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Wrong key. Use the link agent-office printed when it started."); }
    res.writeHead(303, { Location: "/", "Set-Cookie": `${cookieName()}=${TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`, "Cache-Control": "no-store" });
    return res.end();
  }
  // decided from the file it ends up at: "/.//index.html" is the page too, and the page holds the key
  // (so is "/Index.html": the Mac's disk does not care about case)
  const f = path.join(PUB, url === "/" ? "index.html" : path.normalize(url)), page = f.toLowerCase() === INDEX.toLowerCase();
  if ((page || url === "/events") && !keyed(req)) {
    res.writeHead(401, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(`<!doctype html><meta charset="utf-8"><title>Agent Office</title><body style="font:18px system-ui;background:#111;color:#ddd;padding:3em"><h1>Agent Office is locked</h1><p>Open the link <b>agent-office</b> printed when it started (it ends in <code>?key=…</code>).<br>You only need it once per browser.</p>`);
  }
  if (url === "/api" || url.startsWith("/api/")) return api(req, res, url);
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { Allow: "GET, HEAD" }); return res.end(); }
  if (url === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    clients.add(res); res.write(`data: ${JSON.stringify(view())}\n\n`); res.on("close", () => clients.delete(res)); return;
  }
  if (!f.startsWith(PUB + path.sep) || !TYPES[path.extname(f)]) { res.writeHead(404); return res.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end(); }
    if (page) d = Buffer.from(withToken(String(d)));
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin", ...(page && { "Content-Security-Policy": CSP }) }); res.end(d);
  });
});
// control.js learns the flags and how to push; it must not spawn or write anything from this alone
try { if (fn(C, "configure")) C.configure({ demo: DEMO, port: PORT, push, transcripts: T, staff: S }); S.configure({ demo: DEMO, transcripts: T }); if (!DEMO) O.configure(); } catch (e) { console.error("control.js configure failed:", e && e.message); }
// The key is only printed to a terminal: started by a script or an agent, the output ends up in a log or transcript
// and the address is 127.0.0.1: "localhost" may mean ::1 first, where another account could listen and collect the key
const hello = () => DEMO ? `http://localhost:${PORT} (demo)` : process.stdout.isTTY ? `http://127.0.0.1:${PORT}/?key=${TOKEN}\n  (open this link once per browser; the key is in ~/.agent-office/key)`
  : `http://127.0.0.1:${PORT}\n  (first visit in a browser: add /?key= and the text in ~/.agent-office/key)`;
// an odd transcript must not take the server down; say each new problem once
let lastErr = "";
const safely = (f) => () => { try { return f(); } catch (e) { const m = String((e && e.message) || e); if (m !== lastErr) console.error("agent-office:", (lastErr = m)); return false; } };
// each on its own: transcripts that keep failing must not stop messages, breaks or the staff
const POLLS = [() => T.poll(), () => O.poll(), () => S.poll()].map(safely);
function tick() { let any = false; for (const p of POLLS) if (p()) any = true; if (any) safely(push)(); return any; }
function begin() {
  console.log(`agent-office on ${hello()}`);
  if (DEMO) return D.demo(push, { crowd: CROWD });
  POLLS[0](); POLLS[1](); setInterval(tick, 500); setInterval(safely(push), 15000);
}
// Nothing is read or started before the port is ours: a second start on a busy port must not wake a hired run and then quit
if (require.main === module) {
  server.once("error", (e) => { console.error(e.code === "EADDRINUSE" ? `agent-office: port ${PORT} is in use. Is the office open already? Else choose another with --port.` : `agent-office: ${e.message}`); process.exit(1); });
  server.listen(PORT, "127.0.0.1", begin);
}
// the old single-file API, for anything that still requires server.js
module.exports = { server, push, tick, clients, TOKEN, allowed, officeView: view, activity: T.activity, titleOf: T.titleOf, feed: T.feed, blank: T.blank, readTail: T.readTail, settle: T.settle, view: T.view, pollLeads: T.pollLeads, agents: T.agents, leads: T.leads, links: Links.links, touches: Links.touches, LINK_MS: Links.LINK_MS, HANDOFF_MS: Links.HANDOFF_MS };
