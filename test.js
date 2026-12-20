"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const T = require("./transcripts.js");
const { activity, titleOf, feed, blank, readTail, settle, view, agents, configure, config, cwdOf, pollHired } = T;
const { DEPT_IDS, classify, projectName } = require("./roles.js");
// server.js still loads (without listening) and keeps its old exports
assert.strictEqual(require("./server.js").view, view);

assert.deepStrictEqual(activity("Read", { file_path: "C:\\x\\app.js" }), { kind: "read", file: "app.js", text: "reading app.js" });
assert.strictEqual(activity("Edit", { file_path: "/x/app.js" }).kind, "edit");
assert.strictEqual(activity("Bash", { command: "cd /x && git commit -m hi" }).kind, "git");
assert.strictEqual(activity("Bash", { command: "npm test" }).kind, "test");
assert.strictEqual(activity("Bash", { command: "cd /x; grep -n foo src/app.js | head" }).text, "looking through app.js");
assert.strictEqual(activity("SomethingNew", {}).text, "using SomethingNew");
{ const t0 = Date.now(); activity("Bash", { command: "echo cat " + "a".repeat(200000) + " | base64 -d" }); assert.ok(Date.now() - t0 < 1000, "a huge command line does not stall the server"); }
assert.deepStrictEqual(titleOf("Agent: Ada | Fixes the parser\nmore", {}), { name: "Ada", task: "Fixes the parser", sure: true });
assert.strictEqual(titleOf("x", { description: "Moss: Tidies styles" }).name, "Moss");

// one message split over several lines counts its tokens once; a half-written line waits for the rest
const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "office-")), "agent-1.jsonl"), a = blank("1", {});
const line = (o) => JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", ...o }) + "\n";
const msg = (content, stop_reason) => line({ type: "assistant", message: { id: "m1", usage: { output_tokens: 50 }, stop_reason, content } });
const second = msg([{ type: "tool_use", id: "tu1", name: "Edit", input: { file_path: "é.js" } }]);
const result = (id, is_error) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error, content: "x" }] } });
fs.writeFileSync(f, line({ type: "user", message: { content: "Agent: Ada | Fixes it" } }) + msg([{ type: "text", text: "Looking." }]) + second.slice(0, 40));
readTail(f, a); assert.strictEqual(a.name, "Ada"); assert.strictEqual(a.edits, 0);
fs.appendFileSync(f, second.slice(40)); readTail(f, a);
// the edit shows as what it is doing at once, but counts only once its result says it worked
assert.strictEqual(a.tokens, 50); assert.strictEqual(a.edits, 0); assert.strictEqual(a.file, "é.js"); assert.strictEqual(a.done, false);
assert.deepStrictEqual(a.files, {});
fs.appendFileSync(f, result("nope") + result("tu1")); readTail(f, a);
assert.strictEqual(a.edits, 1); assert.deepStrictEqual(a.files, { "é.js": 1 }); assert.strictEqual(a.log[a.log.length - 1].ok, true);
assert.deepStrictEqual(a.pending, {});
// a failed edit and a failed read count for nothing; an error result counts as an error
fs.appendFileSync(f, msg([{ type: "tool_use", id: "tu2", name: "Write", input: { file_path: "/x/b.js" } }, { type: "tool_use", id: "tu3", name: "Read", input: { file_path: "/x/c.js" } }]) + result("tu2", true) + result("tu3", true));
readTail(f, a);
assert.strictEqual(a.edits, 1); assert.deepStrictEqual(a.files, { "é.js": 1 }); assert.strictEqual(a.errors, 2);
assert.deepStrictEqual(a.log.slice(-2).map((l) => [l.kind, l.ok]), [["edit", false], ["read", false]]);
// a successful read counts the file, not an edit
fs.appendFileSync(f, msg([{ type: "tool_use", id: "tu4", name: "Read", input: { file_path: "/x/c.js" } }]) + result("tu4")); readTail(f, a);
assert.strictEqual(a.edits, 1); assert.strictEqual(a.files["c.js"], 1);
feed(a, JSON.parse(line({ type: "assistant", message: { id: "m2", stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] } })));
assert.strictEqual(a.done, true);

