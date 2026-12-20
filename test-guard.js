// The real server (not --demo) end to end, and what goes wrong only with two of them or a stranger: temp HOME, fake claude,
// real hook. node test-guard.js [folder of another checkout to try it on]
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), net = require("net");
const { spawn, spawnSync } = require("child_process");
const SRC = path.resolve(process.argv[2] || __dirname), ONLY = process.argv[3] || "";
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "office-guard-"))), OFFICE = path.join(HOME, ".agent-office"), PROJ = path.join(HOME, "todo-app");
const BIN = path.join(HOME, "fake-claude.js"), CALLS = path.join(HOME, "calls.jsonl"); fs.mkdirSync(PROJ);
fs.writeFileSync(BIN, `#!${process.execPath}
const fs = require("fs"), argv = process.argv.slice(2), i = argv.indexOf("--resume"), H = process.env.HOME;
fs.appendFileSync(H + "/calls.jsonl", JSON.stringify({ argv, prompt: fs.readFileSync(0, "utf8"), cwd: process.cwd(), pid: process.pid }) + "\\n");
console.log(JSON.stringify({ type: "system", session_id: i > 0 ? argv[i + 1] : "sess-" + process.pid })); console.log('{"type":"assistant"}');
const t0 = Date.now(); setInterval(() => { if (fs.existsSync(H + "/stop-" + process.pid) || Date.now() - t0 > 40e3) process.exit(0); }, 20);
`, { mode: 0o755 });
const env = { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_BIN: BIN };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 8000) => { for (const t = Date.now(); ;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error("timed out: " + what); await sleep(40); } };
const calls = () => { try { return fs.readFileSync(CALLS, "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
const json = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(OFFICE, f), "utf8")); } catch { return d; } };
const hook = (o) => String(spawnSync(process.execPath, [path.join(SRC, "hooks", "office-hook.js"), "--agent-office"], { env, input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: {}, session_id: "main-1", ...o }), timeout: 20000 }).stdout);
const freePort = () => new Promise((yes) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => yes(port)); }); });
const kids = []; process.on("exit", () => { for (const k of kids) k.kill("SIGKILL"); for (const c of calls()) try { process.kill(c.pid, "SIGKILL"); } catch { /* gone */ } fs.rmSync(HOME, { recursive: true, force: true }); });

async function office(...flags) {
  const port = await freePort(), p = spawn(process.execPath, [path.join(SRC, "server.js"), "--port", String(port), ...flags], { env, stdio: ["ignore", "pipe", "pipe"] }); kids.push(p);
  const s = { port, p, out: "" }; p.stdout.on("data", (d) => (s.out += d)); p.stderr.on("data", (d) => (s.out += d)); await until(() => /agent-office on/.test(s.out), "start " + s.out);
  const key = fs.readFileSync(path.join(OFFICE, "key"), "utf8").trim(), cookie = `office_key_${port}=${key}`, good = { cookie, "x-office-token": key, origin: "http://localhost:" + port, "content-type": "application/json" };
  s.ask = (url, o = {}) => new Promise((yes, fail) => { const q = http.request({ host: "127.0.0.1", port, path: url, method: o.method || (o.body === undefined ? "GET" : "POST"), headers: o.headers || { cookie } }, (x) => { let t = ""; x.on("data", (d) => { t += d; if (url === "/events" && t.includes("\n\n")) { yes({ status: x.statusCode, text: t }); q.destroy(); } }); x.on("end", () => yes({ status: x.statusCode, text: t, headers: x.headers })); }); q.on("error", (e) => fail(e)); q.end(o.body); });
  s.good = good; s.post = async (what, body, headers = good) => { const r = await s.ask("/api/" + what, { body: JSON.stringify(body), headers }); return { status: r.status, ...JSON.parse(r.text) }; };
  s.view = async () => JSON.parse((await s.ask("/events")).text.split("\n\n")[0].slice(6)); s.agent = async (id) => (await s.view()).agents.find((a) => a.id === id); s.msg = async (id) => (await s.view()).messages.find((m) => m.id === id);
  s.stop = () => new Promise((r) => { p.on("exit", r); p.kill("SIGTERM"); });
  return s;
}
// a subagent's transcript, as Claude Code writes it
function subagent(id, first, sid = "main-1", PROJ = path.join(HOME, "todo-app")) {
  const SESSIONS = path.join(HOME, ".claude", "projects", PROJ.replace(/[^A-Za-z0-9]/g, "-")), dir = path.join(SESSIONS, sid, "subagents"); fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, `agent-${id}.jsonl`), t = () => new Date().toISOString();
  fs.writeFileSync(f, [{ type: "user", cwd: PROJ, timestamp: t(), message: { content: first } }, { type: "assistant", timestamp: t(), message: { content: [{ type: "tool_use", id: "t" + id, name: "Read", input: { file_path: PROJ + "/a.js" } }] } }].map((o) => JSON.stringify(o)).join("\n") + "\n");
  fs.writeFileSync(path.join(SESSIONS, sid + ".jsonl"), JSON.stringify({ type: "user", cwd: PROJ, timestamp: t(), message: { content: "hi" } }) + "\n"); return "agent-" + id;
}
const finish = async (s, id) => { const r = json("hired.json").find((x) => x.id === id); fs.writeFileSync(path.join(HOME, "stop-" + r.pid), ""); await until(async () => (await s.agent(id)).state === "done", "finished"); };
const eachNode = (code, n) => Promise.all(Array.from({ length: n }, (_, i) => new Promise((yes) => { const p = spawn(process.execPath, ["-e", `const SRC = ${JSON.stringify(SRC)}, N = ${i}; ` + code], { env }); let o = ""; p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d)); p.on("exit", () => yes(o)); })));

