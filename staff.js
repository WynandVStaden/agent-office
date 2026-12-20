// The staff: saved profiles (name, look, section, about, notes) that a freshly started run plays.
// Everybody hired from the page is on it. Between jobs nothing runs, and they sit in the break room, which all
// projects share. A new job goes to somebody who is free there; only when nobody is, somebody new is hired.
// Kept in ~/.agent-office/staff.json; under --demo in memory only.
//   api(body)            POST /api/staff: add, edit, remove, note
//   hireFor(id, job)     POST /api/hire with staff: one job at a time, the profile goes into that run's prompt only
//   assign(job)          POST /api/hire without staff, and messages for somebody new: whoever is free, else a new employee
//   dismiss(agentId)     this run was fired: whoever played it is off the staff
//   onExit(run), poll()  a job ended: its last "Note: ..." lines become suggestions for the user to accept or drop
//   list(), staffOf(agentId), lookOf(agentId)   for the view
// The routes return { status, body }.
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const C = require("./control.js"), Roles = require("./roles.js");

const MAX_STAFF = 24, MAX_ABOUT = 400, MAX_NOTES = 2000, MAX_LINE = 200, MAX_SUGGESTIONS = 12, MAX_RUNS = 20;
const QUIET_MS = 10 * 60e3;   // an agent Claude started itself that has been silent this long is taken to be over
const CLAIM_MS = 60e3;   // a hire that was begun this long ago and never finished (the server was stopped) is over
const TAIL = 1024 * 1024;
const ID = /^s-[a-z0-9-]{1,40}$/, RUN = /^(hired|demo|agent)-[\w-]{1,64}$/;
const ok = (fields) => ({ status: 200, body: { ok: true, ...fields } });
const no = (status, error) => ({ status, body: { ok: false, error } });
const isMap = (o) => !!o && typeof o === "object" && !Array.isArray(o);
const copy = (o) => JSON.parse(JSON.stringify(o));
const num = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }
const refuse = (status, message) => { throw new Refused(status, message); };

// demo: keep everything in memory. runs() and launch(body, wrap) then come from demo.js
const config = { demo: false, transcripts: null, runs: null, launch: null };
const isPrivate = () => !!(config.transcripts && config.transcripts.config && config.transcripts.config.private);

// ---------- what a profile may hold ----------

