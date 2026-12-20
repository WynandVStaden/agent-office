// Fire and hire: what the page's Fire and Hire buttons ask the server to do.
// Fire: add the agent to ~/.agent-office/fired.json (the PreToolUse hook in hooks/office-hook.js, or the older
// hooks/fire-hook.js, reads it and stops the agent at its next tool call) and SIGTERM it if this server started it.
// Hire: start `claude -p` in a project's folder and track the run so transcripts.js can show it. The route goes
// through staff.js first (hireRoute), so somebody free from the break room plays the run before anybody new is hired.
// Resume: a finished run goes on with a message (`claude -p --resume`), same id, same log.
// server.js checks the token, Origin and JSON before calling fire()/hire() (checkRequest is the same check).
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const { spawn, execFileSync } = require("child_process");
const { EventEmitter } = require("events");
const Roles = require("./roles.js");

const TOKEN = crypto.randomBytes(24).toString("hex");
const MAX_BODY = 16 * 1024, MAX_HIRED = 6, KEEP_MS = 24 * 3600e3, KEEP_LOG_MS = 7 * KEEP_MS;
const events = new EventEmitter();
const NAMES = ["Ada", "Bram", "Cleo", "Dex", "Esme", "Finn", "Gus", "Hana", "Ivo", "Juno", "Kai", "Lena", "Milo", "Nora", "Otis", "Pia", "Quin", "Rosa", "Sami", "Tova"];