// a workflow agent: a harness preamble first, the "Agent:" line in the next message
{
  const w = blank("w", { description: "build:server" }), u = (text) => ({ type: "user", timestamp: "2026-01-01T00:00:00Z", message: { content: text } });
  feed(w, u("[Workflow harness] the user asked for something")); assert.match(w.name, /^[A-Z][a-z]+$/, "a person's name, not the task"); assert.strictEqual(w.handle, "build");
  const two = ["n1", "n2", "n3"].map((id) => { const b = blank(id, { description: "Write data topics" }); agents.set(id, b); feed(b, u("Go and write")); return b; });
  assert.strictEqual(new Set(two.map((b) => b.name)).size, 3, "everybody has another name"); assert.ok(two.every((b) => /^[A-Z][a-z]+$/.test(b.name) && b.task === "Write data topics")); for (const b of two) agents.delete(b.id);
  const moss = blank("m", { description: "Moss: Tidies styles" }); feed(moss, u("Go")); assert.strictEqual(moss.name, "Moss", "a given name stays");
  feed(w, u("Agent: Weld | Joins the parts\n\nmore")); assert.strictEqual(w.name, "Weld"); assert.strictEqual(w.task, "Joins the parts");
  feed(w, u("Agent: Other | Not this one")); assert.strictEqual(w.name, "Weld");
}

// departments: from words first, and they stick
const who = (name, task, extra) => Object.assign(blank("x", {}), { name, task }, extra);
assert.strictEqual(classify(who("Echo", "Writes the missing tests")), "qa");
assert.strictEqual(classify(who("Pixel", "Draws the empty-state screens")), "frontend");
assert.strictEqual(classify(who("Server", "Builds the server part")), "backend");
assert.strictEqual(classify(who("Drift", "Writes the SQL migration")), "data");
assert.strictEqual(classify(who("Juno", "Reviews the new API routes")), "review");
assert.strictEqual(classify(who("Frost", "Checks the auth headers")), "security");
assert.strictEqual(classify(who("Mist", "Updates the README")), "docs");
assert.strictEqual(classify(who("Vane", "Sets up the Docker build")), "ops");
assert.strictEqual(classify(who("Muse", "Researches the UI layout")), "research");
assert.strictEqual(classify(who("Ada", "Fixes the parser")), "general");
const sticky = who("Ada", "Writes the missing tests"); classify(sticky); sticky.task = "Fixes the CSS"; assert.strictEqual(classify(sticky), "qa");
// no words: what it does decides, until 8 tool calls
const busy = who("Ada", "Fixes the parser", { tools: 3, log: [{ kind: "test", text: "npm test" }, { kind: "test", text: "npm test" }, { kind: "read", text: "reading" }] });
assert.strictEqual(classify(busy), "qa");
busy.log = [{ kind: "edit", file: "a.css", text: "" }, { kind: "edit", file: "b.tsx", text: "" }]; assert.strictEqual(classify(busy), "frontend");
busy.tools = 8; busy.log = [{ kind: "edit", file: "a.md", text: "" }]; assert.strictEqual(classify(busy), "docs");
busy.log = [{ kind: "test", text: "" }]; assert.strictEqual(classify(busy), "docs");
assert.strictEqual(classify(who("agent", "", { log: [{ kind: "git", text: "" }, { kind: "read", text: "" }] })), "ops");
// an office open for days: the long silent and the oldest finished ones are left out, hires that can come back stay
{
  const kept = [...agents], now = Date.now(), add = (id, o) => agents.set(id, Object.assign(blank(id, {}), { born: now, last: now }, o)); agents.clear();
  add("agent-old", { last: now - 13 * 3600e3 }); add("agent-quiet", { last: now - 3600e3 }); add("hired-old", { last: now - 13 * 3600e3, hired: true, done: true, canResume: true });
  for (let i = 0; i < 300; i++) add("agent-d" + i, { done: true, last: now - i });
  const ids = view().agents.map((a) => a.id); assert.ok(!ids.includes("agent-old") && ids.includes("agent-quiet") && ids.includes("hired-old")); assert.ok(ids.includes("agent-d0") && !ids.includes("agent-d299")); assert.strictEqual(ids.length, 252);
  agents.clear(); for (const [k, a] of kept) agents.set(k, a);
}