const tests = {
  async "every button, end to end, with the real hook"() {
    const a = subagent("aa1", "Agent: Scout | Tests the store"), b = subagent("bb2", "Agent: Moss | Writes the README"), s = await office();
    await until(async () => (await s.view()).agents.length === 2, "agents");
    let m = await s.post("message", { to: { kind: "agent", id: a }, text: "for Scout" }); assert.strictEqual(m.state, "waiting");
    for (const other of [{}, { agent_id: "bb2" }, { agent_id: { id: "aa1" } }]) assert.strictEqual(hook(other), "", "nobody else gets it"); assert.match(hook({ agent_id: "aa1" }), /for Scout/); await until(async () => (await s.msg(m.ids[0])).state === "delivered", "delivered");
    m = await s.post("message", { to: { kind: "lead", id: "lead:main-1" }, text: "for the lead" }); for (const o of [{ agent_id: "aa1" }, { agent_id: 7 }, { agent_transcript_path: "/x/agent-bb2.jsonl" }]) assert.strictEqual(hook(o), ""); assert.match(hook({}), /for the lead/);
    // a break really holds, only that one, and ends from the page
    assert.ok((await s.post("break", { id: b, on: true, minutes: 1 })).ok); let over = false; const p = spawn(process.execPath, [path.join(SRC, "hooks", "office-hook.js")], { env, stdio: ["pipe", "ignore", "ignore"] }); kids.push(p); p.on("exit", () => (over = true)); p.stdin.end(JSON.stringify({ hook_event_name: "PreToolUse", agent_id: "bb2", session_id: "main-1" }));
    await until(async () => (await s.agent(b)).break.state === "on", "on"); assert.ok(!over); assert.deepStrictEqual((await s.post("break", { project: "todo-app", on: false })).ids, [b]); await until(() => over, "let go"); assert.strictEqual((await s.agent(b)).break, null);
    const sec = await s.post("section", { op: "add", label: "Garden", icon: "docs", project: "todo-app", words: "moss" }); await until(async () => (await s.agent(b)).dept === sec.id, "own section");
    // hire, message it, restart it
    const h = await s.post("hire", { project: "todo-app", dept: "qa", task: "Test it", name: "Ada" }); await until(() => (json("hired.json")[0] || {}).sessionId, "session"); assert.deepStrictEqual(calls()[0].cwd, PROJ); assert.match(calls()[0].prompt, /^Agent: Ada \| Test it\n\n<employee-profile name="Ada">[^]*\nTask:\nTest it\n/); assert.ok(!/Test it/.test(spawnSync("ps", ["-ww", "-o", "args=", "-p", String(calls()[0].pid)], { encoding: "utf8" }).stdout), "the task is not in ps"); assert.deepStrictEqual(fs.readdirSync(path.join(OFFICE, "runs")), [h.id + ".jsonl"]); const sid = json("hired.json")[0].sessionId;
    await until(async () => await s.agent(h.id), "on screen"); const ada = await s.agent(h.id); assert.deepStrictEqual([ada.name, ada.task, ada.dept], ["Ada", "Test it", "qa"]); m = await s.post("message", { to: { kind: "agent", id: h.id }, text: "for Ada" }); assert.match(hook({ session_id: sid }), /for Ada/); await finish(s, h.id);
    m = await s.post("message", { to: { kind: "agent", id: h.id }, text: "again" }); assert.strictEqual(m.state, "resumed"); await until(() => calls().length === 2, "restart"); assert.deepStrictEqual(calls()[1].argv.slice(1, 3), ["--resume", sid]);
    assert.ok((await s.post("fire", { id: h.id })).ok); await until(async () => (await s.agent(h.id)).fired, "fired"); assert.strictEqual((await s.ask("/api/play", { body: "{}", headers: s.good })).status, 404); assert.strictEqual(calls().length, 2); await s.stop();
  },
  async "strangers: other pages, other accounts, no key"() {
    const s = await office(), { cookie, ...noCookie } = s.good, hits = fs.readdirSync(OFFICE).sort().join();
    for (const h of [noCookie, { ...s.good, "x-office-token": "" }, { ...s.good, origin: "http://localhost:" + (s.port + 1) }, { ...s.good, origin: "null" }, { ...s.good, "content-type": "text/plain" }, { ...s.good, host: "evil.test" }, { cookie, "x-office-token": s.good["x-office-token"], "content-type": "application/json" }]) for (const what of ["message", "break", "hire", "section", "fire"]) assert.strictEqual((await s.ask("/api/" + what, { body: "{}", headers: h })).status, 403);
    for (const u of ["/", "/events", "/index.html", "/.//index.html"]) { const r = await s.ask(u, { headers: {} }); assert.strictEqual(r.status, 401); assert.ok(!r.text.includes(s.good["x-office-token"])); }
    const page = await s.ask("/"); assert.strictEqual(page.headers["x-frame-options"], "DENY", "no other page may frame it"); assert.match(page.headers["content-security-policy"], /script-src 'self';.*frame-ancestors 'none'/);
    assert.ok(!s.out.includes("localhost") && !s.out.includes(s.good["x-office-token"]), s.out); assert.strictEqual(fs.readdirSync(OFFICE).sort().join(), hits); await s.stop();
  },
  async "--private: replies and notes hide names that are tasks"() {
    const a = subagent("pp1", "Fix the Acme login bug"), s = await office("--private"); await until(async () => await s.agent(a), "agent");
    const m = await s.post("message", { to: { kind: "agent", id: a }, text: "hi Acme" }), f = await s.post("fire", { id: a }), again = await s.post("message", { to: { kind: "agent", id: a }, text: "x" }); assert.strictEqual(again.status, 409);
    await until(async () => (await s.msg(m.ids[0])).state === "failed", "failed"); assert.ok(!JSON.stringify([m, f, again, await s.view()]).includes("Acme"), JSON.stringify([f, again, (await s.view()).messages])); await s.stop();
  },
  async "a second start on a busy port starts nothing"() {
    const s = await office(); const h = await s.post("hire", { project: "todo-app", dept: "qa", task: "Job" }); await until(() => json("hired.json", []).some((r) => r.id === h.id && r.sessionId), "session"); const r = json("hired.json").find((x) => x.id === h.id), n = calls().length;
    const m = await s.post("message", { to: { kind: "agent", id: h.id }, text: "left waiting" }); s.p.kill("SIGKILL"); await sleep(100); fs.writeFileSync(path.join(HOME, "stop-" + r.pid), ""); await until(() => { try { process.kill(r.pid, 0); return false; } catch { return true; } }, "run over");
    const busy = net.createServer(); await new Promise((y) => busy.listen(0, "127.0.0.1", y)); const x = spawnSync(process.execPath, [path.join(SRC, "server.js"), "--port", String(busy.address().port)], { env, encoding: "utf8", timeout: 10000 }); busy.close(); await sleep(500);
    assert.strictEqual(calls().length, n, "woke a run and quit"); assert.strictEqual(x.status, 1); assert.match(x.stderr, /is in use/); assert.ok(!/\n\s+at /.test(x.stderr));
    const s2 = await office(); await until(() => calls().length === n + 1, "the next real office wakes it"); await until(async () => (await s2.msg(m.ids[0])).state === "resumed", "resumed"); await s2.post("fire", { id: h.id }); await s2.stop();
  },
  async "a long task in full, to a claude that reads it and to one that quits first"() {
    const s = await office(), text = "\u20ac" .repeat(1990) + "THE END", h = await s.post("hire", { project: "todo-app", dept: "qa", task: text }); assert.ok(h.ok, JSON.stringify(h)); await until(() => calls().some((c) => c.prompt.includes("\nTask:\n" + text + "\n")), "all of it"); await s.post("fire", { id: h.id });
    fs.renameSync(BIN, BIN + ".ok"); fs.writeFileSync(BIN, "#!/bin/sh\nexit 3\n", { mode: 0o755 }); const q = await s.post("hire", { project: "todo-app", dept: "qa", task: text }); await until(async () => (await s.agent(q.id) || {}).state === "done", "seen to end"); fs.unlinkSync(BIN); const none = await s.post("hire", { project: "todo-app", dept: "qa", task: text }); assert.strictEqual(none.status, 500); fs.renameSync(BIN + ".ok", BIN);
    assert.strictEqual(s.p.exitCode, null, s.out); assert.deepStrictEqual(fs.readdirSync(path.join(OFFICE, "runs")).filter((f) => !f.endsWith(".jsonl")), []); await s.stop();
  },
  async "two offices, one finished run: started once"() {
    const s = await office(), h = await s.post("hire", { project: "todo-app", dept: "qa", task: "Job two" }); await until(() => json("hired.json", []).some((r) => r.id === h.id && r.sessionId), "session"); await until(async () => await s.agent(h.id), "shown"); await finish(s, h.id); const n = calls().length;
    const t = await office(); await until(async () => await t.agent(h.id), "shown there too");
    const r = await Promise.all([s, t, s, t].map((o, i) => o.post("message", { to: { kind: "agent", id: h.id }, text: "note " + i }))); assert.ok(r.every((x) => x.ok), JSON.stringify(r)); await sleep(1500); assert.strictEqual(calls().length, n + 1, "started " + (calls().length - n) + " times");
    const sid = json("hired.json").find((x) => x.id === h.id).sessionId, got = calls()[n].prompt + hook({ session_id: sid }); for (let i = 0; i < 4; i++) assert.strictEqual(got.split("note " + i).length, 2, "note " + i + " once"); await s.post("fire", { id: h.id }); await Promise.all([s.stop(), t.stop()]);
  },
  async "several processes at once lose no change"() {
    const C = "const C = require(SRC + '/control.js'), path = require('path'), T = require(SRC + '/transcripts.js'); for (let i = 0; i < 40; i++) T.agents.set('agent-z' + N + 'x' + i, T.blank('agent-z' + N + 'x' + i, {})); C.configure({ transcripts: T });", go = Date.now() + 700;
    const o = await eachNode(`${C} while (Date.now() < ${go}); for (let i = 0; i < 40; i++) C.fire({ id: 'agent-z' + N + 'x' + i });`, 4); assert.strictEqual(o.join(""), ""); const fired = json("fired.json"); for (let n = 0; n < 4; n++) for (let i = 0; i < 40; i++) assert.ok(fired[`agent-z${n}x${i}`], `firing ${n}/${i} was lost`);
    const g = Date.now() + 700; await eachNode(`${C} const O = require(SRC + '/office.js'); O.configure(); while (Date.now() < ${g}); for (let i = 0; i < 40; i++) { const id = 'agent-y' + N + 'x' + i; T.agents.set(id, T.blank(id, {})); O.break({ id, on: true }); }`, 4); const b = json("breaks.json"); for (let n = 0; n < 4; n++) for (let i = 0; i < 40; i++) assert.ok(b[`y${n}x${i}`], `break ${n}/${i} was lost`);
    assert.deepStrictEqual(fs.readdirSync(OFFICE).filter((f) => /lock|tmp/.test(f)), []);
    fs.writeFileSync(path.join(OFFICE, "breaks.json.lock"), ""); const old = new Date(Date.now() - 60e3); fs.utimesSync(path.join(OFFICE, "breaks.json.lock"), old, old); const t = Date.now(); await eachNode(`${C} C.locked(C.dir() + '/breaks.json', () => {});`, 1); assert.ok(Date.now() - t < 1500, "a dead lock does not hold");
    fs.writeFileSync(path.join(OFFICE, "breaks.json"), "{}");
  },
  async "two first starts agree on one key"() {
    for (let i = 0; i < 3; i++) { fs.rmSync(path.join(OFFICE, "key")); const two = await Promise.all([office(), office()]); for (const s of two) assert.strictEqual((await s.ask("/")).status, 200); await Promise.all(two.map((s) => s.stop())); }
    assert.strictEqual(fs.statSync(path.join(OFFICE, "key")).mode & 0o777, 0o600);
  },
  async "two folders with the same name are two projects"() {
    const at = (p) => { const d = path.join(HOME, p, "web"); fs.mkdirSync(d, { recursive: true }); return d; }, dirs = [at("bank"), at("shop")], ids = dirs.map((d, i) => subagent("web" + i, "Agent: Twin | Tests the page", "main-w" + i, d)), s = await office(); await until(async () => await s.agent(ids[1]), "agents");
    const twins = await Promise.all(ids.map((id) => s.agent(id))); assert.notStrictEqual(twins[0].project, twins[1].project); assert.match(twins.map((x) => x.project).sort().join(), /^web,web \((bank|shop)\)$/);
    for (const i of [0, 1]) {
      const m = await s.post("message", { to: { kind: "section", project: twins[i].project, dept: twins[i].dept }, text: "hi" }); assert.deepStrictEqual(m.agentIds, [ids[i]]);
      const n = calls().length, h = await s.post("hire", { project: twins[i].project, dept: "qa", task: "Job" }); await until(() => calls().length > n, "started"); assert.strictEqual(calls()[n].cwd, dirs[i]); await until(async () => (await s.agent(h.id) || {}).project === twins[i].project, "on its own floor"); await s.post("fire", { id: h.id });
    }
    await s.stop();
  },
  async "a message a day old is not handed over"() {
    const dir = path.join(OFFICE, "inbox", "main-9"); fs.mkdirSync(dir, { recursive: true }); for (const [id, at] of [["old", Date.now() - 25 * 3600e3], ["new", Date.now()]]) fs.writeFileSync(path.join(dir, id + ".json"), JSON.stringify({ id, text: "the " + id + " one", at }));
    const r = hook({ session_id: "main-9" }); assert.ok(r.includes("the new one") && !r.includes("the old one"), r);
  },
};
// employees (staff.js), once they are joined to the server: one person, one job, whichever office asks
if (/staff\.js/.test(fs.readFileSync(path.join(SRC, "server.js"), "utf8"))) tests["two offices, one employee"] = async () => {
  const a = subagent("ee1", "Agent: Scout | Tests"), s = await office(), t = await office(), busy = /already working/; for (const o of [s, t]) await until(async () => await o.agent(a), "project");
  assert.strictEqual((await s.ask("/api/staff", { body: "{}", headers: { ...s.good, origin: "http://evil.test" } })).status, 403); const { id } = await s.post("staff", { op: "add", name: "Maya Lee", dept: "qa", about: "secretive profile" });
  const ask = (o, task) => o.post("hire", { staff: id, project: "todo-app", task }), one = (r, what) => { const won = r.filter((x) => x.ok); assert.strictEqual(won.length, 1, what + JSON.stringify(r)); for (const x of r) if (!x.ok) assert.match(x.error, busy); return won[0]; };
  const four = await Promise.all([s, t, s, t].map((o, i) => ask(o, "job " + i))), first = one(four, "hire "), own = four.indexOf(first) % 2 ? t : s; await until(() => calls().some((c) => c.prompt.includes("secretive profile") && !c.argv.join().includes("secretive")), "the profile in the prompt only");
  await until(() => json("hired.json").find((x) => x.id === first.id).sessionId, "session"); await until(async () => await own.agent(first.id), "shown"); await finish(own, first.id);
  for (let i = 0; i < 4; i++) {   // asked back in one office and given a new job in the other, at the same moment
    const r = await Promise.all([own.post("message", { to: { kind: "agent", id: first.id }, text: "again " + i }), ask(own === s ? t : s, "other " + i)]); await sleep(300);
    const going = () => json("hired.json").filter((x) => json("staff.json").find((e) => e.id === id).runs.some((y) => y.id === x.id) && !x.done), live = going(); assert.strictEqual(live.length, 1, JSON.stringify(r)); for (let calm = 0; calm < 15; calm++) { for (const x of going()) { calm = 0; fs.writeFileSync(path.join(HOME, "stop-" + x.pid), ""); } assert.ok(going().length < 2); await sleep(50); }   // also what was left waiting
  }
  await Promise.all([s.stop(), t.stop()]);
};
(async () => {
  let bad = 0; for (const [name, run] of Object.entries(tests)) if (name.includes(ONLY)) try { await run(); } catch (e) { bad++; console.error(`[${name}]`, process.argv[2] ? e.message.slice(0, 200) : e); }
  if (!bad) console.log("guard ok"); process.exit(bad ? 1 : 0);
})();