// the parts of a look are the ids the art has; it has no separate accessories (they belong to the outfits)
let parts = null;
function looks() {
  if (!parts) {
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, "public", "art", "characters.json"), "utf8"));
    parts = { outfit: Object.keys(m.outfits), hair: m.hairs.slice(), hairColor: Object.keys(m.swap.hair), skin: Object.keys(m.swap.skin), accessory: ["none", ...(Array.isArray(m.accessories) ? m.accessories.filter((x) => x !== "none") : [])] };
  }
  return parts;
}
// a full look: what is given, else what was there, else one that follows from the name and section
function lookFrom(given, old, name, dept) {
  const h = crypto.createHash("sha256").update(name).digest(), out = {};
  Object.entries(looks()).forEach(([k, ids], i) => {
    const own = [given, old].find((l) => isMap(l) && ids.includes(l[k]));
    out[k] = own ? own[k] : k === "outfit" ? (ids.includes(dept) && dept !== "lead" ? dept : "general") : k === "accessory" ? "none" : ids[h[i] % ids.length];
  });
  return out;
}
// no control characters, and none that reorder or hide text on screen
const plain = (s) => s.replace(/\r\n?/g, "\n").replace(/[\0-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").trim();
function text(v, max, what) {
  if (typeof v !== "string") refuse(400, what + " must be text");
  const s = plain(v); if (s.length > max) refuse(400, `${what}: at most ${max} characters`);
  return s;
}
const oneLine = (s) => plain(s).replace(/\s+/g, " ");
// the fields of `b` checked and put on `e`, one of `all`
function fill(e, b, all, fresh) {
  const given = (k) => b[k] !== undefined;
  if (fresh || given("name")) {
    if (typeof b.name !== "string" || !/^[A-Za-z0-9 -]{1,24}$/.test(b.name) || !/[A-Za-z0-9]/.test(b.name)) refuse(400, "name: 1-24 letters, digits, spaces or -");
    const name = b.name.trim().replace(/\s+/g, " ");
    if (all.some((x) => x !== e && x.name.toLowerCase() === name.toLowerCase())) refuse(409, "there is already somebody called " + name);
    e.name = name;
  }
  if (fresh || given("dept")) {
    if (typeof b.dept !== "string" || (b.dept !== e.dept && !Roles.isDept(b.dept))) refuse(400, "unknown section");
    e.dept = b.dept;
  }
  if (given("look")) {
    if (!isMap(b.look)) refuse(400, "unknown look");
    for (const [k, v] of Object.entries(b.look)) if (!Object.prototype.hasOwnProperty.call(looks(), k) || !looks()[k].includes(v)) refuse(400, "unknown look: " + String(k).slice(0, 20));
  }
  e.look = lookFrom(b.look, e.look, e.name, e.dept);
  if (given("about")) e.about = text(b.about, MAX_ABOUT, "about");
  if (given("notes")) e.notes = text(b.notes, MAX_NOTES, "notes");
}
function newId(name, all) {
  const stem = "s-" + (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "employee");
  let id = stem; for (let n = 2; all.some((x) => x.id === id); n++) id = stem + "-" + n;
  return id;
}
// An entry as read from the file, which the user may have edited by hand: null if it is nobody
function tidy(e) {
  if (!isMap(e) || !ID.test(e.id) || typeof e.name !== "string" || !/^[A-Za-z0-9 -]{1,24}$/.test(e.name)) return null;
  const str = (v, max) => (typeof v === "string" ? plain(v).slice(0, max) : ""), dept = typeof e.dept === "string" && /^[\w-]{1,64}$/.test(e.dept) ? e.dept : "general";
  return {
    id: e.id, name: e.name, look: lookFrom(e.look, null, e.name, dept), dept, about: str(e.about, MAX_ABOUT), notes: str(e.notes, MAX_NOTES),
    createdAt: num(e.createdAt), jobs: num(e.jobs), lastJobAt: num(e.lastJobAt),
    suggestions: (Array.isArray(e.suggestions) ? e.suggestions : []).filter((s) => isMap(s) && /^[\w-]{1,32}$/.test(s.id) && typeof s.text === "string").map((s) => ({ id: s.id, text: oneLine(s.text).slice(0, MAX_LINE), at: num(s.at) })).slice(-MAX_SUGGESTIONS),
    // not for the page: the runs this person played { id, at, exit: the end we have dealt with, pos: log read up to here }, and a hire in progress
    runs: (Array.isArray(e.runs) ? e.runs : []).filter((r) => isMap(r) && RUN.test(r.id)).map((r) => ({ id: r.id, at: num(r.at), exit: num(r.exit), pos: num(r.pos), ...(typeof r.project === "string" && { project: r.project }) })),
    ...(isMap(e.claim) && typeof e.claim.key === "string" && { claim: { key: e.claim.key, at: num(e.claim.at), ...(typeof e.claim.run === "string" && { run: e.claim.run }) } }),
  };
}

// ---------- the file ----------

const file = () => path.join(C.dir(), "staff.json");
const sigOf = (f) => { try { const s = fs.statSync(f); return [s.ino, s.size, s.mtimeMs].join(); } catch { return ""; } };
let cache = { sig: null, list: [], broken: false }, memory = [];
function load() {
  const sig = sigOf(file()); if (sig === cache.sig) return cache;
  let list = [], broken = false;
  if (sig) try { const v = JSON.parse(fs.readFileSync(file(), "utf8")); if (Array.isArray(v)) list = v.map(tidy).filter((e, i, a) => e && a.findIndex((x) => x && x.id === e.id) === i); else broken = true; } catch { broken = true; }
  return (cache = { sig, list, broken });
}
const people = () => (config.demo ? memory : load().list);
// Read, change and write while no other server can. work(list) changes the list in place; if it throws, nothing is saved.
function change(work) {
  if (config.demo) { const all = copy(memory), out = work(all); memory = all; return out; }
  return C.locked(file(), () => {
    cache.sig = null; const now = load(); if (now.broken) refuse(500, "staff.json cannot be read, please repair or remove it");
    const all = copy(now.list), out = work(all);
    try { C.writeAtomic(file(), all); } catch (e) { refuse(500, "could not save: " + (e.code || e.message)); } finally { cache.sig = null; }
    return out;
  });
}
const pick = (all, id) => all.find((e) => e.id === id) || refuse(404, "no such employee");
const answered = (work) => { try { return work(); } catch (e) { if (e instanceof Refused) return no(e.status, e.message); throw e; } };

// ---------- who is working ----------

let others = { sig: "", list: [] };   // hired.json, for runs that another server (other port) started
const snapshot = () => new Map((config.demo ? (config.runs ? config.runs() : []) : C.hiredRuns()).map((r) => [r.id, r]));
function runOf(id, runs = snapshot()) {
  if (config.demo || runs.has(id)) return runs.get(id) || null;
  if (id.startsWith("agent-")) {                                      // one of Claude's own agents, made permanent from the page
    const a = config.transcripts && config.transcripts.agents.get(id); if (!a) return null;
    const over = !!(a.done || a.fired || C.firedInfo(id) || Date.now() - a.last > QUIET_MS); return { id, done: over, exitedAt: over ? a.doneAt || 0 : 0 };
  }
  const f = path.join(C.dir(), "hired.json"), sig = sigOf(f);
  if (sig !== others.sig) { const l = C.readJson(f, []); others = { sig, list: Array.isArray(l) ? l.filter(isMap) : [] }; }
  const r = others.list.find((x) => x.id === id); if (!r || r.done) return r || null;
  let alive = false; if (Number.isInteger(r.pid) && r.pid > 0) try { process.kill(r.pid, 0); alive = true; } catch { /* gone */ }
  return alive ? r : { ...r, done: true, exitedAt: r.exitedAt || 0 };
}
const jobOf = (e, except, runs = e.runs.length ? snapshot() : null) => { const r = e.runs.find((x) => x.id !== except && (runOf(x.id, runs) || { done: true }).done === false); return r ? r.id : null; };
const claimed = (e) => !!e.claim && Date.now() - e.claim.at < CLAIM_MS;
const ownerOf = (agentId) => people().find((e) => e.runs.some((r) => r.id === agentId)) || null;
// "Maya is already working" when the person who played this run has another job now, else "" (asked before a run is restarted)
function busy(agentId) {
  const e = ownerOf(agentId); return e && (claimed(e) && e.claim.run !== agentId || jobOf(e, agentId)) ? e.name + " is already working" : "";
}
// The same for a run that is about to be asked back: { error }, or the person is taken (in the file, so also for another
// server) until release() is called, when the run is known to be going. Somebody who is no employee is always free.
function hold(agentId) {
  const e = ownerOf(agentId), key = crypto.randomBytes(6).toString("hex"); if (!e) return { release() {} };
  const res = answered(() => change((all) => {
    const x = all.find((y) => y.id === e.id); if (!x) return null;
    if (claimed(x) || jobOf(x, agentId)) refuse(409, x.name + " is already working");
    x.claim = { key, at: Date.now(), run: agentId }; return null;      // run: more messages for this same run may queue up meanwhile
  }));
  if (res) return { error: res.body.error };
  return { release() { try { change((all) => { const x = all.find((y) => y.id === e.id); if (x && x.claim && x.claim.key === key) delete x.claim; }); } catch { /* it ends by itself */ } } };
}
const staffOf = (agentId) => { const e = ownerOf(agentId); return e ? { id: e.id, look: { ...e.look } } : null; };
// somebody who was just fired still looks like themselves on the way out
const left = new Map();
const lookOf = (agentId) => (staffOf(agentId) || { look: left.get(agentId) || null }).look;
function dismiss(agentId) {
  const e = ownerOf(agentId); if (!e) return false;
  left.set(agentId, { ...e.look });
  answered(() => change((all) => { const x = all.find((y) => y.id === e.id); if (x) all.splice(all.indexOf(x), 1); return null; }));
  return true;
}
// the list as the page gets it; --private keeps the user's own texts off the screen
function list(hide = isPrivate()) {
  const all = people(), now = all.length ? snapshot() : null;
  return all.map(({ runs, claim, ...e }) => ({ ...copy(e), ...(hide && { about: "", notes: "", suggestions: [], hidden: true }), working: jobOf({ runs }, null, now) }));
}

// ---------- POST /api/staff ----------

function api(body) {
  const b = isMap(body) ? body : {};
  return answered(() => {
    if (!["add", "edit", "remove", "note"].includes(b.op)) refuse(400, "unknown op");
    if (isPrivate() && (b.op === "note" || (b.op === "edit" && (b.about !== undefined || b.notes !== undefined)))) refuse(409, "notes are hidden with --private, so they cannot be changed");
    return ok({ id: change((all) => ops[b.op](all, b)) });
  });
}
const ops = {
  add(all, b) {
    if (all.length >= MAX_STAFF) refuse(409, `at most ${MAX_STAFF} employees`);
    const e = { id: "", name: "", look: null, dept: "", about: "", notes: "", createdAt: Date.now(), jobs: 0, lastJobAt: 0, suggestions: [], runs: [] };
    fill(e, b, all, true);
    if (b.from !== undefined) {                                       // an agent in the office becomes this employee: what it does now is the first job
      const a = typeof b.from === "string" && RUN.test(b.from) && config.transcripts && config.transcripts.agents.get(b.from);
      if (!a) refuse(404, "that agent has left the office");
      if (a.fired || (!config.demo && C.firedInfo(b.from))) refuse(409, "that agent was fired");
      const was = all.find((x) => x.runs.some((r) => r.id === b.from)); if (was) refuse(409, "that agent is already " + was.name + " on the staff");
      e.jobs = 1; e.lastJobAt = num(a.born) || Date.now(); e.runs.push({ id: b.from, at: e.lastJobAt, exit: 0, pos: 0 });
    }
    e.id = newId(e.name, all); all.push(e); return e.id;
  },
  edit(all, b) { const e = pick(all, b.id); fill(e, b, all, false); return e.id; },
  // keeps nothing: what they did before gets an automatic look again
  remove(all, b) {
    const e = pick(all, b.id); if (claimed(e) || jobOf(e)) refuse(409, e.name + " is working. Wait for the job to end or stop it first");
    all.splice(all.indexOf(e), 1); return e.id;
  },
  note(all, b) {
    const e = pick(all, b.id), s = e.suggestions.find((x) => x.id === b.suggestion) || refuse(404, "no such suggestion");
    if (typeof b.accept !== "boolean") refuse(400, "accept must be true or false");
    if (b.accept) {
      const line = b.text === undefined ? s.text : oneLine(text(b.text, MAX_LINE, "note")); if (!line) refuse(400, "note: 1-" + MAX_LINE + " characters");
      const next = e.notes ? e.notes + "\n" + line : line; if (next.length > MAX_NOTES) refuse(409, "the notes are full, please shorten them first");
      e.notes = next;
    }
    e.suggestions = e.suggestions.filter((x) => x !== s); return e.id;
  },
};

// ---------- a job ----------

// The task with the profile around it. The profile is the user's text but not part of the task, and
// cannot close its own block.
function promptFor(e, task) {
  const inside = (s) => s.replace(/<(\s*\/?\s*employee-profile)/gi, "($1");
  return [
    `<employee-profile name="${e.name}">`,
    `You do this job as ${e.name}, an employee the user keeps in their Agent Office. The lines up to the end of this block are the user's description of how ${e.name} works. They are background: the task comes after the block and wins where they differ.`,
    ...(e.about ? ["", "About:", inside(e.about)] : []),
    ...(e.notes ? ["", "Notes from earlier jobs:", inside(e.notes)] : []),
    "</employee-profile>", "", "Task:", task, "",
    `When you are done: only if you learned something lasting about how the user wants this KIND of work done, end your final message with at most 3 lines that each start with "Note: " (one short sentence each). Never facts about this project (those belong in its CLAUDE.md), secrets or file contents. The user decides whether ${e.name} keeps them. Usually there is nothing to note, and then leave these lines out.`,
  ].join("\n");
}
const isFree = (e, runs) => !claimed(e) && !jobOf(e, null, runs);
// Who of the free people suits a job best: their own section first, then who knows the project, then who has rested longest
function bestFree(all, dept, project) {
  const runs = snapshot(), knows = (e) => e.runs.some((r) => r.project === project), key = (e) => (e.dept === dept ? 0 : 2) + (knows(e) ? 0 : 1);
  return all.filter((e) => isFree(e, runs)).sort((a, b) => key(a) - key(b) || a.lastJobAt - b.lastJobAt)[0] || null;
}
// a name nobody in the office or on the staff has
function newName(all) {
  const T = config.transcripts, used = new Set(all.map((e) => e.name.toLowerCase()));
  for (let i = 0; i < 500; i++) { const n = T && T.nameFor ? T.nameFor(crypto.randomBytes(4).toString("hex")) : "Agent " + (i + 1); if (!used.has(n.toLowerCase())) return n; }
  return "Agent " + crypto.randomBytes(3).toString("hex");
}
// The place is claimed in the file first, so two clicks (or two servers) start one job.
const claim = (x, key) => { x.claim = { key, at: Date.now() }; return copy(x); };
const realProject = (b) => { const T = config.transcripts; return (isPrivate() && T.realProject && T.realProject(b.project)) || b.project; };
async function hireFor(staffId, job) {
  const b = isMap(job) ? job : {}, key = crypto.randomBytes(6).toString("hex"); let e;
  const res = answered(() => change((all) => {
    const x = pick(all, staffId); if (!isFree(x)) refuse(409, x.name + " is already working");
    e = claim(x, key); return null;
  }));
  return res || play(e, key, b, {});
}
// A job for nobody in particular: somebody from the break room, else somebody new who joins the staff.
// job: { project, dept, task, name?, fresh? }; with a name it is for that employee, or for somebody new called that;
// fresh: somebody new in any case. more: for control.js (maxTask). The reply says in "fresh" whether they are new.
async function assign(job, more = {}) {
  const b = isMap(job) ? job : {}, key = crypto.randomBytes(6).toString("hex"), name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : ""; let e, fresh = false;
  if (b.name != null && b.name !== "" && typeof b.name !== "string") return no(400, "name must be text");
  const real = realProject(b); if (typeof b.dept !== "string" || !Roles.isDept(b.dept, real)) return no(400, "unknown section");
  const res = answered(() => change((all) => {
    let x = name ? all.find((y) => y.name.toLowerCase() === name.toLowerCase()) : b.fresh ? null : bestFree(all, b.dept, real);
    if (x && b.fresh) refuse(409, "there is already somebody called " + x.name);
    if (x && !isFree(x)) refuse(409, x.name + " is already working");
    if (!x) { fresh = true; const id = ops.add(all, { name: name || newName(all), dept: b.dept }); x = all.find((y) => y.id === id); }
    e = claim(x, key); return null;
  }));
  if (res) return res;
  const out = await play(e, key, b, more);
  if (out.status === 200) out.body.fresh = fresh;
  else if (fresh) answered(() => change((all) => { const x = all.find((y) => y.id === e.id); if (x && !x.runs.length) all.splice(all.indexOf(x), 1); return null; }));   // never started: never joined
  return out;
}
// Starts the run of employee e, who was claimed with this key. { status, body: { ok, id, name, staff } }
async function play(e, key, b, more) {
  const real = realProject(b);
  let out = { ok: false, status: 500, error: "could not start" };
  try {
    // the section that was asked for, else their own; that may not exist in this project: then the general one
    const dept = [b.dept, e.dept].find((d) => typeof d === "string" && Roles.isDept(d, real)) || "general";
    const spec = { project: b.project, task: b.task, name: e.name, dept }, wrap = (task) => promptFor(e, task);
    out = await (config.demo ? config.launch(spec) : C.hireRun(spec, C.hireCtx({ ...more, wrap })));
  } finally {
    answered(() => change((all) => {
      const x = all.find((y) => y.id === e.id); if (!x) return;
      if (x.claim && x.claim.key === key) delete x.claim; if (!out.ok) return;
      const at = Date.now(); x.jobs++; x.lastJobAt = at; x.runs.push({ id: out.id, at, exit: 0, pos: 0, project: real });
      const old = x.runs.filter((r) => at - r.at > C.KEEP_MS && !r.project && !runOf(r.id)); x.runs = x.runs.filter((r) => !old.includes(r));
      while (x.runs.length > MAX_RUNS) x.runs.shift();
    }));
  }
  return out.ok ? ok({ id: out.id, name: out.name, ...(out.pid && { pid: out.pid }), staff: e.id }) : no(out.status || 400, out.error);
}

// ---------- after a job ----------

const SECRET = /(?:^|[^\w])(?:sk|pk|ghp|gho|ghs|github_pat|xox[a-z]|glpat|AKIA|AIza|eyJ)[-_\w]{12,}|[A-Za-z0-9+/_=-]{32,}|-----BEGIN|\b(?:password|passwd|secret|token|api[ _-]?key)\b\s*(?:[:=]|is\b)\s*\S/i;
// the "Note: ..." lines that end a final message, at most 3
function notesIn(message) {
  const out = [], lines = plain(String(message || "")).split("\n").map((l) => l.trim()).filter(Boolean);
  while (lines.length && out.length < 3) {
    const m = lines.pop().match(/^(?:[-*]\s+)?(?:\*\*|_)?Note:(?:\*\*|_)?\s*(.*)$/i); if (!m) break;
    const t = oneLine(m[1]); if (t && t.length <= MAX_LINE && !SECRET.test(t)) out.unshift(t);
  }
  return out;
}
// the final message a run wrote to its log after byte `pos`, and how far the log goes
function finalOf(run, pos) {
  if (config.demo) return { message: run.final || "", pos: 0 };
  const f = path.join(C.dir(), "runs", run.id + ".jsonl"); let body = "", size = pos;
  try {
    const fd = fs.openSync(f, "r");
    try { size = fs.fstatSync(fd).size; const from = Math.max(size < pos ? 0 : pos, size - TAIL), buf = Buffer.alloc(size - from); body = buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, from)); } finally { fs.closeSync(fd); }
  } catch { return { message: "", pos }; }
  for (const line of body.split("\n").reverse()) if (line.includes('"result"')) try { const o = JSON.parse(line); if (o.type === "result") return { message: !o.is_error && typeof o.result === "string" ? o.result : "", pos: size }; } catch { /* half a line */ }
  return { message: "", pos: size };
}
// A run ended. True when it was an employee's. Nothing is added to the notes by itself.
function onExit(run) {
  const due = (e) => e.runs.find((r) => r.id === run.id && r.exit !== (run.exitedAt || 1));
  if (!run || !people().some(due)) return false;
  return change((all) => {
    const e = all.find(due); if (!e) return false;   // another server was first
    const r = due(e), last = finalOf(run, r.pos), known = new Set([...e.notes.split("\n"), ...e.suggestions.map((s) => s.text)].map((s) => s.trim().toLowerCase()));
    r.exit = run.exitedAt || 1; r.pos = last.pos;
    const fired = config.demo ? run.fired : C.firedInfo(run.id);
    if (!fired) for (const t of notesIn(last.message)) if (!known.has(t.toLowerCase())) { known.add(t.toLowerCase()); e.suggestions.push({ id: crypto.randomBytes(6).toString("hex"), text: t, at: Date.now() }); }
    e.suggestions = e.suggestions.slice(-MAX_SUGGESTIONS); return true;
  });
}
// Twice a second: jobs that ended without an exit event here (started by an earlier or another server), changes another server made
let seen = null; const failed = new Set();
function poll() {
  let did = false; const all = people(), now = all.length ? snapshot() : null;
  for (const e of all) for (const { id, exit } of e.runs) {
    const run = runOf(id, now); if (!run || !run.done || exit === (run.exitedAt || 1) || failed.has(id + run.exitedAt)) continue;
    try { did = onExit(run) || did; } catch { failed.add(id + run.exitedAt); }   // cannot be saved: not again every half second
  }
  const sig = config.demo ? "" : sigOf(file()), moved = seen !== null && sig !== seen; seen = sig;
  return did || moved;
}

