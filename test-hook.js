// hooks/office-hook.js and scripts/install-hook.mjs, run for real against temp HOME folders. node test-hook.js
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { spawn, spawnSync } = require("child_process");
const HOOK = path.join(__dirname, "hooks", "office-hook.js"), INSTALL = path.join(__dirname, "scripts", "install-hook.mjs");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "office-hook-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let homes = 0;

// One temp home with helpers for what the server writes.
function office(files = {}) {
  const HOME = path.join(root, "h" + ++homes), dir = path.join(HOME, ".agent-office"), at = (...p) => path.join(dir, ...p);
  const put = (f, v) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f) + ".tmp", typeof v === "string" ? v : JSON.stringify(v)); fs.renameSync(at(f) + ".tmp", at(f)); };
  let n = 0;
  const o = {
    HOME, at, put,
    say: (key, text, id = "m" + ++n) => { put(`inbox/${key}/${1700000000000 + ++n}-${id}.json`, { id, text, at: Date.now() }); return id; },
    rest: (key, ms) => put("breaks.json", key ? { [key]: { since: Date.now(), until: Date.now() + ms } } : {}),
    // runs the hook as Claude Code does; resolves to what it printed and how long it took
    call: (input) => new Promise((resolve) => {
      const t = Date.now(), p = spawn(process.execPath, [HOOK, "--agent-office"], { env: { ...process.env, HOME } });
      let out = "", err = "";
      p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; }); p.stdin.on("error", () => {});
      p.on("close", (code) => {
        assert.strictEqual(code, 0); assert.strictEqual(err, "");
        const json = out && JSON.parse(out), h = (json && json.hookSpecificOutput) || {};
        resolve({ out, json, ms: Date.now() - t, text: h.additionalContext || "", denied: h.permissionDecision === "deny" && json.continue === false, decision: h.permissionDecision });
      });
      p.stdin.end(typeof input === "string" ? input : JSON.stringify({ session_id: "sess", transcript_path: "/x/sess.jsonl", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" }, ...input }));
    }),
    left: (key) => { try { return fs.readdirSync(at("inbox", key)).filter((f) => f.endsWith(".json")).length; } catch { return 0; } },
    delivered: () => { try { return fs.readdirSync(at("delivered")).sort(); } catch { return []; } },
  };
  for (const [f, v] of Object.entries(files)) put(f, v);
  return o;
}