// the floor is where an agent works, not where the session that started it runs
{
  const os2 = require("os"), realHome = os2.homedir, H = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "office-place-"))); os2.homedir = () => H;
  for (const d of ["gg/office/.git", "gg/office/web", "gg/shop/.git", "gg/docs/.git", "gg/plain", ".claude/x/.git"]) fs.mkdirSync(path.join(H, d), { recursive: true });
  const office = path.join(H, "gg/office"), at = (d) => path.join(H, "gg", d); configure({ floors: () => [at("plain")] }); let n = 0;
  const go = (cwd, prompt, ...uses) => { const b = blank("place" + ++n, {}); T.feed(b, { type: "user", cwd, message: { content: prompt } }); for (const [name, input] of uses) T.feed(b, { type: "assistant", message: { content: [{ type: "tool_use", id: "p" + ++n, name, input }] } }); T.settle(b, ""); return b.project; };
  const read = (f) => ["Read", { file_path: f }], edit = (f) => ["Edit", { file_path: f }];
  assert.strictEqual(go(office, "Fix the bug"), "office");
  assert.strictEqual(go(office, `Work in ${at("shop")}. Read CLAUDE.md first.`), "shop", "the task names the folder");
  assert.strictEqual(go(office, `Work in ${at("plain")} (no git there)`), "plain", "a floor without git counts");
  assert.strictEqual(go(office, `Compare ${at("shop")} with ours`, edit(path.join(office, "web/a.js"))), "office", "edits beat the task");
  assert.strictEqual(go(office, "Go", edit(at("docs/a.md")), read(at("shop/a.js")), read(at("shop/b.js")), read(at("shop/c.js"))), "docs", "edits beat reads");
  assert.strictEqual(go(office, "Look", read(at("shop/a.js"))), "office", "one read does not move anybody");
  assert.strictEqual(go(office, "Look", read(at("shop/a.js")), read(at("shop/b.js")), ["Bash", { command: `cd ${at("shop")} && ls` }]), "shop");
  assert.strictEqual(go(path.join(office, "web"), "Go", edit(path.join(office, "server.js"))), "web", "the same repository stays one floor");
  assert.strictEqual(go(office, "Go", edit(path.join(H, ".claude/x/a.md")), edit("/private/tmp/notes.md")), "office", "hidden folders and scratch files are no project");
  os2.homedir = realHome; configure({ floors: () => [] });
}

// projects: cwd first, else the folder Claude Code made for it
assert.strictEqual(projectName("/Users/me/gg/agent-office", ""), "agent-office");
assert.strictEqual(projectName("C:\\code\\shop\\", ""), "shop");
assert.strictEqual(projectName("", "/nowhere/.claude/projects/-Users-nobody-zz-my-app/abc/subagents/agent-1.jsonl"), "my-app");
assert.strictEqual(projectName("", "/nowhere/.claude/projects/-home-nobody-shop/abc/subagents/x/agent-1.jsonl"), "shop");
const g = path.join(path.dirname(f), "-Users-nobody-zz-site", "s1", "subagents"); fs.mkdirSync(g, { recursive: true });
const gf = path.join(g, "agent-2.jsonl"), b = blank("2", {}); settle(b, gf); assert.strictEqual(b.project, "site");
fs.writeFileSync(gf, line({ type: "user", cwd: "/work/weather-api", message: { content: "Agent: Gale | Fixes the flaky e2e tests" } }) + line({ type: "user", cwd: "/work/other", message: { content: "more" } }));
readTail(gf, b); assert.strictEqual(b.project, "weather-api"); assert.strictEqual(b.dept, "qa");

// every agent in the view has a project and a department; --private numbers the projects
agents.clear();
[["p1", "shop", 1], ["p2", "blog", 2], ["p3", "shop", 3]].forEach(([id, project, born]) => agents.set(id, Object.assign(blank(id, {}), { name: "Ada", project, born, dept: "docs" })));
const open = view(false).agents, priv = view(true).agents;
assert.deepStrictEqual(open.map((x) => [x.project, x.dept]), [["shop", "docs"], ["blog", "docs"], ["shop", "docs"]]);
assert.deepStrictEqual(priv.map((x) => [x.project, x.dept]), [["Project 1", "docs"], ["Project 2", "docs"], ["Project 1", "docs"]]);

