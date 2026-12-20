"use strict";
// Tests for office.js: messages, breaks, sections. Runs in a temporary HOME with a fake
// CLAUDE_BIN, so it never touches the real ~/.agent-office or ~/.claude and starts nothing real.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert"), http = require("http");
const { spawn, spawnSync } = require("child_process");

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "office-msg-")));
process.env.HOME = HOME; process.env.USERPROFILE = HOME;
Object.assign(process.env, { CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ID: "outer", CLAUDE_CODE_USE_BEDROCK: "0" });
const BIN = path.join(HOME, "fake-claude.js"), CALLS = path.join(HOME, "calls.jsonl"), STOP = path.join(HOME, "stop");
// Notes how it was called, says hello, writes a line to its transcript, and ends once its stop file is there.
// The word BROKEN in the prompt makes it fail at once.
fs.writeFileSync(BIN, `#!${process.execPath}
"use strict";
const fs = require("fs"), path = require("path"), argv = process.argv.slice(2), prompt = fs.readFileSync(0, "utf8"), i = argv.indexOf("--resume"), sid = i > 0 ? argv[i + 1] : "sess-" + process.pid;
fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify({ argv, prompt, cwd: process.cwd(), pid: process.pid, env: Object.keys(process.env).filter((k) => /^CLAUDE/.test(k)) }) + "\\n");
const say = (o) => process.stdout.write(JSON.stringify({ session_id: sid, ...o }) + "\\n");
if (/BROKEN/.test(prompt)) { process.stdout.write("No conversation found\\n"); process.exit(1); }
say({ type: "system", subtype: "init" }); say({ type: "assistant" });
const f = path.join(process.env.HOME, ".claude", "projects", process.cwd().replace(/[^A-Za-z0-9]/g, "-"), sid + ".jsonl");
fs.mkdirSync(path.dirname(f), { recursive: true });
const line = (stop_reason, content) => fs.appendFileSync(f, JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { stop_reason, content } }) + "\\n");
line("tool_use", [{ type: "tool_use", id: "t" + process.pid, name: "Read", input: { file_path: "a.js" } }]);
setInterval(() => { if (fs.existsSync(${JSON.stringify(STOP)} + "-" + process.pid)) { line("end_turn", [{ type: "text", text: "Done." }]); process.exit(0); } }, 20);
`, { mode: 0o755 });
process.env.CLAUDE_BIN = BIN;

const C = require("./control.js"), O = require("./office.js"), T = require("./transcripts.js"), Roles = require("./roles.js");
const PROJ = path.join(HOME, "todo-app"), dir = path.join(HOME, ".agent-office"); fs.mkdirSync(PROJ);
T.configure({ root: path.join(HOME, ".claude", "projects") });
C.configure({ demo: false, port: 4321, push: () => {}, transcripts: T }); O.configure();
assert.ok(!fs.existsSync(dir), "nothing is written at start");

const person = (id, name, dept) => { const a = T.blank(id, {}); Object.assign(a, { name, task: name + " works", project: "todo-app", cwd: PROJ, projectCwd: PROJ, dept, base: dept, deptBy: "fixed", born: Date.now(), last: Date.now() }); T.agents.set(id, a); return a; };
const scout = person("agent-abc", "Scout", "qa"), echo = person("agent-def", "Echo", "qa"), moss = person("agent-ghi", "Moss", "docs");
T.leads.set("lead:main-1", { id: "lead:main-1", sid: "main-1", file: "", mtime: Date.now(), kind: "think", text: "" }); scout.lead = "lead:main-1";

const json = (...p) => JSON.parse(fs.readFileSync(path.join(dir, ...p), "utf8"));
const inbox = (key) => { try { return fs.readdirSync(path.join(dir, "inbox", key)); } catch { return []; } };
const calls = () => { try { return fs.readFileSync(CALLS, "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
const msg = (id) => O.office().messages.find((m) => m.id === id), shown = (id) => T.view().agents.find((a) => a.id === id);
const run = (id) => C.hiredRuns().find((r) => r.id === id), stop = (id) => fs.writeFileSync(STOP + "-" + run(id).pid, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), tick = () => { T.poll(); O.poll(); };
const wait = async (fn, what) => { const t0 = Date.now(); for (;;) { tick(); if (fn()) return; if (Date.now() - t0 > 5000) throw new Error("timed out: " + (what || fn)); await sleep(20); } };
const hook = (o) => { const h = spawnSync(process.execPath, [path.join(__dirname, "hooks", "office-hook.js"), "--agent-office"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: {}, ...o }), timeout: 20000 }); return String(h.stdout); };
const status = async (f, b) => (await f(b)).status;
// a port nobody uses: other checkouts may run these tests at the same time
const freePort = () => new Promise((yes) => { const s = require("net").createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => yes(port)); }); });
process.on("exit", () => { for (const c of calls()) try { process.kill(c.pid, "SIGKILL"); } catch { /* gone */ } fs.rmSync(HOME, { recursive: true, force: true }); });

