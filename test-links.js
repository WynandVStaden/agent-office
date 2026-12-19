"use strict";
// Interactions between agents: leads, and links that come only from what the transcripts show
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { blank, readTail, settle, view, pollLeads, agents, leads } = require("./transcripts.js");
const { links, touches, handed, pending, toolUse, toolResult, message, resolve, linksView, bind } = require("./links.js");

{
  agents.clear(); leads.clear(); links.length = 0; touches.clear();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bubbles-links-")), now = Date.now();
  const sess = path.join(root, "-work-app", "s1"), sub = path.join(sess, "subagents"); fs.mkdirSync(sub, { recursive: true });
  const at = (ago) => new Date(now - ago).toISOString();
  const L = (ago, o) => JSON.stringify({ timestamp: at(ago), cwd: "/work/app", ...o }) + "\n";
  const ask = (ago, who) => L(ago, { type: "user", message: { content: "Agent: " + who + " | Does a thing" } });
  // each tool call comes back with its result (an error when err is set): only a call that worked counts
  const tool = (ago, name, input, err) => { const tu = "tu" + Math.random(); return L(ago, { type: "assistant", message: { id: "m" + Math.random(), content: [{ type: "tool_use", id: tu, name, input }] } }) + L(ago, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: tu, is_error: !!err, content: err ? "<tool_use_error>String to replace not found</tool_use_error>" : "ok" }] } }); };
  const end = (ago) => L(ago, { type: "assistant", message: { id: "e" + Math.random(), stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] } });
  // the lead's own transcript: busy right now, and it messages Bee by id
  fs.writeFileSync(sess + ".jsonl", tool(20e3, "SendMessage", { to: "bb", message: "hi" }) + tool(15e3, "Agent", { description: "Check the parser" }));
  const files = {
    aa: ask(60e3, "Ada") + tool(50e3, "Edit", { file_path: "/work/app/src/x.js" }) + tool(45e3, "Read", { file_path: "src/x.js" }) + tool(40e3, "SendMessage", { to: "Bee", message: "look at x" }) + end(30e3),
    // Bee reads Ada's file by a relative path; reads one edited too long ago; messages someone unknown
    bb: ask(55e3, "Bee") + tool(35e3, "Read", { file_path: "src/x.js" }) + tool(34e3, "Read", { file_path: "src/x.js" }) + tool(20e3, "Read", { file_path: "/work/app/old.js" }) + tool(19e3, "Read", { file_path: "/work/app/z.js" }) + tool(10e3, "SendMessage", { to: "nobody", message: "?" }),
    // Cy edited old.js 16 minutes before Bee read it, and touches x.js only 100 s ago, before Ada's edit
    cc: ask(17 * 60e3, "Cy") + tool(16 * 60e3 + 20e3, "Edit", { file_path: "/work/app/old.js" }) + tool(100e3, "Read", { file_path: "/work/app/y.js" }),
    // Dee messages Ada by her id without the "agent-" of the file name, long after she was born
    // Eve's edit of z.js failed: Bee reading z.js after it is no handoff
    ee: ask(58e3, "Eve") + tool(33e3, "Edit", { file_path: "/work/app/z.js" }, true),
    dd: ask(300e3, "Dee") + tool(120e3, "Edit", { file_path: "/work/app/y.js" }) + tool(5e3, "SendMessage", { to: "aa", message: "thanks" }),
  };
  // read in an order where Bee's read comes in before Ada's edit: the link is still found
  for (const id of ["bb", "cc", "aa", "ee", "dd"]) {
    const fp = path.join(sub, "agent-" + id + ".jsonl"); fs.writeFileSync(fp, files[id]);
    const a = blank("agent-" + id, {}); settle(a, fp); agents.set(a.id, a); readTail(fp, a);
  }
  pollLeads();
  const v = view(false), has = (kind, from, to) => v.links.filter((l) => l.kind === kind && l.from === from && l.to === to);
  assert.ok(v.agents.every((x) => x.lead === "lead:s1"));
  assert.deepStrictEqual(v.leads, [{ id: "lead:s1", project: "app", name: "Lead", state: "working", text: "handing out work: Check the parser", break: null, canMessage: true }]);
  // file: Ada edited src/x.js, Bee read it twice (one link); nobody links to themselves (Ada read her own file)
  assert.deepStrictEqual(has("file", "agent-aa", "agent-bb").map((l) => l.file), ["x.js"]);
  assert.ok(!v.links.some((l) => l.from === l.to));
  // a read of a file edited more than 15 minutes earlier is no handoff; one 100-120 s ago is outside the 90 s window
  assert.strictEqual(has("file", "agent-cc", "agent-bb").length, 0);
  assert.strictEqual(has("file", "agent-dd", "agent-cc").length, 0);
  // a failed edit hands nothing over
  assert.strictEqual(v.links.filter((l) => l.from === "agent-ee").length, 0);
  // messages: by name, by id, from the lead; an unknown name makes no link
  assert.strictEqual(has("message", "agent-aa", "agent-bb").length, 1);
  assert.strictEqual(has("message", "agent-dd", "agent-aa").length, 1);
  assert.strictEqual(has("message", "lead:s1", "agent-bb").length, 1);
  assert.strictEqual(v.links.filter((l) => l.kind === "message").length, 3);
  // assign when an agent is born (in the last 90 s only); report when it finishes
  assert.deepStrictEqual(v.links.filter((l) => l.kind === "assign").map((l) => [l.from, l.to]).sort(), [["lead:s1", "agent-aa"], ["lead:s1", "agent-bb"], ["lead:s1", "agent-ee"]]);
  assert.deepStrictEqual(v.links.filter((l) => l.kind === "report").map((l) => [l.from, l.to]), [["agent-aa", "lead:s1"]]);
  // stable unique ids, newest last, nothing older than 90 s
  assert.strictEqual(new Set(v.links.map((l) => l.id)).size, v.links.length);
  assert.deepStrictEqual(v.links.map((l) => l.id), view(false).links.map((l) => l.id));
  assert.ok(v.links.every((l, i) => now - l.t <= 90e3 && (!i || v.links[i - 1].t <= l.t)));
  // --private: no file names, no lead text that says what it works on
  const p = view(true);
  assert.ok(p.links.length === v.links.length && p.links.every((l) => l.file === ""));
  assert.strictEqual(p.leads[0].text, "running a command"); assert.ok(!JSON.stringify(p).includes("x.js"));
  // a quiet lead: its transcript has not changed for over 2 minutes
  const old = new Date(now - 5 * 60e3); fs.utimesSync(sess + ".jsonl", old, old); pollLeads();
  assert.strictEqual(view(false).leads[0].state, "quiet");
  agents.clear(); leads.clear(); links.length = 0;
}
// Unit rules in links.js alone: only tool calls that worked, and messages only inside one session
{
  const A = new Map(), Ls = new Map(), now = Date.now();
  const reset = () => { A.clear(); Ls.clear(); links.length = 0; touches.clear(); handed.clear(); pending.clear(); };
  const ag = (id, name, lead, born, o = {}) => { const a = { id, name, lead, born, cwd: "/w", project: "w", ...o }; A.set(id, a); if (lead && !Ls.has(lead)) Ls.set(lead, { id: lead }); return a; };
  const use = (a, name, input, t, id) => toolUse(a, { type: "tool_use", id, name, input }, t, { agents: A, leads: Ls });
  const res = (id, err) => toolResult({ type: "tool_result", tool_use_id: id, is_error: !!err });
  const kinds = (k) => linksView(now, false, A, Ls).filter((l) => l.kind === k).map((l) => [l.from, l.to, l.file]);

  // a failed edit is no handoff; a successful one is, and only once its result comes in
  reset();
  const a = ag("agent-a", "Ada", "lead:1", now - 60e3), b = ag("agent-b", "Bee", "lead:1", now - 60e3);
  use(a, "Edit", { file_path: "/w/x.js" }, now - 30e3, "e1"); res("e1", true);
  use(b, "Read", { file_path: "x.js" }, now - 20e3, "r1"); res("r1");
  assert.deepStrictEqual(kinds("file"), []);
  use(a, "Edit", { file_path: "/w/y.js" }, now - 15e3, "e2");
  use(b, "Read", { file_path: "/w/y.js" }, now - 10e3, "r2"); res("r2");
  assert.deepStrictEqual(kinds("file"), []);                 // the edit has no result yet
  res("e2");
  assert.deepStrictEqual(kinds("file"), [["agent-a", "agent-b", "y.js"]]);
  // a failed read (missing file) picks nothing up either
  use(a, "Edit", { file_path: "/w/z.js" }, now - 9e3, "e3"); res("e3");
  use(b, "Read", { file_path: "/w/z.js" }, now - 8e3, "r3"); res("r3", true);
  assert.strictEqual(kinds("file").length, 1);
  // a result for an unknown tool id does nothing
  res("nope"); assert.strictEqual(kinds("file").length, 1);
  // a failed SendMessage makes no link, a working one does
  use(a, "SendMessage", { to: "Bee" }, now - 7e3, "s1"); res("s1", true);
  use(a, "SendMessage", { to: "Bee" }, now - 6e3, "s2"); res("s2");
  assert.deepStrictEqual(kinds("message"), [["agent-a", "agent-b", ""]]);

  // cross-session: another session has a "Bee" too; a message by name never reaches it
  reset();
  const x = ag("agent-x", "Ada", "lead:1", now - 60e3), y = ag("agent-y", "Bee", "lead:2", now - 60e3);
  message("agent-x", "Bee", now - 5e3, { agents: A, leads: Ls });
  message("agent-x", "y", now - 4e3, { agents: A, leads: Ls });          // nor by the other session's id
  message("lead:1", "Bee", now - 3e3, { agents: A, leads: Ls });         // nor from the other lead
  assert.deepStrictEqual(kinds("message"), []);
  assert.strictEqual(resolve("Bee", "agent-x", A, Ls), "");
  assert.strictEqual(resolve("agent-y", "lead:2", A, Ls), "agent-y");
  void x; void y;

  // eager: the recipient is fixed when the message is seen; a later namesake does not take it over
  reset();
  ag("agent-p", "Pat", "lead:1", now - 60e3); ag("agent-q1", "Quinn", "lead:1", now - 50e3, { done: true });
  message("agent-p", "Quinn", now - 20e3, { agents: A, leads: Ls });
  ag("agent-q2", "Quinn", "lead:1", now - 10e3);
  assert.deepStrictEqual(kinds("message"), [["agent-p", "agent-q1", ""]]);
  assert.deepStrictEqual(kinds("message"), [["agent-p", "agent-q1", ""]]);
  // not known yet when seen (its transcript is read later): filled in, but only with someone born by then
  message("agent-p", "Rae", now - 9e3, { agents: A, leads: Ls });
  ag("agent-r", "Rae", "lead:1", now - 30e3);
  message("agent-p", "Sol", now - 8e3, { agents: A, leads: Ls });
  ag("agent-s", "Sol", "lead:1", now - 2e3);                              // born after the message
  assert.deepStrictEqual(kinds("message").map((l) => l[1]).sort(), ["agent-q1", "agent-r"]);
  // two of one name in the session at once: the one still working
  assert.strictEqual(resolve("quinn", "agent-p", A, Ls), "agent-q2");
  // bind: message() without maps resolves against the bound ones
  bind(A, Ls); message("agent-p", "Sol", now - 1e3);
  assert.strictEqual(links[links.length - 1].to, "agent-s");

  // fired and hired: from the agent's own state; fired always comes from the user (the office)
  reset();
  ag("agent-f", "Fay", "lead:1", now - 200e3, { fired: true, firedAt: now - 3e3, done: true, doneAt: now - 3e3 });
  ag("agent-h", "Hal", "", now - 5e3, { hired: true });
  ag("agent-g", "Gus", "", now - 200e3, { fired: true, firedAt: now - 2e3 });
  ag("agent-o", "Old", "lead:1", now - 300e3, { fired: true, firedAt: now - 200e3, done: true, doneAt: now - 2e3 });   // stopped after its fire line faded: still no report
  const v = linksView(now, false, A, Ls);
  assert.deepStrictEqual(v.filter((l) => l.kind === "fired").map((l) => [l.from, l.to]), [["user", "agent-f"], ["user", "agent-g"]]);
  assert.deepStrictEqual(v.filter((l) => l.kind === "hired").map((l) => [l.from, l.to]), [["user", "agent-h"]]);
  assert.ok(!v.some((l) => l.kind === "report" || l.kind === "assign"));   // fired is no report; hired is no assign
  reset(); bind(null, null);
}
console.log("links ok");