// hired runs (control.js): shown from their main-session transcript, department fixed, done on exit;
// fired agents carry fired/firedAt; projects say whether a hire can go there
{
  const Ctl = require("./control.js"), keep = { hiredRuns: Ctl.hiredRuns, firedInfo: Ctl.firedInfo, firedMap: Ctl.firedMap, root: config.root };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "office-hire-")), cwd = "/work/shop.app";
  configure({ root }); agents.clear();
  const dir = path.join(root, T.encodeCwd(cwd)); fs.mkdirSync(dir, { recursive: true });
  assert.strictEqual(T.encodeCwd(cwd), "-work-shop-app");
  const now = Date.now(), at = (ago) => new Date(now - ago).toISOString();
  const run = { id: "hired-k1", key: "k1", pid: 1, sessionId: "", name: "Nova", dept: "docs", project: "shop.app", cwd, startedAt: now - 5000, done: false, transcript: "" };
  Ctl.hiredRuns = () => [run];
  let fired = {}; Ctl.firedInfo = (id) => fired[id] || null; Ctl.firedMap = () => fired;
  assert.strictEqual(pollHired(), true);
  let h = view(false).agents.find((x) => x.id === "hired-k1");
  assert.ok(h && h.hired && !h.fired && h.name === "Nova" && h.dept === "docs" && h.project === "shop.app" && h.state === "working");
  // the session id arrives: no transcript path given, so it is found under root/<encoded cwd>
  run.sessionId = "s-123";
  fs.writeFileSync(path.join(dir, "s-123.jsonl"),
    JSON.stringify({ type: "user", timestamp: at(4000), cwd, message: { content: "Agent: Nova | Writes the API tests\n\nWrites the API tests" } }) + "\n" +
    JSON.stringify({ type: "assistant", timestamp: at(3000), cwd, message: { id: "h1", content: [{ type: "tool_use", id: "x1", name: "Edit", input: { file_path: "README.md" } }] } }) + "\n" +
    JSON.stringify({ type: "user", timestamp: at(2000), cwd, message: { content: [{ type: "tool_result", tool_use_id: "x1" }] } }) + "\n");
  assert.strictEqual(pollHired(), true);
  h = view(false).agents.find((x) => x.id === "hired-k1");
  assert.strictEqual(h.task, "Writes the API tests"); assert.strictEqual(h.dept, "docs"); assert.strictEqual(h.edits, 1);
  assert.strictEqual(agents.get("hired-k1").hiredAt, now - 5000);
  // project -> cwd for hiring, by the shown name (a "Project N" name under --private), never the path in the view
  assert.strictEqual(cwdOf("shop.app", false), cwd); assert.strictEqual(cwdOf("nope", false), "");
  const pv = view(true), shown = pv.agents.find((x) => x.id === "hired-k1").project;
  assert.strictEqual(cwdOf(shown, true), cwd);
  assert.deepStrictEqual(view(false).projects, [{ project: "shop.app", hasCwd: true }]);
  assert.ok(!JSON.stringify(view(false)).includes("/work/shop.app"));
  // fired: marked on the agent, with a feed line, and kept even if control forgets it
  fired = { "hired-k1": { firedAt: now - 1000, name: "Nova" } };
  h = view(false).agents.find((x) => x.id === "hired-k1");
  assert.strictEqual(h.fired, true); assert.strictEqual(h.firedAt, now - 1000);
  assert.deepStrictEqual(h.log[h.log.length - 1], { t: now - 1000, kind: "fired", text: "was fired" });
  assert.strictEqual(view(true).agents[0].log.slice(-1)[0].text, "was fired");
  fired = {}; assert.strictEqual(view(false).agents[0].fired, true);
  // the process exits: done, and later lines do not wake it up
  run.done = true; run.exitedAt = now; pollHired();
  assert.strictEqual(view(false).agents[0].state, "done");
  fs.appendFileSync(path.join(dir, "s-123.jsonl"), JSON.stringify({ type: "assistant", timestamp: at(0), message: { id: "h2", content: [{ type: "tool_use", id: "x2", name: "Read", input: { file_path: "a.js" } }] } }) + "\n");
  pollHired(); assert.strictEqual(view(false).agents[0].state, "done");
  // fired while it was being started again: up for a moment until it is stopped, and never back at work
  Object.assign(run, { done: false, resumedAt: now + 500 }); pollHired();
  assert.strictEqual(view(false).agents[0].state, "done"); assert.strictEqual(view(false).agents[0].canMessage, false);
  run.done = true; pollHired();
  // started again with a message: at work again, and the old run's last line does not end it
  Object.assign(run, { done: false, resumedAt: now + 1000 }); agents.get("hired-k1").fired = false; pollHired();
  const tell = (t, stop_reason) => feed(agents.get("hired-k1"), { type: "assistant", timestamp: new Date(t).toISOString(), message: { id: "r" + t, stop_reason, content: [{ type: "text", text: "Bye." }] } });
  tell(now + 500, "end_turn"); assert.strictEqual(view(false).agents[0].state, "working");
  tell(now + 2000, "end_turn"); assert.strictEqual(view(false).agents[0].state, "done");
  // no control.js functions: no hired runs and no crash
  Ctl.hiredRuns = undefined; Ctl.firedInfo = undefined; assert.strictEqual(pollHired(), false);
  Object.assign(Ctl, { hiredRuns: keep.hiredRuns, firedInfo: keep.firedInfo, firedMap: keep.firedMap }); configure({ root: keep.root }); agents.clear();
}

