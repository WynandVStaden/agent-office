"use strict";
// Tests for control.js (fire and hire). Runs with a temporary HOME so it never touches the real
// ~/.agent-office or ~/.claude, and a fake CLAUDE_BIN so nothing real is started.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const { Readable } = require("stream");

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "office-ctl-"));
process.env.HOME = HOME; process.env.USERPROFILE = HOME;
const BIN = path.join(HOME, "fake-claude.js"), ARGS = path.join(HOME, "args.json");
fs.writeFileSync(BIN, `#!${process.execPath}
"use strict";
const fs = require("fs");
fs.writeFileSync(${JSON.stringify(ARGS)}, JSON.stringify({ argv: process.argv.slice(2), prompt: fs.readFileSync(0, "utf8"), cwd: process.cwd() }));
process.stdout.write("not json\\n");
process.stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: "sess-" + process.pid }) + "\\n");
setTimeout(() => {}, 60000);
`, { mode: 0o755 });
process.env.CLAUDE_BIN = BIN;

const C = require("./control.js");
assert.strictEqual(C.dir(), path.join(HOME, ".agent-office"));
const PROJ = fs.mkdtempSync(path.join(HOME, "proj-"));
const agents = new Map([["agent-abc", { id: "agent-abc", name: "Scout", project: "todo-app", cwd: PROJ, log: [] }]]);
let pushes = 0;
C.configure({ demo: false, port: 4321, push: () => pushes++, transcripts: { agents } });

const cleanup = () => { for (const r of C.hiredRuns()) if (!r.done && r.pid) try { process.kill(r.pid, "SIGKILL"); } catch { /* gone */ } fs.rmSync(HOME, { recursive: true, force: true }); };
process.on("exit", cleanup);
const wait = async (fn, ms = 4000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 20)); } };
// a port nobody uses: other checkouts may run these tests at the same time
const freePort = () => new Promise((yes) => { const s = require("net").createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => yes(port)); }); });