const tests = {
  async "nothing to do: silent"() {
    const o = office();
    for (const i of [{}, { agent_id: "a1" }, "", "{", "null", "[]", "nonsense", "\0\0"]) assert.strictEqual((await o.call(i)).out, "");
    assert.ok(!fs.existsSync(o.at()), "makes no folder");
  },
  async "fired: denied by any of its names, nobody else"() {
    const now = Date.now(), o = office({ "fired.json": { "agent-abc": { firedAt: now }, "s-1": { firedAt: new Date(now).toISOString() }, "x@team": { firedAt: now }, old: { firedAt: now - 25 * 3600e3 } } });
    for (const i of [{ agent_id: "abc" }, { agent_id: "agent-abc" }, { session_id: "s-1" }, { agent_id: "x@team" }, { agent_transcript_path: "/p/subagents/agent-abc.jsonl" },
      '{"session_id":"s-1","hook_event_name":"PreToolUse","tool_input":{"a":"cut of']) assert.ok((await o.call(i)).denied, JSON.stringify(i));
    for (const i of [{ agent_id: "other", session_id: "s-1" }, { agent_id: "old" }, { session_id: "s-2" }, { session_id: "s-1", hook_event_name: "PostToolUse" }]) assert.strictEqual((await o.call(i)).out, "");
    o.say("abc", "hello");
    assert.ok((await o.call({ agent_id: "abc" })).denied); assert.strictEqual(o.left("abc"), 1, "a fired agent gets no messages");
  },
  async "message: to the right one, once, with a note"() {
    const o = office(), a = o.say("sub1", 'Use "blue"\nplease \u0007ok'), b = o.say("sess", "for the lead");
    assert.strictEqual((await o.call({ agent_id: "sub2" })).out, "");
    const r = await o.call({ agent_id: "agent-sub1" });
    assert.strictEqual(r.text, 'Message from the user, sent from their Agent Office page: "Use "blue"\nplease ok"');
    assert.strictEqual(r.decision, undefined); assert.deepStrictEqual(o.delivered(), [a + ".json"]); assert.strictEqual(o.left("sess"), 1);
    const note = JSON.parse(fs.readFileSync(o.at("delivered", a + ".json"), "utf8"));
    assert.strictEqual(note.id, a); assert.ok(Math.abs(Date.now() - note.at) < 5000);
    assert.strictEqual(fs.statSync(o.at("delivered", a + ".json")).mode & 0o777, 0o600);
    assert.strictEqual((await o.call({ agent_id: "sub1" })).out, "");
    assert.ok((await o.call({})).text.includes("for the lead")); assert.ok(o.delivered().includes(b + ".json"));
    assert.deepStrictEqual(fs.readdirSync(o.at("inbox", "sub1")), []);
    o.say("sess", "again");   // input cut off: do not guess whose message it is
    assert.strictEqual((await o.call('{"session_id":"sess","hook_event_name":"PreToolUse","tool_input":{"agent_id":"x"')).out, "");
  },
  async "parallel calls never deliver twice"() {
    const o = office(), N = 24; for (let i = 0; i < N; i++) o.say("p", `<note ${i}>`);
    const all = (await Promise.all(Array.from({ length: 10 }, () => o.call({ agent_id: "p" })))).map((r) => r.text).join("\n");
    for (let i = 0; i < N; i++) assert.strictEqual(all.split(`<note ${i}>`).length - 1, 1, "note " + i);
    assert.strictEqual(o.delivered().length, N);
  },
  async "long messages: 9000 characters per call, in order"() {
    const o = office(); for (const c of "abcde") o.say("q", c.repeat(4000));
    const got = []; for (let i = 0; i < 3; i++) { const t = (await o.call({ agent_id: "q" })).text; assert.ok(t.length <= 9000); got.push([..."abcde"].filter((c) => t.includes(c.repeat(4000))).join("")); }
    assert.deepStrictEqual(got, ["ab", "cd", "e"]);
  },
  async "break: holds only its own key, ends when removed"() {
    const o = office(); o.rest("b1", 60000); const id = o.say("b1", "welcome back");
    let over = false; const held = o.call({ agent_id: "b1" }).then((r) => { over = true; return r; });
    await wait(700);
    const age = Date.now() - fs.statSync(o.at("onbreak", "b1")).mtimeMs; assert.ok(age < 2500, "onbreak touched " + age);
    const others = await Promise.all([{ agent_id: "b2" }, {}, { agent_id: "b3", session_id: "b1" }].map(o.call));
    for (const r of others) assert.ok(r.out === "" && r.ms < 1000, "others are not held: " + r.ms);
    assert.ok(!over); assert.deepStrictEqual(o.delivered(), []);
    const t = Date.now(); o.rest(null); const r = await held;
    assert.ok(Date.now() - t < 900, "let go late"); assert.ok(r.text.includes("welcome back")); assert.deepStrictEqual(o.delivered(), [id + ".json"]);
    assert.ok(!fs.existsSync(o.at("onbreak", "b1")));
  },
  async "break: a lead's break does not hold its agents; it ends by time, by firing, by a broken file"() {
    const o = office(); o.rest("sess", 1200);
    const [lead, sub] = await Promise.all([o.call({}), o.call({ agent_id: "s9" })]);
    assert.ok(lead.ms >= 1000 && lead.ms < 2500, "lead " + lead.ms); assert.ok(sub.ms < 1000, "sub " + sub.ms);
    o.rest("f", 60000); let held = o.call({ agent_id: "f" }); await wait(500);
    o.put("fired.json", { f: { firedAt: Date.now() } }); let r = await held; assert.ok(r.denied && r.ms < 2000);
    o.rest("g", 60000); held = o.call({ agent_id: "g" }); await wait(500); o.put("breaks.json", "{oops"); r = await held; assert.ok(r.out === "" && r.ms < 2000);
    for (const b of [{ until: "soon" }, { until: Date.now() - 1 }, { until: Date.now() + 9e9 }, 7, null]) { o.put("breaks.json", { g: b }); assert.ok((await o.call({ agent_id: "g" })).ms < 1000, JSON.stringify(b)); }
  },
  async "odd files are left alone"() {
    const o = office({ "inbox/k/1-a.json": "{", "inbox/k/2-b.json": "[1]", "inbox/k/3-c.json": { text: 5 }, "inbox/k/4-d.json": JSON.stringify({ id: "big", text: "y".repeat(70000) }), "inbox/k/6-f.json": { id: "../../evil", text: "good one" }, "breaks.json": "[]", "fired.json": " ".repeat(5 << 20) });
    fs.mkdirSync(o.at("inbox/k/5-e.json")); spawnSync("mkfifo", [o.at("inbox/k/0-pipe.json")]);
    const secret = path.join(root, "secret.json"); fs.writeFileSync(secret, JSON.stringify({ id: "s", text: "secret" })); fs.symlinkSync(secret, o.at("inbox/k/0-link.json"));
    const r = await o.call({ agent_id: "k" });
    assert.ok(r.text.includes("good one") && !r.text.includes("secret") && r.ms < 1500); assert.deepStrictEqual(o.delivered(), ["6-f.json"]);
    fs.mkdirSync(path.join(root, "else")); fs.writeFileSync(path.join(root, "else", "1.json"), JSON.stringify({ id: "z", text: "linked" })); fs.symlinkSync(path.join(root, "else"), o.at("inbox/ln"));
    for (const id of ["ln", "..", "../k", "a/b", "__proto__", "x".repeat(5000)]) assert.strictEqual((await o.call({ agent_id: id })).out, "", id);
    const f = office(); fs.mkdirSync(f.HOME); fs.writeFileSync(f.at(), "a file, not a folder"); assert.strictEqual((await f.call({})).out, "");
  },
  async "cannot write: no endless repeats, no lost messages"() {
    const o = office({ delivered: "a file in the way" }); o.say("k", "once");
    assert.ok((await o.call({ agent_id: "k" })).text.includes("once")); assert.strictEqual((await o.call({ agent_id: "k" })).out, "");
    o.say("k", "later"); fs.chmodSync(o.at("inbox", "k"), 0o500);   // cannot be claimed, so it is not handed over again and again
    const r = await o.call({ agent_id: "k" }); fs.chmodSync(o.at("inbox", "k"), 0o700);
    if (process.getuid && process.getuid() !== 0) assert.strictEqual(r.out, "");
    fs.unlinkSync(o.at("delivered")); fs.mkdirSync(o.at("inbox", "dead"), { recursive: true });
    fs.writeFileSync(o.at("inbox", "dead", "1-x.json.claimed-999"), JSON.stringify({ id: "x", text: "left behind" }));
    assert.strictEqual((await o.call({ agent_id: "dead" })).out, "", "a fresh claim belongs to another hook");
  },
  async "full disk (simulated: every file write fails)"() {
    const o = office(), full = path.join(root, "full.js"), id = o.say("k", "still here");
    fs.writeFileSync(full, 'require("fs").writeFileSync = () => { throw Object.assign(new Error("no space"), { code: "ENOSPC" }); };');
    const run = () => spawnSync(process.execPath, ["-r", full, HOOK], { input: JSON.stringify({ agent_id: "k" }), env: { ...process.env, HOME: o.HOME }, encoding: "utf8" });
    const r = run(); assert.strictEqual(r.status, 0); assert.ok(r.stdout.includes("still here"));
    assert.deepStrictEqual(o.delivered(), [id + ".json"]); assert.strictEqual(run().stdout, "");
  },
  async "huge input"() {
    const o = office(); o.say("sess", "hi");
    const r = await o.call({ tool_input: { content: "x".repeat(20 << 20) } }); assert.ok(r.text.includes("hi") && r.ms < 3000, "took " + r.ms);
  },
  async "installer"() {
    const HOME = path.join(root, "inst"), file = path.join(HOME, ".claude", "settings.json"), dot = path.join(HOME, "dot.json");
    const run = (...a) => { const r = spawnSync(process.execPath, [INSTALL, ...a], { env: { ...process.env, HOME }, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
    const read = () => fs.readFileSync(file, "utf8"), backups = () => fs.readdirSync(HOME).filter((f) => f.includes("backup")).length;
    const cmd = (command, timeout) => ({ type: "command", command, timeout }), ours = (s) => s.hooks.PreToolUse.flatMap((g) => g.hooks).filter((h) => /--agent-office/.test(h.command));
    const before = { model: "x", hooks: { Stop: [{ hooks: [cmd("bye", 9)] }], PreToolUse: [{ matcher: "*", hooks: [cmd("mine/fire-hook.js", 3), cmd("node '/old dir/hooks/fire-hook.js' --agent-office", 5)] }, { matcher: "*", hooks: [cmd("node /b/fire-hook.js --agent-office", 5)] }] } };
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(dot, JSON.stringify(before, null, 4)); fs.chmodSync(dot, 0o640); fs.symlinkSync(dot, file);
    const orig = read();
    assert.match(run("--status").out, /older version, firing only/); assert.match(run("--dry-run").out, /Would remove[^]*Would add[^]*nothing was written/); assert.strictEqual(read(), orig);
    assert.strictEqual(run().code, 0);
    const s = JSON.parse(read()), [h] = ours(s);
    assert.strictEqual(ours(s).length, 1); assert.ok(h.command.includes("office-hook.js") && h.timeout === 600);
    assert.deepStrictEqual(s.hooks.PreToolUse[0], { matcher: "*", hooks: [cmd("mine/fire-hook.js", 3)] }); assert.deepStrictEqual(s.hooks.Stop, before.hooks.Stop);
    assert.ok(fs.lstatSync(file).isSymbolicLink()); assert.strictEqual(fs.statSync(dot).mode & 0o777, 0o640); assert.strictEqual(backups(), 1); assert.ok(read().includes('\n    "model"'));
    const once = read(); assert.match(run().out, /Already installed/); assert.strictEqual(read(), once); assert.strictEqual(backups(), 1);
    assert.match(run("--status").out, /installed \(messages, breaks, firing\)/);
    assert.ok(!/Problem|To (update|install)/.test(run("--status").out));
    assert.strictEqual(run("--uninstall").code, 0); assert.strictEqual(ours(JSON.parse(read())).length, 0); assert.strictEqual(JSON.parse(read()).hooks.PreToolUse.length, 1);
    assert.match(run("--uninstall").out, /nothing to remove/); assert.match(run("--status").out, /not installed/);
    for (const odd of ["{ // no", "[]", '{"hooks":[]}', '{"hooks":{"PreToolUse":{}}}']) { fs.writeFileSync(dot, odd); assert.strictEqual(run().code, 1, odd); assert.strictEqual(read(), odd); }
    fs.unlinkSync(dot); assert.strictEqual(run().code, 1, "a dead link");
    fs.unlinkSync(file); assert.strictEqual(run().code, 0); assert.strictEqual(ours(JSON.parse(read())).length, 1);   // no settings yet
    // and the installed command itself runs, through a shell as Claude Code does it
    const o = office({ "fired.json": { z: { firedAt: Date.now() } } });
    const sh = spawnSync(ours(JSON.parse(read()))[0].command, { shell: true, input: JSON.stringify({ agent_id: "z" }), env: { ...process.env, HOME: o.HOME }, encoding: "utf8" }); assert.match(sh.stdout, /"deny"/);
  },
};

(async () => {
  try { for (const [name, run] of Object.entries(tests)) { await run().catch((e) => { e.message = `[${name}] ${e.message}`; throw e; }); } console.log(`test-hook: ${Object.keys(tests).length} ok`); }
  catch (e) { console.error(e); process.exitCode = 1; }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
})();