// ---- files ----
const dir = () => path.join(os.homedir(), ".agent-office");
const firedFile = () => path.join(dir(), "fired.json");
const hiredFile = () => path.join(dir(), "hired.json");
const runsDir = () => path.join(dir(), "runs");
function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } }
function writeAtomic(f, obj) {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = `${f}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 }); fs.renameSync(tmp, f); }
  catch (e) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw e; }
}
// Several servers (other ports) share these files: change one only while holding its lock, so no change is lost.
// Held for a few ms; one left behind by a killed server counts for 3 s, and nobody waits longer than that.
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function claimFile(f, staleMs) {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  for (let i = 0; i < 2; i++) {
    try { fs.closeSync(fs.openSync(f, "wx", 0o600)); return true; } catch (e) { if (e.code !== "EEXIST") throw e; }
    try { if (Date.now() - fs.statSync(f).mtimeMs < staleMs) return false; fs.unlinkSync(f); } catch { /* gone just now */ }
  }
  return false;
}
const unclaim = (f) => { try { fs.unlinkSync(f); } catch { /* gone */ } };
function locked(f, work) {
  const lock = f + ".lock", t = Date.now(); let mine = false;
  try { while (!(mine = claimFile(lock, 3000)) && Date.now() - t < 4000) nap(5); } catch { /* cannot write there: the work itself says so */ }
  try { return work(); } finally { if (mine) unclaim(lock); }
}
function prune(map, now = Date.now()) {
  const out = Object.create(null);   // looked up by agent id: nothing may be in it by itself
  if (map && typeof map === "object" && !Array.isArray(map)) for (const [k, v] of Object.entries(map)) if (v && now - (+v.firedAt || 0) < KEEP_MS) out[k] = v;
  return out;
}

// ---- request checks ----
function safeEq(a, b) {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function checkRequest(req, port, token = TOKEN) {
  const h = req.headers || {}, no = (error) => ({ ok: false, status: 403, error });
  if (req.method !== "POST") return { ok: false, status: 405, error: "POST only" };
  if (!safeEq(h["x-office-token"], token)) return no("bad token");
  const allowed = [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
  if (h.origin != null) { if (!allowed.includes(String(h.origin))) return no("bad origin"); }
  else if (h.referer != null) { const r = String(h.referer); if (!allowed.some((o) => r === o || r.startsWith(o + "/"))) return no("bad referer"); }
  else return no("no origin");
  if (!/^application\/json\s*(;|$)/i.test(String(h["content-type"] || ""))) return no("JSON only");
  return { ok: true };
}
function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const fail = (status, error) => { const e = new Error(error); e.status = status; reject(e); };
    if (+req.headers["content-length"] > max) { req.resume(); return fail(413, "too large"); }
    const parts = []; let n = 0, over = false;
    req.on("data", (c) => { if (over) return; n += c.length; if (n > max) { over = true; return fail(413, "too large"); } parts.push(c); });
    req.on("end", () => { if (over) return; let o; try { o = JSON.parse(Buffer.concat(parts).toString("utf8") || "null"); } catch { return fail(400, "bad JSON"); } if (!o || typeof o !== "object" || Array.isArray(o)) return fail(400, "bad JSON"); resolve(o); });
    req.on("error", () => fail(400, "read error"));
  });
}

// ---- hired runs ----
const runs = new Map();   // id ("hired-<key>") -> run (child kept off the record)
// a session id goes on claude's command line after --resume: one that starts with "-" would pass for an option
const SESSION = /^\w[\w-]{0,127}$/;
const children = new Map();   // id -> ChildProcess
const encodeCwd = (cwd) => String(cwd || "").replace(/[^A-Za-z0-9]/g, "-");
const transcriptOf = (r) => r.sessionId && r.cwd ? path.join(os.homedir(), ".claude", "projects", encodeCwd(r.cwd), r.sessionId + ".jsonl") : "";
const record = (r) => ({ id: r.id, key: r.key, pid: r.pid, sessionId: r.sessionId, name: r.name, dept: r.dept, project: r.project, cwd: r.cwd, task: r.task || "", log: r.log || "", startedAt: r.startedAt, resumedAt: r.resumedAt || 0, done: r.done && !r.launching, exitedAt: r.exitedAt, code: r.code });
const bornAt = (r) => r.resumedAt || r.startedAt || 0;   // when its current process started
const lastAt = (r) => Math.max(r.exitedAt || 0, bornAt(r));
const saveHired = () => locked(hiredFile(), writeHired);
function writeHired() {
  const now = Date.now();
  for (const [id, r] of runs) if (r.done && !r.launching && now - lastAt(r) > KEEP_MS) runs.delete(id);
  // another server (other port) keeps its runs in the same file: leave those in
  const old = readJson(hiredFile(), []), list = Array.isArray(old) ? old : [];
  for (const r of runs.values()) takeNewer(r, list);
  const others = list.filter((r) => r && typeof r.id === "string" && !runs.has(r.id) && now - lastAt(r) <= KEEP_MS);
  try { writeAtomic(hiredFile(), [...others, ...[...runs.values()].map(record)]); } catch { /* best effort */ }
}
// another server restarted this run since we last looked: go by its record
function takeNewer(r, list) {
  const d = !r.launching && r.done && Array.isArray(list) && list.find((x) => x && x.id === r.id);
  if (!d || !(d.resumedAt > bornAt(r)) || !Number.isInteger(d.pid) || d.pid <= 0) return;
  Object.assign(r, { pid: d.pid, resumedAt: d.resumedAt, done: !!d.done, exitedAt: +d.exitedAt || 0, adopted: true });
  if (SESSION.test(d.sessionId || "")) r.sessionId = d.sessionId;
}
// run logs nobody has written to for a week go; one of a run still going stays
function sweepLogs(now = Date.now()) {
  let list = []; try { list = fs.readdirSync(runsDir()); } catch { return; }
  for (const f of list) {
    const r = runs.get(f.replace(/\.jsonl$/, "")), p = path.join(runsDir(), f);
    if (!/^[\w-]+\.(jsonl|starting|prompt)$/.test(f) || (r && !r.done)) continue;
    try { if (now - fs.statSync(p).mtimeMs > KEEP_LOG_MS) fs.unlinkSync(p); } catch { /* gone */ }
  }
}
// Is this pid still the run we started, or has the number gone to another process since (a reboot)?
// Asked once, when a run is adopted: after that its pid is looked at every half second.
function sameProcess(r) {
  if (process.platform === "win32") return true;
  let out = ""; try { out = String(execFileSync("ps", ["-o", "lstart=", "-p", String(r.pid)], { env: { ...process.env, LC_ALL: "C" }, stdio: ["ignore", "pipe", "ignore"], timeout: 2000 })).trim(); } catch { return true; }
  const t = Date.parse(out); return !t || Math.abs(t - bornAt(r)) < 60e3;
}
// runs from an earlier server: shown, never signalled (the pid may belong to someone else now)
let loaded = false;
function loadHired() {
  if (loaded) return; loaded = true;
  const list = readJson(hiredFile(), []), now = Date.now();
  if (Array.isArray(list)) for (const r of list) {
    if (!r || typeof r.id !== "string" || !/^hired-[\w-]{1,64}$/.test(r.id) || runs.has(r.id) || now - lastAt(r) > KEEP_MS) continue;
    // only the user writes ~/.agent-office, but a bad entry must not point the transcript reader anywhere
    if (r.sessionId && !SESSION.test(String(r.sessionId))) r.sessionId = "";
    if (typeof r.cwd !== "string" || !path.isAbsolute(r.cwd)) r.cwd = "";
    if (!(Number.isInteger(r.pid) && r.pid > 0)) r.pid = 0;
    if (typeof r.log !== "string" || (r.log && path.dirname(r.log) !== runsDir())) r.log = "";
    let alive = false; if (!r.done && r.pid) try { process.kill(r.pid, 0); alive = sameProcess(r); } catch { /* gone */ }
    runs.set(r.id, Object.assign({}, r, { adopted: true, seen: !!r.sessionId, done: !alive, exitedAt: alive ? 0 : r.exitedAt || now }));
  }
  sweepLogs(now);
}
// a run from an earlier server has no child to report its exit: check its pid again
let hiredSig = "";
function recheck() {
  let changed = false, sig = ""; try { const s = fs.statSync(hiredFile()); sig = [s.ino, s.size, s.mtimeMs].join(); } catch { /* none yet */ }
  if (sig !== hiredSig) { hiredSig = sig; const list = readJson(hiredFile(), []); for (const r of runs.values()) takeNewer(r, list); }
  for (const r of runs.values()) {
    if (r.done || !r.adopted) continue;
    if (readSession(r)) changed = true;
    let alive = false; if (r.pid) try { process.kill(r.pid, 0); alive = true; } catch { /* gone */ }
    if (!alive) { r.done = true; r.exitedAt = Date.now(); changed = true; }
  }
  if (changed) saveHired();
}
function hiredRuns() { loadHired(); recheck(); return [...runs.values()].map((r) => Object.assign(record(r), { transcript: transcriptOf(r), canResume: canResume(r) })); }
// hires still running (also ones adopted from an earlier server) plus ones starting right now
let starting = 0;
const running = () => [...runs.values()].filter((r) => !r.done).length + starting;

// ---- fire ----
const bare = (id) => String(id).replace(/^(agent|hired)-/, "");
let cache = { mtime: -1, map: {} };
function firedMap() {
  let m = 0; try { m = fs.statSync(firedFile()).mtimeMs; } catch { cache = { mtime: 0, map: {} }; return cache.map; }
  if (m !== cache.mtime) cache = { mtime: m, map: prune(readJson(firedFile(), {})) };
  return cache.map;
}
function firedInfo(id) {
  if (!id) return null;
  const map = firedMap(), v = map[id] || map[bare(id)];
  return v ? { firedAt: v.firedAt, name: v.name } : null;
}
function fire(id, ctx = {}) {
  id = String(id || "");
  if (!/^[\w.:-]{1,128}$/.test(id)) return { ok: false, status: 400, error: "bad id" };
  loadHired();
  const a = ctx.agents && typeof ctx.agents.get === "function" ? ctx.agents.get(id) : null, r = runs.get(id);
  if (!a && !r) return { ok: false, status: 404, error: "no such agent" };
  if ((a && a.fired) || firedInfo(id)) return { ok: true, id, name: String((r && r.name) || (a && a.name) || "agent"), already: true };
  // being asked back right now: fired all the same, and launch() stops it as soon as it is up
  const coming = !!(r && r.launching);
  if (!coming && ((a && a.done) || (r && r.done))) return { ok: false, status: 409, error: String((a && a.name) || (r && r.name) || "That agent") + " has already left" };
  const name = String((r && r.name) || (a && a.name) || "agent").slice(0, 60), firedAt = Date.now();
  const entry = { firedAt, name };
  if (r) readSession(r);   // fired within its first moments: the id may be in the log already
  try {
    locked(firedFile(), () => {
      const map = prune(readJson(firedFile(), {}), firedAt);
      map[id] = entry; map[bare(id)] = entry; if (r && r.sessionId) map[r.sessionId] = entry;
      writeAtomic(firedFile(), map);
    });
  } catch (e) { return { ok: false, status: 500, error: "could not save: " + e.code }; }
  cache = { mtime: -1, map: {} };
  const child = children.get(id), killed = !!(child && r && !r.done) && stop(child);
  events.emit("fired", { id, name, firedAt });
  return { ok: true, id, name, firedAt, killed };
}

// the run leads its own process group (detached): stop it and the commands it started
function stop(child) {
  try { process.kill(-child.pid, "SIGTERM"); return true; } catch { try { return child.kill("SIGTERM"); } catch { return false; } }
}

// ---- hire ----
function defaultCwdOf(agents) {
  return (project) => {
    if (!agents || typeof agents.values !== "function") return "";
    for (const a of agents.values()) if (a && a.project === project && a.cwd) return a.cwd;
    return "";
  };
}
const isDept = (dept, project) => (typeof Roles.isDept === "function" ? !!Roles.isDept(dept, project) : Roles.DEPT_IDS.includes(dept));
function validateHire(body, cwdOf, realOf, maxTask = 2000) {
  const bad = (error) => ({ ok: false, status: 400, error });
  if (!body || typeof body !== "object") return bad("bad body");
  const project = typeof body.project === "string" ? body.project : "", dept = typeof body.dept === "string" ? body.dept : "";
  const task = typeof body.task === "string" ? body.task.trim() : "";
  if (!project) return bad("project required");
  if (task.length < 1 || task.length > maxTask) return bad(`task must be 1-${maxTask} characters`);
  let name = "";
  if (body.name != null && body.name !== "") {
    if (typeof body.name !== "string" || !/^[A-Za-z0-9 -]{1,24}$/.test(body.name) || !body.name.trim()) return bad("name: 1-24 letters, digits, spaces or -");
    name = body.name.trim().replace(/\s+/g, " ");
  }
  let cwd = ""; try { cwd = String((cwdOf && cwdOf(project)) || ""); } catch { cwd = ""; }
  if (!cwd) return bad("unknown project");
  try { if (!fs.statSync(cwd).isDirectory()) return bad("project folder missing"); } catch { return bad("project folder missing"); }
  // under --private the page shows "Project N": keep the real project name
  let real = project; if (typeof realOf === "function") { try { real = realOf(project) || project; } catch { real = project; } }
  if (!isDept(dept, real)) return bad("unknown section");
  return { ok: true, spec: { project: real, dept, task, name, cwd } };
}
function hire(body, ctx = {}) {
  loadHired(); recheck();
  const v = validateHire(body, typeof ctx.cwdOf === "function" ? ctx.cwdOf : defaultCwdOf(ctx.agents), ctx.realOf, ctx.maxTask);
  if (!v.ok) return Promise.resolve(v);
  if (running() >= MAX_HIRED) return Promise.resolve(full());
  const s = v.spec, key = crypto.randomBytes(5).toString("hex"), id = "hired-" + key;
  const name = s.name || NAMES[(runs.size + crypto.randomBytes(1)[0]) % NAMES.length];
  const head = s.task.split("\n")[0].replace(/\|/g, "/").slice(0, 160);
  const r = { id, key, pid: 0, sessionId: "", name, dept: s.dept, project: s.project, cwd: s.cwd, task: s.task.slice(0, 160), log: path.join(runsDir(), id + ".jsonl"), startedAt: Date.now(), done: false, exitedAt: 0, code: null };
  return launch(r, `Agent: ${name} | ${head}\n\n${ctx.wrap ? ctx.wrap(s.task) : s.task}`, [], ctx).then((out) => (out.ok ? { ok: true, id, name, pid: r.pid } : out));
}
const full = () => ({ ok: false, status: 429, error: `at most ${MAX_HIRED} hires at once` });

// Runs started from inside Claude Code must not think they are part of that session: drop what it
// tells its own children, keep the user's settings (CLAUDE_CONFIG_DIR, CLAUDE_CODE_USE_BEDROCK, ...).
const SESSION_ENV = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_\w+|CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SIMPLE|SSE_PORT|REMOTE|EAGER_FLUSH|REPORT_FINDINGS|ACCOUNT_UUID|ORGANIZATION_UUID|USER_EMAIL|DESKTOP_\w+|CHILD_\w+|SESSION_\w+|PARENT_\w+|HOST_\w+|MESSAGING_\w+|EMIT_\w+|STARTER_\w+|STARTUP_\w+|TERMINAL_MCP_\w+|SDK_\w+|ENABLE_SDK_\w+|ENABLE_ASK_\w+))$/;
function childEnv(env = process.env) { const out = {}; for (const [k, v] of Object.entries(env)) if (!SESSION_ENV.test(k)) out[k] = v; return out; }

// The prompt as an open file to read from, already without a name (only you could read it before that). Unlike a pipe it is
// complete from the start: nothing breaks when the child ends early or this server stops.
function promptFile(prompt) {
  const f = path.join(runsDir(), `${crypto.randomBytes(6).toString("hex")}.prompt`);
  try { fs.writeFileSync(f, prompt, { mode: 0o600, flag: "wx" }); return fs.openSync(f, "r"); } finally { unclaim(f); }
}
// Start the claude process of run r. It writes to a log file of its own and gets its own process
// group, so it keeps going when this server stops or restarts; the session id is read from that file.
// The prompt goes in through stdin: a command line can be read by every account on this computer (ps).
// The slot is held and r.launching set before anything else happens, so nothing can start it twice.
function launch(r, prompt, more, ctx) {
  starting++; r.launching = true;
  const release = () => { if (r.launching) { r.launching = false; starting--; } };
  const fail = (what, e) => { release(); return { ok: false, status: 500, error: `could not ${what}: ${e.code || e.message}` }; };
  let fd = -1, from = 0, input = -1;
  try { fs.mkdirSync(runsDir(), { recursive: true, mode: 0o700 }); fd = fs.openSync(r.log, "a", 0o600); from = fs.fstatSync(fd).size; }
  catch (e) { return Promise.resolve(fail("create the run log", e)); }
  const shut = () => { for (const x of [fd, input]) if (x >= 0) try { fs.closeSync(x); } catch { /* closed */ } };
  try { input = promptFile(prompt); } catch (e) { shut(); return Promise.resolve(fail("pass on the task", e)); }
  return new Promise((resolve) => {
    let child, up = false, timer = null;
    const args = ["-p", ...more, "--permission-mode", "auto", "--output-format", "stream-json", "--verbose"];
    try { child = spawn(process.env.CLAUDE_BIN || "claude", args, { cwd: r.cwd, env: childEnv(), stdio: [input, fd, fd], shell: false, detached: true }); }
    catch (e) { shut(); return resolve(fail("start claude", e)); }
    shut();   // the child has its own copies
    const changed = () => { if (ctx.onChange) try { ctx.onChange(); } catch { /* ignore */ } };
    const finish = (code) => {
      if (r.done || children.get(r.id) !== child) return;
      children.delete(r.id); clearInterval(timer); readSession(r);
      Object.assign(r, { done: true, exitedAt: Date.now(), code });
      saveHired(); events.emit("exit", record(r)); changed();
    };
    child.on("error", (e) => (up ? finish(null) : resolve(fail("start claude", e))));
    child.on("spawn", () => {
      up = true; release();
      Object.assign(r, { pid: child.pid, done: false, exitedAt: 0, code: null, adopted: false, logFrom: from, seen: false });
      runs.set(r.id, r); children.set(r.id, child); saveHired(); sweepLogs();
      if (firedInfo(r.id)) stop(child);   // fired while it was starting
      timer = setInterval(() => { if (r.seen || r.done) return clearInterval(timer); if (readSession(r)) { saveHired(); events.emit("session", record(r)); changed(); } }, 500);
      if (timer.unref) timer.unref();
      events.emit(r.resumedAt ? "resumed" : "hired", record(r));
      resolve({ ok: true, id: r.id, name: r.name, pid: r.pid });
    });
    child.on("exit", (code, sig) => finish(code != null ? code : sig));
  });
}

// ---- resume ----
const canResume = (r) => !!(r.done && !r.launching && SESSION.test(r.sessionId || "") && r.cwd && r.log && !firedInfo(r.id));
// Go on with a finished run. { ok:false, busy:true } when it is (or just was) started again already.
function resume(id, prompt, ctx = {}) {
  loadHired(); recheck();
  const r = runs.get(String(id)); if (!r) return Promise.resolve({ ok: false, status: 404, error: "no such agent" });
  const busy = { ok: false, busy: true, status: 409, error: r.name + " is working" };
  if (!r.done || r.launching) return Promise.resolve(busy);
  // two servers may both want to: only the holder of this file starts it, and the other then sees the new record
  const claim = path.join(runsDir(), r.id + ".starting");
  try { if (!claimFile(claim, 60e3)) return Promise.resolve(busy); } catch (e) { return Promise.resolve({ ok: false, status: 500, error: "could not start claude: " + (e.code || e.message) }); }
  const hold = config.staff ? config.staff.hold(r.id) : { release() {} };
  if (hold.error) { unclaim(claim); return Promise.resolve({ ...busy, error: hold.error }); }
  return resumeClaimed(r, prompt, ctx, busy).finally(() => { hold.release(); unclaim(claim); });
}
async function resumeClaimed(r, prompt, ctx, busy) {
  takeNewer(r, readJson(hiredFile(), [])); recheck();
  if (!r.done) return busy;
  if (!canResume(r)) return { ok: false, status: 409, error: r.name + " cannot be asked back" };
  if (running() >= MAX_HIRED) return full();
  const before = r.resumedAt; r.resumedAt = Date.now();
  return launch(r, prompt, ["--resume", r.sessionId], ctx).then((out) => { if (!out.ok) r.resumedAt = before; return out; });
}
// Did the run say anything since it was last started? A resume that could not even begin did not.
function answered(id) {
  const r = runs.get(id); if (!r || !r.log) return false;
  return headOf(r.log, r.logFrom).some((o) => o.type === "assistant");
}
// the JSON lines in the first 256 KB of a log from byte `from` on
function headOf(file, from = 0) {
  let text = ""; try { const fd = fs.openSync(file, "r"), b = Buffer.alloc(256 * 1024); try { text = b.toString("utf8", 0, fs.readSync(fd, b, 0, b.length, from)); } finally { fs.closeSync(fd); } } catch { return []; }
  const out = []; for (const line of text.split("\n")) try { const o = JSON.parse(line); if (o && typeof o === "object") out.push(o); } catch { /* partial or not JSON */ }
  return out;
}
// the session id from the first stream-json lines since the run was last started; true when found
function readSession(r) {
  if (r.seen || !r.log) return false;
  const o = headOf(r.log, r.logFrom).find((x) => typeof x.session_id === "string" && SESSION.test(x.session_id));
  if (o) { r.seen = true; r.sessionId = o.session_id; }
  return !!o;
}

// ---- what server.js calls (see BOARD: Gate) ----
// configure({ demo, port, push, transcripts }): called once, also when a test merely requires
// server.js, so it must not spawn or write anything.
const config = { demo: false, port: 0, push: null, transcripts: null, staff: null };
// why a finished run cannot be asked back: the employee who played it (staff.js) has another job now; else ""
const staffBusy = (id) => (config.staff && id ? config.staff.busy(String(id)) : "");
function configure(o) { Object.assign(config, o || {}); return config; }
const notify = () => { if (typeof config.push === "function") try { config.push(); } catch { /* ignore */ } };
function cwdOf(project) {
  const T = config.transcripts;
  if (T && typeof T.cwdOf === "function") { try { return T.cwdOf(project) || ""; } catch { return ""; } }
  return defaultCwdOf(T && T.agents)(project);
}
// under --private the page hides names made of several words (they are the task): so do the replies
const shownName = (name) => { const T = config.transcripts; return T && T.config && T.config.private && /\s/.test(name) ? "This agent" : name; };
const reply = (out) => { const { status, ...body } = out; return { status: out.ok ? 200 : status || 400, body: out.ok ? body : { ok: false, error: body.error } }; };
const demoMod = () => { try { return require("./demo.js"); } catch { return {}; } };
// fire({ id }) -> { status, body }
function fireRoute(body) {
  body = body || {};
  if (config.demo) { const d = demoMod(); if (typeof d.fire === "function") { const r = d.fire(String(body.id || "")); if (r.ok && config.staff) config.staff.dismiss(r.id); return r; } return { status: 501, body: { ok: false, error: "not in demo" } }; }
  const T = config.transcripts, r = fire(body.id, { agents: T && T.agents });
  if (r.ok) { markFired(T && T.agents, r); if (config.staff) config.staff.dismiss(r.id); }
  if (r.name) r.name = shownName(r.name);
  const a = !r.ok && T && T.agents && T.agents.get(String(body.id)); if (a && a.name) r.error = r.error.replace(a.name, (n) => shownName(n));
  return reply(r);
}
// hire({ project, dept, task, name?, staff?, fresh? }) -> Promise<{ status, body }>. With staff.js everybody who is hired is an
// employee: the one that was asked for, else somebody who is free, else somebody new
async function hireRoute(body, more) {
  body = body || {};
  if (config.staff) return body.staff !== undefined ? config.staff.hireFor(body.staff, body) : config.staff.assign(body, more);
  if (config.demo) { const d = demoMod(); return typeof d.hire === "function" ? d.hire(body) : { status: 501, body: { ok: false, error: "not in demo" } }; }
  return reply(await hire(body, hireCtx(more)));
}
// what a hire from the page needs to know; office.js adds to it
function hireCtx(more) {
  const T = config.transcripts, realOf = T && T.config && T.config.private && typeof T.realProject === "function" ? T.realProject : null;
  return { cwdOf, realOf, onChange: notify, ...more };
}
// the agent shows "<name> was fired" right away (transcripts.js may overwrite kind/text on its next line)
function markFired(agents, r) {
  const a = agents && typeof agents.get === "function" ? agents.get(r.id) : null; if (!a) return;
  if (r.already) return;
  a.fired = true; a.firedAt = r.firedAt; a.kind = "fired"; a.text = "was fired";
  if (Array.isArray(a.log)) { a.log.push({ t: r.firedAt, kind: "fired", text: a.text }); if (a.log.length > 40) a.log.shift(); }
}
// state() -> { fired: { id: { firedAt, name } }, hired: { id: { name, dept, project, startedAt, pid, sessionId, running } } }
function state() {
  if (config.demo) return { fired: {}, hired: {} };   // the demo reads and writes none of the real files
  const hired = {};
  for (const r of hiredRuns()) hired[r.id] = { name: r.name, dept: r.dept, project: r.project, startedAt: r.startedAt, pid: r.pid, sessionId: r.sessionId, running: !r.done, transcript: r.transcript };
  return { fired: Object.assign({}, firedMap()), hired };
}

module.exports = {
  configure, config, state, fire: fireRoute, hire: hireRoute,
  fireAgent: fire, hireRun: hire, validateHire, checkRequest, readBody, firedInfo, firedMap, hiredRuns, encodeCwd, events, dir,
  TOKEN, MAX_BODY, MAX_HIRED, KEEP_MS,
  resume, answered, hasRoom: (id) => running() < MAX_HIRED && !staffBusy(id), staffBusy, hireCtx, childEnv, readJson, writeAtomic, locked, shownName,
};