(async () => {
  // ---- request checks ----
  const T = "t".repeat(48), ok = { "x-office-token": T, origin: "http://localhost:4321", "content-type": "application/json" };
  const chk = (h, method = "POST") => C.checkRequest({ method, headers: h }, 4321, T);
  assert.ok(chk(ok).ok);
  assert.ok(chk({ ...ok, origin: "http://127.0.0.1:4321", "content-type": "application/json; charset=utf-8" }).ok);
  assert.ok(chk({ "x-office-token": T, referer: "http://localhost:4321/", "content-type": "application/json" }).ok);
  assert.strictEqual(chk({ ...ok, "x-office-token": "nope" }).status, 403);
  assert.strictEqual(chk({ ...ok, "x-office-token": undefined }).status, 403);
  assert.strictEqual(chk({ ...ok, origin: "http://evil.com" }).status, 403);
  assert.strictEqual(chk({ ...ok, origin: "http://localhost:9999" }).status, 403);
  assert.strictEqual(chk({ "x-office-token": T, referer: "http://localhost:43210/", "content-type": "application/json" }).status, 403);
  assert.strictEqual(chk({ "x-office-token": T, "content-type": "application/json" }).status, 403);
  assert.strictEqual(chk({ ...ok, "content-type": "text/plain" }).status, 403);
  assert.strictEqual(chk({ ...ok, "content-type": "application/jsonx" }).status, 403);
  assert.strictEqual(chk(ok, "GET").status, 405);
  assert.strictEqual(C.checkRequest({ method: "POST", headers: { ...ok, "x-office-token": C.TOKEN } }, 4321).ok, true);
  assert.match(C.TOKEN, /^[0-9a-f]{48}$/);

  // ---- body reading ----
  const body = (s, h = {}) => { const r = Readable.from([Buffer.from(s)]); r.headers = h; return C.readBody(r); };
  assert.deepStrictEqual(await body('{"id":"x"}'), { id: "x" });
  await assert.rejects(body("{nope"), (e) => e.status === 400);
  await assert.rejects(body("[1]"), (e) => e.status === 400);
  await assert.rejects(body("x".repeat(17000)), (e) => e.status === 413);
  await assert.rejects(body("{}", { "content-length": "99999" }), (e) => e.status === 413);

  // ---- fire ----
  let r = C.fire({ id: "agent-nobody" });
  assert.strictEqual(r.status, 404);
  assert.strictEqual(C.fire({ id: "../../etc" }).status, 400);
  r = C.fire({ id: "agent-abc" });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.ok, true); assert.strictEqual(r.body.name, "Scout");
  const ff = path.join(HOME, ".agent-office", "fired.json"), fired = JSON.parse(fs.readFileSync(ff, "utf8"));
  assert.ok(fired["agent-abc"] && fired["abc"], "both id forms");
  assert.strictEqual(fired["abc"].name, "Scout"); assert.ok(fired["abc"].firedAt > 0);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(ff)).filter((f) => f.endsWith(".tmp")), [], "no temp files left");
  assert.ok(C.firedInfo("agent-abc") && C.firedInfo("abc")); assert.strictEqual(C.firedInfo("agent-zzz"), null);
  assert.strictEqual(agents.get("agent-abc").fired, true); assert.strictEqual(agents.get("agent-abc").text, "was fired");
  assert.ok(C.state().fired["agent-abc"]);
  // entries older than 24h are pruned on the next write
  const old = JSON.parse(fs.readFileSync(ff, "utf8")); old["agent-old"] = { firedAt: Date.now() - 25 * 3600e3, name: "Old" };
  fs.writeFileSync(ff, JSON.stringify(old));
  assert.strictEqual(C.firedInfo("agent-old"), null, "old entries ignored on read");
  agents.set("agent-def", { id: "agent-def", name: "Echo", project: "todo-app", cwd: PROJ, log: [] });
  assert.strictEqual(C.fire({ id: "agent-def" }).status, 200);
  const after = JSON.parse(fs.readFileSync(ff, "utf8"));
  assert.ok(!after["agent-old"] && after["agent-abc"] && after["def"]);

  // ---- hire validation ----
  const H = (b) => C.hire(b).then((x) => x.status);
  const good = { project: "todo-app", dept: "backend", task: "Add a health endpoint" };
  assert.strictEqual(await H({ ...good, project: "nope" }), 400);
  assert.strictEqual(await H({ ...good, project: "" }), 400);
  assert.strictEqual(await H({ ...good, dept: "kitchen" }), 400);
  assert.strictEqual(await H({ ...good, task: "" }), 400);
  assert.strictEqual(await H({ ...good, task: "   " }), 400);
  assert.strictEqual(await H({ ...good, task: "x".repeat(2001) }), 400);
  assert.strictEqual(await H({ ...good, name: "Bad;Name" }), 400);
  assert.strictEqual(await H({ ...good, name: "x".repeat(25) }), 400);
  assert.strictEqual(await H({ ...good, name: 7 }), 400);
  assert.ok(C.validateHire({ ...good, name: "Ada Lovelace-2" }, () => PROJ).ok);
  assert.ok(!C.validateHire(good, () => path.join(PROJ, "missing")).ok, "project folder must exist");

  // ---- hire spawn ----
  r = await C.hire({ ...good, name: "Ada", task: "Add a health endpoint\nwith a test" });
  assert.strictEqual(r.status, 200, JSON.stringify(r)); assert.match(r.body.id, /^hired-[0-9a-f]{10}$/); assert.strictEqual(r.body.name, "Ada");
  const id1 = r.body.id;
  await wait(() => fs.existsSync(ARGS) && C.hiredRuns().find((x) => x.id === id1).sessionId);
  const seen = JSON.parse(fs.readFileSync(ARGS, "utf8"));
  assert.strictEqual(seen.prompt, "Agent: Ada | Add a health endpoint\n\nAdd a health endpoint\nwith a test");
  assert.deepStrictEqual(seen.argv, ["-p", "--permission-mode", "auto", "--output-format", "stream-json", "--verbose"]);
  assert.ok(!seen.argv.includes("--bare"));
  assert.strictEqual(fs.realpathSync(seen.cwd), fs.realpathSync(PROJ));
  let run = C.hiredRuns().find((x) => x.id === id1);
  assert.strictEqual(run.sessionId, "sess-" + run.pid); assert.strictEqual(run.dept, "backend"); assert.strictEqual(run.project, "todo-app"); assert.strictEqual(run.done, false);
  assert.strictEqual(run.transcript, path.join(HOME, ".claude", "projects", C.encodeCwd(PROJ), run.sessionId + ".jsonl"));
  const hiredFile = JSON.parse(fs.readFileSync(path.join(HOME, ".agent-office", "hired.json"), "utf8"));
  assert.ok(hiredFile.some((x) => x.id === id1 && x.pid === run.pid && x.sessionId === run.sessionId && x.startedAt > 0));
  assert.strictEqual(C.state().hired[id1].running, true);

  // ---- the 6-run limit ----
  const more = [];
  for (let i = 0; i < 5; i++) more.push(await C.hire({ ...good, task: "job " + i }));
  assert.ok(more.every((x) => x.status === 200), JSON.stringify(more));
  assert.ok(more.every((x) => /^[A-Za-z]+$/.test(x.body.name)), "default names");
  assert.strictEqual((await C.hire({ ...good, task: "one too many" })).status, 429);

  // ---- fire a hired run: SIGTERM + session id in fired.json ----
  pushes = 0;
  r = C.fire({ id: id1 });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.killed, true);
  const f2 = JSON.parse(fs.readFileSync(ff, "utf8"));
  assert.ok(f2[id1] && f2[id1.replace(/^hired-/, "")] && f2[run.sessionId], "hired id, bare id and session id");
  await wait(() => C.hiredRuns().find((x) => x.id === id1).done);
  run = C.hiredRuns().find((x) => x.id === id1);
  assert.strictEqual(run.code, "SIGTERM"); assert.ok(run.exitedAt > 0); assert.ok(pushes > 0, "push on exit");
  assert.strictEqual(C.state().hired[id1].running, false);
  // a slot is free again
  r = await C.hire({ ...good, task: "after the firing" });
  assert.strictEqual(r.status, 200);

  // ---- firing twice, or firing someone who already left ----
  r = C.fire({ id: id1 });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.already, true);

  // ---- hires sent at the same moment still respect the limit ----
  for (const x of C.hiredRuns()) if (!x.done) C.fire({ id: x.id });
  await wait(() => C.hiredRuns().every((x) => x.done));
  const burst = await Promise.all(Array.from({ length: 8 }, (_, i) => C.hire({ ...good, task: "burst " + i })));
  assert.strictEqual(burst.filter((x) => x.status === 200).length, 6, JSON.stringify(burst.map((x) => x.status)));
  assert.strictEqual(burst.filter((x) => x.status === 429).length, 2);
  const one = C.hiredRuns().find((x) => !x.done);
  assert.strictEqual(one.task.startsWith("burst "), true, "the task is kept");

  // ---- a missing binary is an error, not a crash ----
  for (const x of C.hiredRuns()) if (!x.done) C.fire({ id: x.id });
  await wait(() => C.hiredRuns().every((x) => x.done));
  process.env.CLAUDE_BIN = path.join(HOME, "no-such-claude");
  r = await C.hire({ ...good, task: "nobody home" });
  assert.strictEqual(r.status, 500); assert.match(r.body.error, /ENOENT/);
  process.env.CLAUDE_BIN = BIN;

  // ---- demo mode forwards to demo.js and writes nothing ----
  fs.rmSync(path.join(HOME, ".agent-office"), { recursive: true, force: true });
  C.configure({ demo: true });
  const d1 = await C.fire({ id: "agent-abc" }), d2 = await C.hire(good);
  assert.ok(d1 && Number.isInteger(d1.status) && d2 && Number.isInteger(d2.status));
  assert.ok(!fs.existsSync(path.join(HOME, ".agent-office")), "demo writes no files");
  C.configure({ demo: false });

  // ---- runs left by an earlier server: a reused pid is not our run, a live one is; old logs go ----
  const { spawn, spawnSync } = require("child_process"), office = path.join(HOME, ".agent-office"), runsD = path.join(office, "runs"), now = Date.now();
  fs.mkdirSync(runsD, { recursive: true });
  const rec = (id, startedAt) => ({ id, pid: process.pid, sessionId: "s-" + id, name: "Old", dept: "qa", project: "todo-app", cwd: PROJ, startedAt, done: false, exitedAt: 0 });
  const began = now - process.uptime() * 1000;
  fs.writeFileSync(path.join(office, "hired.json"), JSON.stringify([rec("hired-mine", began), rec("hired-reused", began - 3600e3)]));
  for (const id of ["hired-ancient", "hired-fresh"]) fs.writeFileSync(path.join(runsD, id + ".jsonl"), "{}\n");
  fs.utimesSync(path.join(runsD, "hired-ancient.jsonl"), new Date(now - 8 * 24 * 3600e3), new Date(now - 8 * 24 * 3600e3));
  delete require.cache[require.resolve("./control.js")];
  const C2 = require("./control.js"), left = Object.fromEntries(C2.hiredRuns().map((x) => [x.id, x.done]));
  assert.deepStrictEqual(left, { "hired-mine": false, "hired-reused": true });
  assert.deepStrictEqual(fs.readdirSync(runsD), ["hired-fresh.jsonl"], "week-old logs are deleted");
  // a second server saving its runs keeps the ones it does not know
  fs.writeFileSync(path.join(office, "hired.json"), JSON.stringify([rec("hired-other", now)]));
  C2.configure({ demo: false, transcripts: { agents } });
  assert.strictEqual((await C2.hire({ ...good, task: "second server" })).status, 200);
  const ids = JSON.parse(fs.readFileSync(path.join(office, "hired.json"), "utf8")).map((x) => x.id);
  assert.ok(ids.includes("hired-other") && ids.includes("hired-mine") && ids.length === 4, String(ids));
  for (const x of C2.hiredRuns()) if (!x.done && x.pid !== process.pid) process.kill(x.pid, "SIGKILL");
  // a session id that would pass for an option is never put after --resume
  fs.writeFileSync(path.join(office, "hired.json"), JSON.stringify([{ ...rec("hired-dash", now), sessionId: "--dangerously-skip-permissions", done: true, exitedAt: now, log: path.join(runsD, "hired-dash.jsonl") }]));
  fs.rmSync(ARGS, { force: true }); delete require.cache[require.resolve("./control.js")];
  const C3 = require("./control.js"), dash = C3.hiredRuns().find((x) => x.id === "hired-dash");
  assert.ok(dash && dash.sessionId === "" && !dash.canResume, JSON.stringify(dash));
  assert.strictEqual((await C3.resume("hired-dash", "go on")).status, 409); assert.ok(!fs.existsSync(ARGS), "nothing was started");

  // ---- the hook: denies only who was fired, and never fails or hangs ----
  const hook = (input, fired) => {
    fs.rmSync(path.join(office, "fired.json"), { recursive: true, force: true });
    if (fired !== undefined) fs.writeFileSync(path.join(office, "fired.json"), fired);
    const h = spawnSync(process.execPath, [path.join(__dirname, "hooks", "fire-hook.js"), "--agent-office"], { input, env: { ...process.env, HOME }, timeout: 5000 });
    assert.strictEqual(h.status, 0); assert.strictEqual(String(h.stderr), ""); return String(h.stdout);
  };
  const gone = JSON.stringify({ "agent-abc": { firedAt: now }, "s-1": { firedAt: now }, "agent-old": { firedAt: now - 25 * 3600e3 } });
  const call = (o) => JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: {}, ...o });
  assert.strictEqual(JSON.parse(hook(call({ agent_id: "abc" }), gone)).hookSpecificOutput.permissionDecision, "deny");
  assert.strictEqual(JSON.parse(hook(call({ session_id: "s-1" }), gone)).continue, false);
  for (const o of [{ agent_id: "other", session_id: "s-1" }, { agent_id: "old" }, { session_id: "s-2" }, {}]) assert.strictEqual(hook(call(o), gone), "");
  for (const bad of [undefined, "", "{", "null", "[]", "{}", '{"agent-abc":null}', " ".repeat(5 * 1024 * 1024) + gone]) assert.strictEqual(hook(call({ agent_id: "abc" }), bad), "");
  for (const odd of ["", "nonsense", "null", "[1]", "7", "\0\0"]) assert.strictEqual(hook(odd, gone), "");

  // ---- the installer, in this temporary HOME: adds, stays single, removes, and keeps the rest ----
  const settings = path.join(HOME, ".claude", "settings.json"), dot = path.join(HOME, "dotfiles.json");
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  const before = { model: "x", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "mine" }] }] } };
  fs.writeFileSync(dot, JSON.stringify(before)); fs.symlinkSync(dot, settings);
  const install = (...a) => assert.strictEqual(spawnSync(process.execPath, [path.join(__dirname, "scripts", "install-hook.mjs"), ...a], { env: { ...process.env, HOME } }).status, 0);
  install(); install();
  const put = JSON.parse(fs.readFileSync(dot, "utf8")).hooks.PreToolUse;
  assert.strictEqual(put.length, 2); assert.ok(put[1].hooks[0].timeout > 0); assert.ok(fs.lstatSync(settings).isSymbolicLink());
  install("--uninstall"); assert.deepStrictEqual(JSON.parse(fs.readFileSync(dot, "utf8")), before);

  // ---- the real server: the key guards the page however it is asked for, and nothing takes it down ----
  const http = require("http"), PORT = await freePort(), sub = path.join(HOME, ".claude", "projects", "p", "s", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-locked.jsonl"), "{}\n", { mode: 0o000 });
  fs.writeFileSync(path.join(sub, "agent-odd.jsonl"), 'null\n7\n{"message":7}\n{"type":"assistant","message":{"content":[null]}}\n{"type":"user","message":{"content":[{"type":"text"}]}}\n');
  fs.writeFileSync(path.join(sub, "agent-odd.meta.json"), "null");
  const srv = spawn(process.execPath, [path.join(__dirname, "server.js"), "--port", String(PORT)], { env: { ...process.env, HOME }, stdio: ["ignore", "pipe", "pipe"] });
  process.on("exit", () => srv.kill("SIGKILL"));
  let out = ""; srv.stdout.on("data", (d) => (out += d)); srv.stderr.on("data", (d) => (out += d));
  await wait(() => { assert.strictEqual(srv.exitCode, null, "the server did not start: " + out); return /agent-office on/.test(out); }, 20000);
  const key = fs.readFileSync(path.join(office, "key"), "utf8").trim();
  assert.strictEqual(fs.statSync(path.join(office, "key")).mode & 0o077, 0);
  assert.ok(!out.includes(key), "the key is not printed into a log");
  const ask = (p, headers = {}, method = "GET") => new Promise((ok2, no) => http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers }, (x) => { let t = ""; x.on("data", (d) => (t += d)); x.on("end", () => ok2({ status: x.statusCode, text: t, cookie: x.headers["set-cookie"] })); }).on("error", no).end());
  for (const p of ["/", "/index.html", "/Index.html", "/.//index.html", "/.///index.html", "/x/..//index.html", "/events"]) { const x = await ask(p); assert.strictEqual(x.status, 401, p); assert.ok(!x.text.includes(key), p); }
  assert.strictEqual((await ask("//")).status, 400);
  assert.strictEqual((await ask("/?key=nope")).status, 403);
  assert.strictEqual((await ask("/", { host: "evil.com:" + PORT })).status, 403);
  const inn = await ask("/?key=" + key); assert.strictEqual(inn.status, 303);
  const cookie = inn.cookie[0].split(";")[0]; assert.match(inn.cookie[0], /HttpOnly; SameSite=Strict/);
  assert.ok((await ask("/", { cookie })).text.includes(key));
  const post = { "x-office-token": key, origin: "http://localhost:" + PORT, "content-type": "application/json" };
  assert.strictEqual((await ask("/api/fire", post, "POST")).status, 403, "the API needs the cookie too");
  assert.strictEqual((await ask("/api/fire", { ...post, cookie, origin: "http://localhost:1" }, "POST")).status, 403);
  assert.strictEqual((await ask("/api/fire", { ...post, cookie }, "POST")).status, 400, "let in; an empty body is bad JSON");
  await new Promise((r2) => setTimeout(r2, 1200));
  assert.strictEqual(srv.exitCode, null, out); srv.kill();

  console.log("control ok");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
