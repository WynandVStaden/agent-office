"use strict";
// Tests for an office left open for days: reading many long transcripts without stalling the server,
// names that do not run out, and a poll that keeps going when one part of it fails. A temporary HOME,
// so the real ~/.claude and ~/.agent-office are never touched.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "office-general-"));
process.env.HOME = HOME; process.env.USERPROFILE = HOME; delete process.env.CLAUDE_CONFIG_DIR;
process.on("exit", () => fs.rmSync(HOME, { recursive: true, force: true }));
const T = require("./transcripts.js");
const ROOT = path.join(HOME, ".claude", "projects"), SUB = path.join(ROOT, "-x-app", "sess-1", "subagents");
fs.mkdirSync(SUB, { recursive: true });
T.configure({ root: ROOT, demo: true, since: 60 * 60e3, start: Date.now() });

// ---- a start with long transcripts is spread over several polls, newest first, and nothing is lost ----
{
  const line = (o) => JSON.stringify({ timestamp: new Date().toISOString(), ...o }) + "\n", pad = "x".repeat(2000);
  const write = (id, n, ago) => {
    let s = line({ type: "user", message: { content: "Agent: " + id + " | reads a lot" } });
    for (let i = 0; i < n; i++) s += line({ type: "assistant", message: { id: id + i, content: [{ type: "text", text: pad }, { type: "tool_use", name: "Grep", input: { pattern: "p" } }] } });
    const f = path.join(SUB, "agent-" + id + ".jsonl"); fs.writeFileSync(f, s); const t = (Date.now() - ago) / 1000; fs.utimesSync(f, t, t); return s.length;
  };
  const sizes = [write("Old", 400, 60e3), write("New", 400, 0), write("Mid", 400, 30e3)], total = sizes.reduce((x, y) => x + y);
  T.configure({ pollBytes: 300 * 1024 });
  const read = () => [...T.tails.entries()].filter(([k]) => !k.startsWith("lead|")).reduce((n, [, t]) => n + t.pos, 0);
  assert.strictEqual(T.poll(), true); assert.ok(read() <= 300 * 1024, "one poll keeps to its budget: " + read());
  assert.strictEqual(T.agents.get("agent-New").name, "New", "who worked last is read first"); assert.strictEqual(T.agents.get("agent-Old").tools, 0);
  let polls = 1; while (T.poll()) polls++;
  assert.ok(polls >= 3, "spread over polls: " + polls); assert.strictEqual(read(), total);
  for (const id of ["Old", "Mid", "New"]) assert.strictEqual(T.agents.get("agent-" + id).tools, 400, id + " is read whole");
  T.readTail(path.join(SUB, "agent-New.jsonl"), T.agents.get("agent-New"));   // outside poll() there is no budget left over
  fs.appendFileSync(path.join(SUB, "agent-New.jsonl"), line({ type: "assistant", message: { id: "z", content: [{ type: "tool_use", name: "Grep", input: { pattern: "q" } }] } }));
  T.readTail(path.join(SUB, "agent-New.jsonl"), T.agents.get("agent-New")); assert.strictEqual(T.agents.get("agent-New").tools, 401);
  T.configure({ pollBytes: 16 * 1024 * 1024 });
}

// ---- names: whoever left the office long ago gives theirs back ----
{
  const long = Date.now() - 13 * 3600e3;
  for (let i = 0; i < 150; i++) { const id = "agent-gone" + i; T.agents.set(id, Object.assign(T.blank(id, {}), { name: T.nameFor(id), last: long, done: true })); }
  const here = Object.assign(T.blank("agent-here", {}), { last: Date.now() }); here.name = T.nameFor("agent-here"); T.agents.set("agent-here", here);
  assert.ok(!/\d$/.test(here.name), "a plain name again: " + here.name);
  for (let i = 0; i < 20; i++) assert.notStrictEqual(T.nameFor("agent-new" + i), here.name, "never the name of somebody still here");
  const hired = Object.assign(T.blank("hired-x", {}), { hired: true, last: long, done: true }); hired.name = T.nameFor("hired-x"); T.agents.set("hired-x", hired);
  for (let i = 0; i < 20; i++) assert.notStrictEqual(T.nameFor("agent-other" + i), hired.name, "a hire keeps their name");
  for (const id of [...T.agents.keys()]) if (/^agent-(gone|here)|^hired-x$/.test(id)) T.agents.delete(id);
}

// ---- the server's poll: a part that keeps failing does not stop the others ----
{
  const errors = []; const err = console.error; console.error = (...a) => errors.push(a.join(" "));
  const server = require("./server.js"), O = require("./office.js"), S = require("./staff.js");
  const calls = [], real = { t: T.poll, o: O.poll, s: S.poll };
  T.poll = () => { calls.push("t"); throw new Error("bad transcript"); }; O.poll = () => { calls.push("o"); return false; }; S.poll = () => { calls.push("s"); return true; };
  try {
    assert.strictEqual(server.tick(), true); assert.strictEqual(server.tick(), true);
    assert.deepStrictEqual(calls, ["t", "o", "s", "t", "o", "s"]); assert.strictEqual(errors.length, 1, "each new problem is said once: " + errors);
    S.poll = () => false; assert.strictEqual(server.tick(), false);
  } finally { Object.assign(T, { poll: real.t }); O.poll = real.o; S.poll = real.s; console.error = err; }
}

console.log("general ok");
