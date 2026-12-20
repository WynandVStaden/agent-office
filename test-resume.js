"use strict";
// Tests for asking a finished hired run back (control.js resume, office.js messages): when it may not
// start, what is left behind when it cannot, and firing it while it is starting. Runs in a temporary
// HOME with a fake CLAUDE_BIN, so it never touches the real ~/.agent-office or ~/.claude.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "office-resume-")));
process.env.HOME = HOME; process.env.USERPROFILE = HOME;
const BIN = path.join(HOME, "fake-claude.js"), PIDS = path.join(HOME, "pids");
// says its session id (the same one when resumed), then runs until its stop file is there
fs.writeFileSync(BIN, `#!${process.execPath}
"use strict";
const fs = require("fs"), argv = process.argv.slice(2), i = argv.indexOf("--resume"), sid = i > 0 ? argv[i + 1] : "sess-" + process.pid;
fs.readFileSync(0); fs.appendFileSync(${JSON.stringify(PIDS)}, process.pid + "\\n");
process.stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: sid }) + "\\n");
setInterval(() => { if (fs.existsSync(process.env.HOME + "/stop-" + process.pid)) process.exit(0); }, 20);
`, { mode: 0o755 });
process.env.CLAUDE_BIN = BIN;

const C = require("./control.js"), O = require("./office.js"), T = require("./transcripts.js");
const PROJ = path.join(HOME, "todo-app"), dir = path.join(HOME, ".agent-office"); fs.mkdirSync(PROJ);
T.configure({ root: path.join(HOME, ".claude", "projects") });
C.configure({ demo: false, port: 4321, push: () => {}, transcripts: T }); O.configure();
const ctx = { cwdOf: () => PROJ };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = async (fn, what) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > 8000) throw new Error("timed out: " + (what || fn)); await sleep(20); } };
const run = (id) => C.hiredRuns().find((r) => r.id === id);
const hire = async (task) => { const h = await C.hireRun({ project: "todo-app", dept: "qa", task }, ctx); assert.ok(h.ok, JSON.stringify(h)); await wait(() => run(h.id).sessionId, "session of " + task); return h.id; };
const end = async (id) => { fs.writeFileSync(path.join(HOME, "stop-" + run(id).pid), ""); await wait(() => run(id).done, "end of " + id); };
const claim = (id) => path.join(dir, "runs", id + ".starting");
const msg = (id) => O.office().messages.find((m) => m.id === id);
process.on("exit", () => {
  let pids = []; try { pids = fs.readFileSync(PIDS, "utf8").trim().split("\n").map(Number); } catch { /* none */ }
  for (const p of pids) try { process.kill(p, "SIGKILL"); } catch { /* gone */ }
  fs.rmSync(HOME, { recursive: true, force: true });
});

(async () => {
  // ---- who cannot be asked back ----
  const id = await hire("first job");
  assert.strictEqual((await C.resume("hired-nobody", "hi")).status, 404);
  let r = await C.resume(id, "hi"); assert.strictEqual(r.status, 409); assert.strictEqual(r.busy, true, "still working is busy");
  await end(id);
  assert.strictEqual(run(id).canResume, true);

  // ---- another server is starting it: busy, until its claim is a minute old ----
  fs.writeFileSync(claim(id), "");
  r = await C.resume(id, "hi"); assert.strictEqual(r.status, 409); assert.strictEqual(r.busy, true);
  assert.ok(fs.existsSync(claim(id)), "somebody else's claim is left alone");
  const old = new Date(Date.now() - 120e3); fs.utimesSync(claim(id), old, old);
  r = await C.resume(id, "hi"); assert.ok(r.ok, JSON.stringify(r)); assert.ok(!fs.existsSync(claim(id)), "the claim goes once it is started");
  await wait(() => !run(id).done); assert.strictEqual(run(id).id, id, "same id"); await end(id);

  // ---- no room: refused, and nothing about the run changes ----
  const crew = []; for (let i = 0; i < C.MAX_HIRED; i++) crew.push(await hire("crew " + i));
  const was = run(id);
  assert.strictEqual(C.hasRoom(), false);
  r = await C.resume(id, "hi"); assert.strictEqual(r.status, 429);
  assert.deepStrictEqual(run(id), was, "a refused restart leaves the run as it was"); assert.ok(!fs.existsSync(claim(id)));
  // the 429 also holds for a message: it is refused, not kept
  r = await O.message({ to: { kind: "agent", id }, text: "no room yet" }); assert.strictEqual(r.status, 429);
  for (const c of crew) await end(c);
  assert.strictEqual(C.hasRoom(), true);

  // ---- claude cannot be started: an error, the run can be asked back later, no slot is lost ----
  process.env.CLAUDE_BIN = path.join(HOME, "no-such-claude");
  r = await C.resume(id, "hi"); assert.strictEqual(r.status, 500); assert.match(r.error, /ENOENT/);
  assert.strictEqual(run(id).resumedAt, was.resumedAt, "not taken for started"); assert.strictEqual(run(id).canResume, true);
  assert.ok(!fs.existsSync(claim(id))); assert.strictEqual(C.hasRoom(), true);
  process.env.CLAUDE_BIN = BIN;
  r = await C.resume(id, "hi"); assert.ok(r.ok, JSON.stringify(r)); await wait(() => !run(id).done); await end(id);

  // ---- fired while it is being started again: it is fired, and stopped as soon as it is up ----
  const p = C.resume(id, "hi");
  r = C.fire({ id }); assert.strictEqual(r.status, 200, JSON.stringify(r)); assert.ok(C.firedInfo(id));
  r = await p; assert.ok(r.ok, "it was already on its way");
  await wait(() => run(id).done, "stopped after it came up"); assert.strictEqual(run(id).code, "SIGTERM");
  assert.strictEqual(run(id).canResume, false);
  r = await C.resume(id, "hi"); assert.strictEqual(r.status, 409); assert.match(r.error, /cannot be asked back/);

  // ---- the same through a message: it does not count as read ----
  const id2 = await hire("second job"); await end(id2);
  const sent = O.message({ to: { kind: "agent", id: id2 }, text: "one more thing" });
  assert.strictEqual(C.fire({ id: id2 }).status, 200);
  r = await sent; assert.strictEqual(r.status, 409, JSON.stringify(r)); assert.match(r.body.error, /was fired/);
  const m = O.office().messages.find((x) => x.agentId === id2); assert.strictEqual(m.state, "failed"); assert.match(m.note, /was fired/);
  await wait(() => run(id2).done, "the fired run stops");
  assert.ok(!msg(m.id).deliveredAt, "never delivered");

  // ---- fired.json or hired.json that cannot be read: start over, never fail ----
  fs.writeFileSync(path.join(dir, "fired.json"), "{half"); fs.writeFileSync(path.join(dir, "hired.json"), "{half");
  const id3 = await hire("after broken files");
  assert.ok(Array.isArray(JSON.parse(fs.readFileSync(path.join(dir, "hired.json"), "utf8"))), "hired.json is whole again");
  r = C.fire({ id: id3 }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.killed, true);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, "fired.json"), "utf8"))[id3], "fired.json is whole again");
  await wait(() => run(id3).done);

  console.log("resume ok");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