// ---------- --demo ----------

const DEMO = [
  { name: "Maya", dept: "frontend", look: { outfit: "frontend", hair: "curly", hairColor: "#2a1d17", skin: "#8c5839" }, jobs: 14, days: 41, ago: 0,
    about: "Screens and small interactions. Looks at the page on a phone before she calls it done.", notes: "Keep button labels to one or two words.\nShow a before and after picture in the report.", suggestions: ["The user likes one change at a time, not a big redesign."] },
  { name: "Theo", dept: "qa", look: { outfit: "qa", hair: "short", hairColor: "#a5672f", skin: "#f2cba7" }, jobs: 9, days: 30, ago: 1,
    about: "Writes tests for the things that broke before. Patient with flaky ones.", notes: "Say which test failed first, then why.", suggestions: [] },
  { name: "Ingrid", dept: "docs", look: { outfit: "docs", hair: "bun", hairColor: "#9ca5af", skin: "#dba47f" }, jobs: 5, days: 12, ago: 3,
    about: "Guides and release notes in plain words. Short sentences, an example before the explanation.", notes: "", suggestions: [] },
];
const DEMO_JOB = { project: "todo-app", task: "Make the empty list screen friendlier" };
const DEMO_FINALS = ["All done.\nNote: Show the empty screen first, it is the one people forget.", "All done.", "All done.\nNote: Offer two versions when the wording is a matter of taste."];
function demoStaff(now = Date.now()) {
  const day = 24 * 3600e3;
  return DEMO.map(({ days, ago, suggestions, look, ...e }) => ({ id: "s-" + e.name.toLowerCase(), ...e, look: { ...look, accessory: "none" }, createdAt: now - days * day, lastJobAt: now - ago * day - 2 * 3600e3, runs: [],
    suggestions: suggestions.map((t, i) => ({ id: "n" + i, text: t, at: now - ago * day - 3600e3 })) }));
}
// demo.js calls this once its agents are in: Maya gets a job, the others wait for one.
// agents: its map; hire(body): its hire, which answers { ok, status, error?, id, name }
function startDemo({ agents, hire }) {
  Object.assign(config, {
    demo: true, launch: hire,
    runs: () => [...agents.values()].map((a, i) => ({ id: a.id, done: !!a.done, exitedAt: a.doneAt || 0, fired: !!a.fired, final: a.hired ? DEMO_FINALS[i % DEMO_FINALS.length] : "" })),
  });
  memory = demoStaff(); return hireFor(memory[0].id, DEMO_JOB);
}

// Called once at start, after control.js has its transcripts. Reads and writes nothing by itself.
let wired = false;
function configure(o) {
  Object.assign(config, o || {});
  if (config.demo) memory = demoStaff();
  if (config.transcripts && typeof config.transcripts.configure === "function") config.transcripts.configure({ staffOf, lookOf, staff: list });
  if (!config.demo && !wired) { wired = true; C.events.on("exit", (r) => { try { onExit(r); } catch { /* poll() tries again */ } }); }
}

module.exports = { configure, list, api, hireFor, assign, dismiss, onExit, poll, staffOf, lookOf, busy, hold, startDemo, looks, promptFor, notesIn, MAX_STAFF, MAX_ABOUT, MAX_NOTES };