// custom sections: words win over the built-in sections, only on their own project, and people move
// back when the section goes; someone hired into a section stays there
{
  const R = require("./roles.js"), sec = (o) => ({ id: "custom-1", label: "Games", icon: "star", project: null, words: ["game", "ui"], ...o });
  assert.strictEqual(R.setSections([sec()]), true); assert.strictEqual(R.setSections([sec()]), false);
  assert.strictEqual(classify(who("Pip", "Tests the Games page")), "custom-1");      // endings of a longer word count
  assert.strictEqual(classify(who("Pip", "Builds the endgames")), "ops");            // not the middle of a word
  assert.strictEqual(classify(who("Pip", "Builds the server")), "backend");          // "ui" is not in "Builds"
  const p = who("Pip", "Tests a game", { project: "shop" }), hired = who("Kit", "Writes docs", { project: "shop", hired: true, dept: "custom-1", deptBy: "fixed" }), old = who("Ona", "Edits the README", { project: "shop", hired: true, dept: "qa", deptBy: "fixed" });
  agents.clear(); [p, hired, old].forEach((x, i) => { x.id = "a" + i; classify(x); agents.set(x.id, x); });
  const depts = (v) => v.agents.map((x) => x.dept);
  assert.deepStrictEqual(depts(view(false)), ["custom-1", "custom-1", "qa"]);
  assert.strictEqual(view(false).sections[0].label, "Games");
  R.setSections([sec({ project: "shop" })]); assert.deepStrictEqual(depts(view(false)), ["custom-1", "custom-1", "qa"]);
  assert.strictEqual(view(true).sections[0].project, view(true).agents[0].project);   // the shown name under --private
  R.setSections([sec({ project: "blog" })]); assert.deepStrictEqual(depts(view(false)), ["qa", "docs", "qa"]);
  assert.ok(!R.isDept("custom-1", "shop") && R.isDept("custom-1", "blog") && R.isDept("qa", "shop") && !R.isDept("nope"));
  R.setSections([]); assert.deepStrictEqual(depts(view(false)), ["qa", "docs", "qa"]);
  const c = R.cleanSection({ label: "  Big   Ideas ", words: "Idea, plan,idea" });
  assert.deepStrictEqual(c.section, { id: "c-big-ideas", label: "Big Ideas", icon: "general", project: null, words: ["idea", "plan"], custom: true });
  for (const bad of [{ label: "" }, { label: "x".repeat(25) }, { label: "a", icon: "../x" }, { label: "a", project: 3 }]) assert.strictEqual(R.cleanSection(bad).ok, false);
  agents.clear();
}
// breaks, messages: office.js hands them in through configure
{
  const keep = { ...config }, now = Date.now(), on = { state: "on", since: now - 3e6, until: now + 6e5 };
  const mk = (id, o) => agents.set(id, Object.assign(blank(id, {}), { name: "Ada Two", project: "shop", cwd: "/w/shop", last: now, born: now }, o));
  mk("a1", { last: now - 3e6 }); mk("a2"); mk("a3"); mk("a4", { done: true }); mk("a5", { done: true, hired: true, dept: "qa", deptBy: "fixed", canResume: true });
  configure({ breakOf: (id) => (id === "a1" ? on : null), office: () => ({ messages: [{ id: "m", to: { kind: "agent", id: "a1" }, toName: "Ada Two", text: "secret", agentId: "a1", state: "failed", note: "Ada Two was fired" }], hooks: { messages: true } }) });
  const v = view(false), by = (id) => v.agents.find((x) => x.id === id);
  assert.deepStrictEqual([by("a1").break, by("a1").state, by("a1").text], [on, "working", "on a break"]);   // held, so not quiet
  assert.deepStrictEqual(["a1", "a2", "a3", "a4", "a5"].map((id) => by(id).canMessage), [true, true, true, false, true]);
  assert.ok(v.hooks.messages && !("playground" in v) && !("playground" in by("a1")) && v.messages[0].text === "secret");
  const p = JSON.stringify(view(true)); assert.ok(!p.includes("secret") && !p.includes("Ada Two"));
  configure({ breakOf: () => { throw new Error("x"); }, office: null }); assert.strictEqual(view(false).agents[0].break, null);
  for (let i = 0; i < 70; i++) mk("c" + i, { log: Array.from({ length: 40 }, (_, t) => ({ t })) });
  assert.strictEqual(view(false).agents.find((x) => x.id === "c3").log.length, 12);
  configure(keep); agents.clear();
}
// the demo on a fake clock: every button answers like the API, and things happen in the right order
{
  const G = globalThis, orig = { now: Date.now, setTimeout: G.setTimeout, setInterval: G.setInterval }, keep = { ...config };
  let now = Date.now(), jobs = [];
  Date.now = () => now; G.setTimeout = (f, ms) => { jobs.push({ at: now + ms, f }); }; G.setInterval = (f, ms) => { jobs.push({ at: now + ms, f, ms }); };
  const run = (ms) => { const end = now + ms; for (;;) { const j = jobs.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!j) break; now = Math.max(now, j.at); if (j.ms) j.at += j.ms; else jobs.splice(jobs.indexOf(j), 1); j.f(); } now = end; };
  const until = (f, ms) => { for (const end = now + ms; now < end;) { run(300); if (f()) return true; } return false; };
  try {
    const D = require("./demo.js"); configure({ demo: true }); D.demo(() => {});
    const V = () => view(false), ag = (id) => V().agents.find((x) => x.id === id), msg = (id) => V().messages.find((m) => m.id === id);
    const fresh = () => V().agents.find((x) => x.state === "working" && !x.break && x.said !== undefined);
    const v0 = V(); assert.strictEqual(v0.sections.length, 1); assert.ok(v0.agents.filter((x) => x.dept === "c-mobile").length >= 2);
    assert.ok(v0.agents.some((x) => x.break && x.break.state === "on") && v0.hooks.messages);
    // a message: waiting, then delivered 1-4 s later, and the reader answers it
    let a = fresh(), r = D.message({ to: { kind: "agent", id: a.id }, text: "Please add a dark mode" }), t0 = now;
    assert.ok(r.ok && r.state === "waiting" && msg(r.ids[0]).state === "waiting" && r.body.ids);
    assert.ok(until(() => msg(r.ids[0]).state === "delivered", 5e3) && now - t0 >= 900);
    assert.ok(ag(a.id).said.includes("dark mode")); assert.ok(V().links.some((l) => l.from === "user" && l.to === a.id && l.kind === "message"));
    assert.ok(until(() => /^Done: .*dark mode/.test(ag(a.id).said), 40e3));
    // a break: asked, on, and back by itself; a message sent meanwhile waits for the return
    a = fresh(); assert.ok(D.break({ id: a.id, on: true, minutes: 2 }).ok); assert.strictEqual(ag(a.id).break.state, "asked");
    assert.ok(until(() => (ag(a.id).break || {}).state === "on", 5e3));
    r = D.message({ to: { kind: "agent", id: a.id }, text: "Hi?" }); run(5e3); assert.strictEqual(msg(r.ids[0]).state, "waiting");
    assert.ok(until(() => !ag(a.id).break, 12e3) && until(() => msg(r.ids[0]).state === "delivered", 3e3));
    const L = V().leads[0].id; assert.ok(D.break({ id: L, minutes: 60 }).ok); run(4e3); assert.strictEqual(V().leads.find((x) => x.id === L).break.state, "on");
    D.break({ id: L, on: false }); assert.strictEqual(V().leads.find((x) => x.id === L).break, null);
    // whole sections, an empty one, and sections of the user's own
    r = D.section({ op: "add", label: "Search", icon: "star", project: "todo-app", words: "search" }); assert.ok(r.ok && V().agents.some((x) => x.dept === r.id));
    const n = V().agents.filter((x) => x.dept === r.id && x.state === "working").length;
    assert.strictEqual(D.message({ to: { kind: "section", project: "todo-app", dept: r.id }, text: "hello" }).ids.length, n);
    assert.ok(D.section({ op: "edit", id: r.id, label: "Finding" }).ok && V().sections[1].label === "Finding" && V().sections[1].words[0] === "search");
    const none = D.message({ to: { kind: "section", project: "weather-api", dept: "c-mobile" }, text: "hello" }); assert.deepStrictEqual([none.status, none.canHire], [409, true]);
    const h = D.hire({ project: "todo-app", dept: r.id, task: "Sorts the mail" }); assert.ok(h.ok && ag(h.id).dept === r.id);
    assert.ok(D.section({ op: "remove", id: r.id }).ok && ag(h.id).dept === "general" && V().sections.length === 1);
    // a finished hired run is restarted by a message
    assert.ok(until(() => ag(h.id).state === "done", 200e3)); assert.ok(ag(h.id).canMessage);
    r = D.message({ to: { kind: "agent", id: h.id }, text: "One more thing" }); assert.ok(until(() => msg(r.ids[0]).state === "resumed", 5e3) && ag(h.id).state === "working");
    // somebody new from a message
    D.message({ to: { kind: "new", project: "todo-app", dept: "docs" }, text: "Write a changelog" }).catch(() => {}); assert.ok(V().agents.some((x) => x.task === "Write a changelog" && x.dept === "docs" && x.hired));   // the reply comes a tick later (staff.js)
    const f = fresh(); D.message({ to: { kind: "agent", id: f.id }, text: "hm" }); D.fire(f.id); run(4e3); assert.strictEqual(V().messages.filter((m) => m.agentId === f.id).pop().state, "failed");
    for (const bad of [D.message({ to: { kind: "agent", id: "x" }, text: "a" }), D.message({ to: {}, text: "a" }), D.message({}), D.break({ id: "x" }), D.break({ id: a.id, minutes: 99 }), D.section({ op: "edit", id: "x" }), D.hire({ project: "constructor", dept: "qa", task: "x" })]) assert.ok(!bad.ok && bad.error && bad.status >= 400);
    // an hour later the lounge still has company, and nothing piles up
    let lounge = 0; for (let i = 0; i < 360; i++) { run(10e3); const v = V(); lounge += v.agents.some((x) => x.break && x.break.state === "on"); assert.ok(v.agents.length < 60 && v.messages.length <= 60); }
    assert.ok(lounge > 300, `lounge ${lounge} of 360`);
  } finally { Date.now = orig.now; G.setTimeout = orig.setTimeout; G.setInterval = orig.setInterval; configure(keep); require("./roles.js").setSections([]); agents.clear(); T.leads.clear(); }
}