(async () => {
  // ---- messages: what is refused ----
  const to = { kind: "agent", id: "agent-abc" };
  for (const [b, s] of [[{}, 400], [{ to }, 400], [{ to, text: "  \n\0 " }, 400], [{ to, text: 7 }, 400], [{ to, text: "x".repeat(4001) }, 400], [{ to: null, text: "hi" }, 400], [{ to: { kind: "all" }, text: "hi" }, 400],
    [{ to: { kind: "agent", id: "../../etc" }, text: "hi" }, 404], [{ to: { kind: "agent", id: ["agent-abc"] }, text: "hi" }, 404], [{ to: { kind: "agent", id: "agent-none" }, text: "hi" }, 404], [{ to: { kind: "lead", id: "agent-abc" }, text: "hi" }, 404], [{ to: { kind: "lead", id: "lead:nobody" }, text: "hi" }, 404],
    [{ to: { kind: "section", project: "todo-app" }, text: "hi" }, 400], [{ to: { kind: "new", project: "nope", dept: "qa" }, text: "hi" }, 400], [{ to: { kind: "new", project: "todo-app", dept: "kitchen" }, text: "hi" }, 400]])
    assert.strictEqual(await status(O.message, b), s, JSON.stringify(b).slice(0, 90));
  assert.ok(!fs.existsSync(path.join(dir, "inbox")), "a refused message leaves nothing behind");

  // ---- to a working subagent: waits, and is delivered only once the real hook took it ----
  let r = await O.message({ to, text: "Look at \"dates.js\"\r\nfirst" });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.state, "waiting"); assert.deepStrictEqual(r.body.agentIds, ["agent-abc"]);
  const [id1] = r.body.ids; assert.deepStrictEqual(inbox("abc"), [id1 + ".json"]);
  assert.strictEqual(json("inbox", "abc", id1 + ".json").text, "Look at \"dates.js\"\nfirst");
  assert.strictEqual(fs.statSync(path.join(dir, "inbox", "abc", id1 + ".json")).mode & 0o077, 0); assert.strictEqual(fs.statSync(path.join(dir, "inbox", "abc")).mode & 0o077, 0);
  tick(); assert.strictEqual(msg(id1).state, "waiting"); assert.strictEqual(msg(id1).key, undefined, "the key stays here");
  assert.strictEqual(hook({ session_id: "main-1" }), "", "the session does not get its subagent's message");
  assert.match(hook({ session_id: "main-1", agent_id: "abc" }), /sent from their Agent Office page: .*dates\.js/);
  tick(); assert.strictEqual(msg(id1).state, "delivered"); assert.ok(msg(id1).deliveredAt >= msg(id1).at); assert.ok(!fs.existsSync(path.join(dir, "inbox", "abc")), "the empty folder goes");
  assert.ok(T.view().links.some((l) => l.from === "user" && l.to === "agent-abc"));

  // ---- to a lead, and to a section ----
  r = await O.message({ to: { kind: "lead", id: "lead:main-1" }, text: "Hello lead" });
  assert.deepStrictEqual(inbox("main-1"), [r.body.ids[0] + ".json"]); assert.strictEqual(hook({ session_id: "main-1", agent_id: "abc" }), "");
  assert.match(hook({ session_id: "main-1" }), /Hello lead/); tick(); assert.strictEqual(msg(r.body.ids[0]).state, "delivered");
  r = await O.message({ to: { kind: "section", project: "todo-app", dept: "qa" }, text: "All of you" });
  assert.deepStrictEqual(r.body.agentIds.sort(), ["agent-abc", "agent-def"]); assert.strictEqual(new Set(r.body.ids.map((i) => msg(i).group)).size, 1);
  assert.strictEqual(inbox("abc").length, 1); assert.strictEqual(inbox("def").length, 1); assert.strictEqual(inbox("ghi").length, 0);
  let e = await O.message({ to: { kind: "section", project: "todo-app", dept: "ops" }, text: "Anyone?" });
  assert.strictEqual(e.status, 409); assert.strictEqual(e.body.canHire, true);
  // the reader left, or was fired, before reading it
  Object.assign(echo, { done: true, doneAt: Date.now() - 60e3 }); C.fire({ id: "agent-abc" }); tick();
  for (const i of r.body.ids) { assert.strictEqual(msg(i).state, "failed"); assert.ok(msg(i).note); }
  assert.strictEqual(inbox("abc").length + inbox("def").length, 0);
  for (const id of ["agent-abc", "agent-def"]) assert.strictEqual(await status(O.message, { to: { kind: "agent", id }, text: "Still there?" }), 409);
  for (let i = 0; i < 20; i++) assert.strictEqual(await status(O.message, { to: { kind: "agent", id: "agent-ghi" }, text: "n " + i }), 200);
  assert.strictEqual(await status(O.message, { to: { kind: "agent", id: "agent-ghi" }, text: "one too many" }), 429);

  // ---- a message that hires, with a clean environment ----
  r = await O.message({ to: { kind: "new", project: "todo-app", dept: "backend", name: "Ada" }, text: "Add a health endpoint" });
  assert.strictEqual(r.status, 200, JSON.stringify(r)); assert.strictEqual(r.body.state, "delivered");
  const ada = r.body.agentIds[0]; await wait(() => run(ada).sessionId && calls().length === 1);
  const sid = run(ada).sessionId, first = calls()[0]; assert.match(first.prompt, /^Agent: Ada \| Add a health endpoint/); assert.strictEqual(first.cwd, PROJ);
  for (const k of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID"]) assert.ok(!first.env.includes(k), k + " is not passed on"); assert.ok(first.env.includes("CLAUDE_CODE_USE_BEDROCK"), "the user's own settings stay");
  // still working: the inbox, under its session id
  r = await O.message({ to: { kind: "agent", id: ada }, text: "Also the docs" }); assert.strictEqual(r.body.state, "waiting"); assert.strictEqual(inbox(sid).length, 1);
  // it ends without reading it: started again with it, same id, same log, never shown as gone
  const seenDone = []; const look = setInterval(() => { T.poll(); seenDone.push(T.agents.get(ada).exited); }, 5);
  stop(ada); await wait(() => calls().length === 2); clearInterval(look);
  assert.ok(!seenDone.includes(true), "it stays in between");
  assert.strictEqual(calls()[1].prompt, "Message from the user, sent from their Agent Office page:\n\nAlso the docs");
  assert.deepStrictEqual(calls()[1].argv, ["-p", "--resume", sid, "--permission-mode", "auto", "--output-format", "stream-json", "--verbose"]);
  await wait(() => msg(r.body.ids[0]).state === "resumed" && shown(ada).state === "working"); assert.strictEqual(inbox(sid).length, 0);
  assert.strictEqual(C.hiredRuns().length, 1); assert.deepStrictEqual(fs.readdirSync(path.join(dir, "runs")), [ada + ".jsonl"]);
  assert.strictEqual(fs.readFileSync(path.join(dir, "runs", ada + ".jsonl"), "utf8").match(/"init"/g).length, 2, "one log");
  assert.strictEqual(json("hired.json")[0].pid, calls()[1].pid);
  // ---- two messages at once to a finished run start it once; the second waits for it ----
  stop(ada); await wait(() => run(ada).done && shown(ada).state === "done"); assert.strictEqual(shown(ada).canMessage, true);
  const two = await Promise.all(["--dangerously-skip-permissions", "second"].map((text) => O.message({ to: { kind: "agent", id: ada }, text })));
  assert.deepStrictEqual(two.map((x) => x.body.state), ["resumed", "waiting"]); await wait(() => calls().length === 3); await sleep(150); tick(); assert.strictEqual(calls().length, 3);
  assert.ok(!calls()[2].argv.includes("--dangerously-skip-permissions"));
  assert.match(hook({ session_id: sid }), /second/); tick(); assert.strictEqual(msg(two[1].body.ids[0]).state, "delivered");
  // the limit counts restarts too, and a refused message is not kept
  stop(ada); await wait(() => run(ada).done);
  const crew = []; for (let i = 0; i < C.MAX_HIRED; i++) crew.push((await C.hire({ project: "todo-app", dept: "qa", task: "job " + i })).body.id);
  assert.ok(C.MAX_HIRED === 6 && crew.every(Boolean)); const before = O.office().messages.length;
  assert.strictEqual(await status(O.message, { to: { kind: "agent", id: ada }, text: "No room" }), 429); assert.strictEqual(O.office().messages.length, before); assert.strictEqual(inbox(sid).length, 0);
  for (const x of crew) C.fire({ id: x }); await wait(() => crew.every((x) => run(x).done));
  assert.strictEqual(await status(O.message, { to: { kind: "agent", id: crew[0] }, text: "Come back" }), 409, "fired is fired");
  // a restart that cannot begin is not called resumed for long
  r = await O.message({ to: { kind: "agent", id: ada }, text: "BROKEN" }); await wait(() => msg(r.body.ids[0]).state === "failed"); assert.match(msg(r.body.ids[0]).note, /could not be started/);

  // ---- breaks: asked, then on while the hook really holds ----
  for (const [b, s] of [[{ id: "agent-ghi" }, 400], [{ id: "agent-ghi", on: "yes" }, 400], [{ on: true }, 400], [{ id: "agent-ghi", on: true, minutes: 0 }, 400], [{ id: "agent-ghi", on: true, minutes: 61 }, 400], [{ id: "agent-ghi", on: true, minutes: "5" }, 400], [{ id: "agent-none", on: true }, 404], [{ id: "agent-def", on: true }, 409], [{ project: "todo-app", dept: "ops", on: true }, 409]])
    assert.strictEqual(await status(O.break, b), s, JSON.stringify(b));
  fs.rmSync(path.join(dir, "inbox"), { recursive: true }); moss.done = true; moss.doneAt = 1; tick(); Object.assign(moss, { done: false, doneAt: 0 });
  assert.ok(O.office().messages.filter((m) => m.agentId === "agent-ghi").every((m) => m.state === "failed"), "lost files do not wait for ever");
  assert.deepStrictEqual(O.break({ id: "agent-ghi", on: true, minutes: 5 }).body, { ok: true, ids: ["agent-ghi"] });
  const b1 = json("breaks.json").ghi; assert.strictEqual(b1.until - b1.since, 300e3); assert.deepStrictEqual(shown("agent-ghi").break, { state: "asked", ...b1 });
  const held = spawn(process.execPath, [path.join(__dirname, "hooks", "office-hook.js"), "--agent-office"], { stdio: ["pipe", "ignore", "ignore"] }); let over = false; held.on("exit", () => (over = true));
  held.stdin.end(JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: {}, session_id: "main-1", agent_id: "ghi" }));
  await wait(() => shown("agent-ghi").break.state === "on"); assert.strictEqual(over, false); moss.last = Date.now() - 3600e3; assert.strictEqual(shown("agent-ghi").state, "working"); moss.last = Date.now();
  assert.deepStrictEqual(O.break({ project: "todo-app", on: false }).body.ids, ["agent-ghi"]); assert.strictEqual(shown("agent-ghi").break, null); await wait(() => over);
  O.break({ id: "lead:main-1", on: true }); assert.deepStrictEqual(Object.keys(json("breaks.json")), ["main-1"]); assert.strictEqual(O.breakOf("lead:main-1").state, "asked"); O.break({ id: "lead:main-1", on: false });

  // ---- sections ----
  for (const b of [{}, { op: "add" }, { op: "add", label: "x".repeat(25), icon: "star" }, { op: "add", label: "Games", icon: "../x" }, { op: "add", label: "Games", icon: "star", project: "nope" }]) assert.strictEqual(await status(O.section, b), 400, JSON.stringify(b));
  r = O.section({ op: "add", label: "Garden", icon: "plant", project: "todo-app", words: "moss, fern" }); assert.strictEqual(r.status, 200, JSON.stringify(r)); const g = r.body.id;
  assert.strictEqual(shown("agent-ghi").dept, g); assert.deepStrictEqual(T.view().sections.map((s) => [s.id, s.label, s.project, s.custom]), [[g, "Garden", "todo-app", true]]);
  assert.strictEqual(O.section({ op: "add", label: "garden", icon: "plant" }).status, 400); assert.strictEqual(O.section({ op: "edit", id: "nope", label: "x" }).status, 404);
  assert.strictEqual(O.section({ op: "edit", id: g, label: "Plants" }).status, 200); assert.strictEqual(json("sections.json")[0].label, "Plants"); assert.strictEqual(json("sections.json")[0].project, "todo-app"); assert.deepStrictEqual(json("sections.json")[0].words, ["moss", "fern"]);
  r = await C.hire({ project: "todo-app", dept: g, task: "Water them", name: "Fern" }); assert.strictEqual(r.status, 200, JSON.stringify(r)); await wait(() => shown(r.body.id)); assert.strictEqual(shown(r.body.id).dept, g);
  assert.strictEqual(O.section({ op: "remove", id: g }).status, 200); assert.notStrictEqual(shown("agent-ghi").dept, g); assert.notStrictEqual(shown(r.body.id).dept, g); tick(); assert.notStrictEqual(shown(r.body.id).dept, g); assert.deepStrictEqual(Roles.getSections(), []);

  // ---- to a project: the lead when it is at work, else somebody new ----
  assert.strictEqual(await status(O.message, { to: { kind: "project" }, text: "hi" }), 400); assert.strictEqual(await status(O.message, { to: { kind: "project", project: "nope" }, text: "hi" }), 400);
  r = await O.message({ to: { kind: "project", project: "todo-app" }, text: "Write the docs" }); assert.strictEqual(r.status, 200, JSON.stringify(r)); assert.match(r.body.agentIds[0], /^hired-/, "no hook: somebody new"); assert.strictEqual(r.body.state, "delivered");
  await wait(() => shown(r.body.agentIds[0])); assert.strictEqual(shown(r.body.agentIds[0]).dept, "docs"); await wait(() => run(r.body.agentIds[0]).sessionId); stop(r.body.agentIds[0]); await wait(() => run(r.body.agentIds[0]).done);
  const CS = path.join(HOME, ".claude", "settings.json"), cfgWas = fs.existsSync(CS) ? fs.readFileSync(CS) : null; fs.writeFileSync(CS, JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "node /x/hooks/office-hook.js --agent-office" }] }] } }));
  Object.assign(scout, { done: false, last: Date.now() }); T.leads.get("lead:main-1").mtime = Date.now();
  r = await O.message({ to: { kind: "project", project: "todo-app" }, text: "Ship it" }); assert.deepStrictEqual([r.body.agentIds, r.body.state], [["lead:main-1"], "waiting"]); assert.match(JSON.parse(fs.readFileSync(path.join(dir, "inbox", "main-1", r.body.ids[0] + ".json"), "utf8")).text, /^Ship it\n\n\(Sent to the whole project/); assert.strictEqual(msg(r.body.ids[0]).text, "Ship it");
  T.leads.get("lead:main-1").mtime = Date.now() - 3600e3; r = await O.message({ to: { kind: "project", project: "todo-app" }, text: "Anything" }); assert.match(r.body.agentIds[0], /^hired-/, "an idle lead cannot be woken");
  await wait(() => run(r.body.agentIds[0]).sessionId); stop(r.body.agentIds[0]); await wait(() => run(r.body.agentIds[0]).done); if (cfgWas) fs.writeFileSync(CS, cfgWas); else fs.unlinkSync(CS);

  // ---- a new project: a folder and a floor ----
  const WORK = path.join(HOME, "work"), named = (p) => T.view().projects.find((x) => x.project === p); fs.mkdirSync(WORK); fs.mkdirSync(path.join(WORK, "Old-App")); fs.mkdirSync(path.join(HOME, ".secret")); fs.writeFileSync(path.join(WORK, "file"), "");
  const bad = [{}, { op: "add" }, { op: "add", name: "" }, { op: "add", name: ".." }, { op: "add", name: "../x" }, { op: "add", name: "a/b" }, { op: "add", name: ".hidden" }, { op: "add", name: "x", where: "/" }, { op: "add", name: "x", where: "/tmp" }, { op: "add", name: "x", where: "~/.secret" }, { op: "add", name: "x", where: "~/nope" }, { op: "add", name: "x", where: "work" }, { op: "add", name: "x", where: "~/work/../.." }];
  for (const b of bad) assert.strictEqual(await status(O.project, b), 400, JSON.stringify(b));
  fs.symlinkSync(os.tmpdir(), path.join(WORK, "out")); assert.strictEqual(await status(O.project, { op: "add", name: "out", where: "~/work" }), 400); assert.strictEqual(await status(O.project, { op: "add", name: "file", where: "~/work" }), 409);
  assert.deepStrictEqual(fs.readdirSync(WORK).sort(), ["Old-App", "file", "out"]); assert.ok(!fs.existsSync(path.join(dir, "projects.json")), "a refused project leaves nothing behind");
  r = O.project({ op: "add", name: "my shop", where: "~/work" }); assert.deepStrictEqual([r.status, r.body.project, r.body.made], [200, "my shop", true]); assert.ok(fs.statSync(path.join(WORK, "my shop")).isDirectory());
  assert.deepStrictEqual(named("my shop"), { project: "my shop", hasCwd: true, own: true }); assert.strictEqual(T.view().projectHome, "~/work", "the next one goes beside it");
  r = O.project({ op: "add", name: "Old-App" }); assert.deepStrictEqual([r.body.project, r.body.made], ["Old-App", false]); assert.strictEqual(O.project({ op: "add", name: "Old-App" }).status, 200); assert.strictEqual(json("projects.json").length, 2);
  r = await C.hire({ project: "my shop", dept: "docs", task: "Write a README", name: "Clay" }); assert.strictEqual(r.status, 200, JSON.stringify(r)); assert.match(O.project({ op: "remove", project: "my shop" }).body.error, /^Clay is still working there/, "also before they are seen"); await wait(() => shown(r.body.id)); assert.strictEqual(shown(r.body.id).project, "my shop"); await wait(() => calls().some((c) => c.cwd === path.join(WORK, "my shop")));
  T.configure({ private: true }); assert.ok(!JSON.stringify(T.view()).includes("Old-App") && !JSON.stringify(T.view()).includes("~/work")); T.configure({ private: false });
  assert.strictEqual(O.project({ op: "remove", project: "Old-App" }).status, 200); assert.ok(!named("Old-App")); assert.ok(fs.existsSync(path.join(WORK, "Old-App")), "closing a floor keeps the folder"); assert.strictEqual(O.project({ op: "remove", project: "Old-App" }).status, 404);
  // a floor that is only there because agents worked in it: not while somebody works, and back when somebody works there again
  const gh = T.agents.get("agent-ghi"), ghWas = { ...gh }, floor = gh.project; Object.assign(gh, { done: false, last: Date.now() }); r = O.project({ op: "remove", project: floor }); assert.strictEqual(r.status, 409); assert.match(r.body.error, /still working there/);
  for (const x of C.hiredRuns()) if (!x.done && x.project === floor) { stop(x.id); await wait(() => run(x.id).done); }
  const ours = [...T.agents.values()].filter((a) => a.project === floor), were = ours.map((a) => ({ ...a })), past = Date.now() - 600e3; for (const a of ours) Object.assign(a, { done: true, last: past });
  assert.strictEqual(O.project({ op: "remove", project: floor }).status, 200); assert.ok(!named(floor) && !T.view().agents.some((a) => a.project === floor)); assert.ok(json("closed.json")[floor] > past);
  gh.last = Date.now() + 1000; assert.ok(named(floor)); assert.deepStrictEqual(T.view().agents.filter((a) => a.project === floor).map((a) => a.id), ["agent-ghi"]);
  fs.unlinkSync(path.join(dir, "closed.json")); ours.forEach((a, i) => Object.assign(a, were[i])); Object.assign(gh, ghWas);

  // ---- --private: no texts, names or paths, and the shown names work in requests ----
  T.configure({ private: true }); const v = JSON.stringify(T.view());
  for (const s of ["todo-app", HOME, "Also the docs", "health endpoint"]) assert.ok(!v.includes(s), "--private hides " + s);
  const shownAs = shown("agent-ghi").project; assert.match(shownAs, /^Project \d+$/);
  r = O.section({ op: "add", label: "Quiet", icon: "star", project: shownAs, words: [] }); assert.strictEqual(r.status, 200); assert.strictEqual(json("sections.json")[0].project, "todo-app"); assert.ok(!JSON.stringify([r, T.view()]).includes("todo-app"));
  r = await O.message({ to: { kind: "section", project: shownAs, dept: "docs" }, text: "psst" }); assert.deepStrictEqual(r.body.agentIds, ["agent-ghi"]); T.configure({ private: false }); assert.strictEqual(msg(r.body.ids[0]).to.project, "todo-app");

  // ---- is the hook installed? ----
  const settings = path.join(HOME, ".claude", "settings.json"), put = (command, more) => fs.writeFileSync(settings, JSON.stringify({ hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command }] }] }, ...more }));
  assert.strictEqual(O.hooked(), false); put("node /x/fire-hook.js --agent-office"); assert.strictEqual(O.hooked(), false); put("node '/x y/office-hook.js' --agent-office"); assert.strictEqual(O.hooked(), true);
  put("node /x/office-hook.js --agent-office", { disableAllHooks: true }); assert.strictEqual(O.hooked(), false); fs.writeFileSync(settings, "{"); assert.strictEqual(O.hooked(), false);

  // ---- a later server: remembers the messages, and clears what nobody came for in a day ----
  fs.mkdirSync(path.join(dir, "inbox", "old"), { recursive: true }); fs.mkdirSync(path.join(dir, "onbreak"), { recursive: true }); const ago = new Date(Date.now() - 25 * 3600e3), stale = [["inbox", "old", "1-a.json"], ["delivered", "1-b.json"], ["onbreak", "zzz"]].map((p) => path.join(dir, ...p));
  for (const f of stale) { fs.writeFileSync(f, "{}"); fs.utimesSync(f, ago, ago); }
  const had = O.office().messages.map((m) => m.id); delete require.cache[require.resolve("./office.js")]; const O2 = require("./office.js"); O2.poll();
  assert.deepStrictEqual(O2.office().messages.map((m) => m.id), had); for (const f of stale) assert.ok(!fs.existsSync(f), f); assert.ok(!fs.existsSync(path.join(dir, "inbox", "old")));
  fs.writeFileSync(path.join(dir, "messages.json"), "[{},null,7]"); delete require.cache[require.resolve("./office.js")]; assert.deepStrictEqual(require("./office.js").office().messages, []);

  // ---- --demo over http: the same checks, every route answers, no file is written ----
  fs.rmSync(dir, { recursive: true }); const PORT = await freePort(), srv = spawn(process.execPath, [path.join(__dirname, "server.js"), "--demo", "--port", String(PORT)], { stdio: ["ignore", "pipe", "pipe"] });
  process.on("exit", () => srv.kill("SIGKILL")); let out = ""; srv.stdout.on("data", (d) => (out += d)); srv.stderr.on("data", (d) => (out += d));
  for (const t0 = Date.now(); !/agent-office on/.test(out);) { assert.ok(Date.now() - t0 < 20000 && srv.exitCode === null, "the server did not start: " + out); await sleep(20); }
  const ask = (p, body, h = {}) => new Promise((yes, fail) => { const q = http.request({ host: "127.0.0.1", port: PORT, path: p, method: body ? "POST" : "GET", headers: h }, (x) => { let t = ""; const end = () => yes({ status: x.statusCode, text: t }); x.on("data", (d) => { t += d; if (p === "/events" && t.endsWith("\n\n")) { end(); q.destroy(); } }); x.on("end", end); }); q.on("error", fail); q.end(body && JSON.stringify(body)); });
  const token = (await ask("/")).text.match(/name="office-token" content="(\w+)"/)[1], head = { "x-office-token": token, origin: "http://localhost:" + PORT, "content-type": "application/json" };
  const data = JSON.parse((await ask("/events")).text.slice(6)), one = data.agents.find((a) => a.state === "working");
  for (const k of ["sections", "messages"]) assert.ok(Array.isArray(data[k])); assert.ok(data.hooks.messages);
  for (const [what, body] of Object.entries({ message: { to: { kind: "agent", id: one.id }, text: "hi" }, break: { id: one.id, on: true }, section: { op: "add", label: "Snacks", icon: "star", project: null, words: "" } })) {
    for (const bad of [{ ...head, "x-office-token": "no" }, { ...head, origin: "http://evil.com" }, { ...head, "content-type": "text/plain" }]) assert.strictEqual((await ask("/api/" + what, body, bad)).status, 403);
    assert.strictEqual((await ask("/api/" + what, body, head)).status, 200, what);
  }
  for (const p of ["/api/constructor", "/api/", "/api/poll", "/api/play"]) assert.strictEqual((await ask(p, {}, head)).status, 404);
  assert.ok(!fs.existsSync(dir) , "the demo writes no files"); assert.strictEqual(srv.exitCode, null, out);

  console.log("office ok"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