// roles.js keeps its own copy of the department ids: they must match public/kinds.js
(async () => {
  const src = fs.readFileSync(path.join(__dirname, "public", "kinds.js"), "utf8");
  const { DEPTS, DEPT_ORDER, setSections, isCustom } = await import("data:text/javascript," + encodeURIComponent(src));
  assert.deepStrictEqual(DEPT_IDS, DEPT_ORDER);
  // the page's own list: custom sections come and go in place, before General
  const one = { id: "custom-1", label: "Games", icon: "star", project: null };
  assert.ok(setSections([one, { id: "qa", label: "No" }]) && !setSections([one, { id: "qa", label: "No" }]));
  assert.deepStrictEqual(DEPT_ORDER.slice(-2), ["custom-1", "general"]); assert.strictEqual(DEPTS["custom-1"].label, "Games"); assert.ok(isCustom("custom-1") && !isCustom("qa") && DEPTS.qa.label === "QA & Testing");
  setSections([{ ...one, label: "Fun" }]); assert.ok(DEPTS["custom-1"].label === "Fun" && DEPT_ORDER.length === DEPT_IDS.length + 1);
  setSections(); assert.deepStrictEqual(DEPT_IDS, DEPT_ORDER); assert.ok(!DEPTS["custom-1"]);
  console.log("ok");
})().catch((e) => { console.error(e); process.exit(1); });
