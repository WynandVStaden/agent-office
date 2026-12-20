// Messages, breaks, custom sections and floors: what the page's command bar, "Break", "Add section",
// "New project" and "Delete floor" ask the server to do. Everything is a small file in ~/.agent-office; the first
// two are read by hooks/office-hook.js inside the running agents:
//   message  inbox/<key>/<id>.json, taken by the hook at the agent's next tool call; delivered/<id>.json
//            says so. A finished hired run is started again with the message instead (control.js resume).
//   break    breaks.json; the hook holds the agent's calls and touches onbreak/<key> while it does.
// <key> is the bare id of a subagent, the session id of a lead or a hired run.
//   section  sections.json, the user's own rooms.
//   project  projects.json, the floors the user opened (a folder inside the home folder); closed.json, the deleted
//            ones, which come back when an agent works in that folder again.
// A message for a project with no lead at work goes to C.hire, so staff.js gives it to somebody free first.
// The routes return { status, body }. poll() runs twice a second and is cheap when nothing waits.
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const C = require("./control.js"), Roles = require("./roles.js"), Links = require("./links.js");

const MAX_TEXT = 4000, MAX_WAITING = 20, MAX_SECTIONS = 24, SHOWN = 60, KEPT = 200, DAY = 24 * 3600e3;
const ON_MS = 6000;      // the hook touches onbreak/<key> every 2 s while it holds a call
const LEFT_MS = 10e3;    // a subagent done for this long will not read its messages any more
const CLAIM_MS = 30e3;   // a hook that claimed a message this long ago and did not finish is gone
const KEY = /^[\w-]{1,128}$/;
const T = () => C.config.transcripts || {};
const at = (...p) => path.join(C.dir(), ...p);
const ok = (fields) => ({ status: 200, body: { ok: true, ...fields } });
const no = (status, error, more) => ({ status, body: { ok: false, error, ...more } });
const attempt = (f, other) => { try { return f(); } catch { return other; } };
const list = (dir) => attempt(() => fs.readdirSync(dir), []);
const gone = (file) => attempt(() => (fs.unlinkSync(file), true), false);
const isMap = (o) => !!o && typeof o === "object" && !Array.isArray(o);
const bare = (id) => String(id).replace(/^agent-/, "");

// A JSON file of ours, parsed again only when it changed (another server may write it too)
const cache = {};
function read(name, good, empty) {
  const st = attempt(() => fs.statSync(at(name))), sig = st ? [st.ino, st.size, st.mtimeMs].join() : "", c = cache[name];
  if (c && c.sig === sig) return c.value;
  const v = st ? C.readJson(at(name), empty) : empty;
  return (cache[name] = { sig, value: good(v) ? v : empty }).value;
}
const write = (name, v) => { C.writeAtomic(at(name), v); delete cache[name]; };
const locked = (name, work) => C.locked(at(name), work);   // around every read, change, write

// ---------- who is meant ----------

// the real project behind the name the page shows (they differ under --private)
const realProject = (p) => (T().config && T().config.private && T().realProject && T().realProject(p)) || p;
const runOf = (id) => C.hiredRuns().find((r) => r.id === id || (r.sessionId && "lead:" + r.sessionId === id)) || null;

// id -> { id, key, name (as the page may show it), real, run, fired, left } or null. A lead that is a hired run's session is that run.
function who(id) { const w = find(id); if (w) { w.real = w.name; w.name = C.shownName(w.name); } return w; }
function find(id) {
  id = String(id || ""); if (!/^[\w.:-]{1,140}$/.test(id)) return null;
  const run = runOf(id), L = T().leads && T().leads.get(id), a = T().agents && T().agents.get(run ? run.id : id);
  if (run) return { id: run.id, key: run.sessionId, name: run.name, run, fired: !!C.firedInfo(run.id), left: run.done };
  if (L) return KEY.test(L.sid) ? { id, key: L.sid, name: "Lead", run: null, fired: false, left: false } : null;
  if (!a || !KEY.test(bare(id))) return null;
  return { id, key: bare(id), name: a.name || "agent", run: null, fired: !!(a.fired || C.firedInfo(id)), left: !!a.done, leftAt: a.doneAt || 0 };
}
// the agents working in a project, or in one section of it, as the page shows them
const people = (project, dept) => T().view().agents.filter((o) => o.project === project && (dept === undefined || o.dept === dept));
const working = (project, dept) => people(project, dept).filter((o) => o.state === "working" && !o.fired).map((o) => who(o.id)).filter((w) => w && !w.fired && !w.left);

// ---------- messages ----------

let msgs = null;   // [{ id, to, toName, text, at, state, deliveredAt?, agentId, group, key, note?, held? }], oldest first
const STATES = ["waiting", "delivered", "resumed", "failed"];
const goodMsg = (m) => isMap(m) && KEY.test(m.id) && STATES.includes(m.state) && typeof m.text === "string" && m.at > 0 && isMap(m.to) && typeof m.agentId === "string" && (m.key === "" || KEY.test(m.key));
const messages = () => msgs || (msgs = read("messages.json", Array.isArray, []).filter(goodMsg));
const waiting = (id) => messages().filter((m) => m.state === "waiting" && !m.held && (id === undefined || m.agentId === id));
function save() {
  locked("messages.json", () => {
    const all = messages(), now = Date.now(), mine = new Map(all.map((m) => [m.id, m])), others = [];
    for (const m of read("messages.json", Array.isArray, []).filter(goodMsg)) {   // another server's, and what it knows about ours
      const own = mine.get(m.id); if (!own) others.push(m); else if (own.state === "waiting" && !own.held && m.state !== "waiting") Object.assign(own, m);
    }
    msgs = [...others, ...all].filter((m) => now - m.at < 2 * DAY).sort((a, b) => a.at - b.at).slice(-KEPT);
    attempt(() => write("messages.json", msgs.map(({ held, ...m }) => m)));
  });
}
const settle = (m, state, note) => {
  m.state = state; if (note) m.note = note; else delete m.note;
  if (state !== "failed") { m.deliveredAt = m.deliveredAt || Date.now(); Links.fromUser(m.id, m.agentId, m.deliveredAt); }
  if (m.key) attempt(() => fs.rmdirSync(at("inbox", m.key)));   // only when empty: the hook then has less to look at
};

const DELEGATE = "\n\n(Sent to the whole project. Do this yourself, or give it to one of your agents.)";
const fileOf = (m) => at("inbox", m.key, m.id + ".json");
// put it in the inbox (a run that has no session yet gets it as soon as it has one)
function put(m, key) { m.key = key; if (key) C.writeAtomic(fileOf(m), { id: m.id, text: m.text + (m.to.kind === "project" ? DELEGATE : ""), at: m.at }); }
// take it back out: true when no hook has it, so it is ours to hand over in another way
function take(m) {
  if (!m.key || gone(fileOf(m))) return true;
  const dir = at("inbox", m.key), left = list(dir).find((n) => n.startsWith(m.id + ".json.claimed-"));
  return !!left && attempt(() => Date.now() - fs.statSync(path.join(dir, left)).ctimeMs > CLAIM_MS, false) && gone(path.join(dir, left));
}
// nobody can read it any more: ours, or lost without the hook's note (which it writes before it lets go of the file)
const over = (m) => take(m) || !list(at("inbox", m.key)).some((n) => n.startsWith(m.id)) && !fs.existsSync(at("delivered", m.id + ".json"));

const says = (text) => "Message from the user, sent from their Agent Office page:\n\n" + text;   // never starts with "-", so it cannot pass for an option
// Start a finished hired run again with everything that waits for it.
async function flush(id) {
  const mine = waiting(id).filter(take); if (!mine.length) return null;
  for (const m of mine) m.held = true;
  const out = await C.resume(id, says(mine.map((m) => m.text).join("\n\n")), C.hireCtx()), fired = out.ok && C.firedInfo(id);   // fired while it was starting: stopped at once
  for (const m of mine) {
    delete m.held;
    if (fired) settle(m, "failed", m.toName + " was fired");
    else if (out.ok) settle(m, "resumed");
    else if (out.busy || out.status === 429) { const w = who(id); attempt(() => put(m, w ? w.key : m.key)); }   // back in the queue
    else settle(m, "failed", out.error);
  }
  if (out.ok && !fired) {
    const a = T().agents && T().agents.get(id), now = Date.now();
    if (a) Object.assign(a, { exited: false, done: false, doneAt: 0, resumedAt: now, last: now, kind: "think", text: "reading your message" });
  }
  save(); return out;
}
function add(w, to, text, group) {
  const now = Date.now(), id = `${now}-${crypto.randomBytes(5).toString("hex")}`;
  const m = { id, to, toName: w.real || w.name, text, at: now, state: "waiting", agentId: w.id, group: group || id, key: "" };
  put(m, w.key); messages().push(m); return m;
}

// The lead that can take a message for a project now: at work, not on a break, with the hook that brings messages. An idle
// session cannot be woken, so it does not count. With several, the one that was busy last.
function leadFor(project) {
  if (!hooked()) return null;
  return T().view().leads.filter((l) => l.project === project && l.state === "working" && l.canMessage && !l.break).sort((a, b) => (T().leads.get(b.id) || {}).mtime - (T().leads.get(a.id) || {}).mtime)
    .map((l) => who(l.id)).find((w) => w && !w.fired && !w.left && w.key && waiting(w.id).length < MAX_WAITING) || null;
}

async function message(body) {
  const to = isMap(body.to) ? body.to : {}, text = typeof body.text === "string" ? body.text.replace(/\r\n?/g, "\n").replace(/[\0-\x08\x0b-\x1f\x7f]/g, "").trim() : "";
  if (!text || text.length > MAX_TEXT) return no(400, `a message has 1-${MAX_TEXT} characters`);
  const sent = (ms) => { save(); return ok({ ids: ms.map((m) => m.id), agentIds: ms.map((m) => m.agentId), state: ms[0].state }); };
  if (to.kind === "agent" || to.kind === "lead") {
    const w = typeof to.id === "string" && (to.kind === "lead") === to.id.startsWith("lead:") ? who(to.id) : null;
    if (!w) return no(404, "no such agent");
    if (w.fired) return no(409, w.name + " was fired");
    if (w.left && !w.run) return no(409, w.name + " has already left", { canHire: true });
    if (w.left && !w.run.canResume) return no(409, w.name + " cannot be asked back");
    if (w.left && C.staffBusy(w.id)) return no(409, C.staffBusy(w.id));
    if (w.left && !C.hasRoom()) return no(429, `at most ${C.MAX_HIRED} hires at once, so ${w.name} cannot come back yet`);
    if (waiting(w.id).length >= MAX_WAITING) return no(429, w.name + " has enough unread messages");
    const m = add(w, { kind: to.kind, id: to.id }, text);
    if (w.left) { await flush(w.id); if (m.state === "failed") return no(C.firedInfo(w.id) ? 409 : 500, m.note); }
    return sent([m]);
  }
  if (to.kind === "project") {                                        // only a project was picked: its lead takes it, or somebody new
    if (typeof to.project !== "string" || !to.project) return no(400, "project required");
    const w = leadFor(to.project); if (w) return sent([add(w, { kind: "project", project: realProject(to.project) }, text)]);
    const a = T().blank("new", {}); Object.assign(a, { name: "", task: text, project: realProject(to.project) }); Roles.classify(a);
    to.dept = Roles.isDept(a.dept, a.project) ? a.dept : "general";
  } else if (to.kind !== "section" && to.kind !== "new") return no(400, "unknown receiver");
  if (typeof to.project !== "string" || !to.project || typeof to.dept !== "string") return no(400, "project and section required");
  const place = { kind: to.kind === "project" ? "new" : to.kind, project: realProject(to.project), dept: to.dept };
  if (to.kind === "section") {
    const there = working(to.project, to.dept); if (!there.length) return no(409, "nobody is working in that section", { canHire: true });
    const free = there.filter((w) => waiting(w.id).length < MAX_WAITING); if (!free.length) return no(429, "they have enough unread messages");
    let group; return sent(free.map((w) => { const m = add(w, place, text, group); group = m.group; return m; }));
  }
  const r = await C.hire({ project: to.project, dept: to.dept, task: text, name: to.name }, { maxTask: MAX_TEXT }), out = r.body;
  if (!out.ok) return no(r.status || 400, out.error);
  const m = add({ id: out.id, key: "", name: out.name }, place, text); settle(m, "delivered");   // the run was started with it
  const done = sent([m]); if (out.fresh !== undefined) done.body.fresh = out.fresh; return done;
}

// A run ended: a restart that never said a word did not take its messages; what is still unread starts it again.
C.events.on("exit", (r) => {
  if (r.resumedAt && r.code !== 0 && !C.firedInfo(r.id) && !C.answered(r.id)) {
    const lost = messages().filter((m) => m.agentId === r.id && m.state === "resumed" && m.deliveredAt >= r.resumedAt);
    for (const m of lost) settle(m, "failed", r.name + " could not be started again"); if (lost.length) save();
  }
  if (r.sessionId && !C.firedInfo(r.id)) flush(r.id).catch(() => {});
});

// What became of the waiting messages; true when something changed
function checkMessages(now) {
  let changed = false;
  const end = (m, state, note) => { settle(m, state, note); changed = true; };
  const left = waiting(), saved = left.length ? read("messages.json", Array.isArray, []) : [];
  for (const m of left) {
    const other = saved.find((x) => goodMsg(x) && x.id === m.id && x.state !== "waiting");   // another server saw to it
    if (other) { Object.assign(m, other); changed = true; continue; }
    const note = C.readJson(at("delivered", m.id + ".json"), null);
    if (note) { m.deliveredAt = +note.at || now; end(m, "delivered"); continue; }
    const w = who(m.agentId);
    if (now - m.at > DAY) { if (over(m)) end(m, "failed", "nobody read it within a day"); }
    else if (!w) continue;   // not seen yet since this server started
    else if (w.fired) { if (over(m)) end(m, "failed", w.name + " was fired"); }
    else if (w.run && w.left) {
      if (!w.run.canResume) { if (over(m)) end(m, "failed", w.name + " left before reading it"); }
      else if (C.hasRoom(w.id)) { flush(w.id).then((out) => out && C.config.push && C.config.push()).catch(() => {}); }
    } else if (w.left) { if (now - w.leftAt > LEFT_MS && over(m)) end(m, "failed", w.name + " left before reading it"); }
    else if (w.key !== m.key && take(m)) { attempt(() => put(m, w.key)); changed = true; }
  }
  if (changed) save();
  return changed;
}

// ---------- breaks ----------

const breaks = () => read("breaks.json", isMap, {});
let holding = new Set();   // keys the hook is holding right now
const keyOf = (id) => { const s = String(id); return s.startsWith("lead:") ? s.slice(5) : s.startsWith("hired-") ? (runOf(s) || {}).sessionId || "" : bare(s); };
// the break of an agent or lead as the page gets it: "asked" until the hook really holds it
function breakOf(id, x) {
  const all = breaks(); if (!Object.keys(all).length || (x && (x.done || x.fired))) return null;
  const key = keyOf(id), b = Object.prototype.hasOwnProperty.call(all, key) ? all[key] : null;
  return isMap(b) && b.until > Date.now() ? { state: holding.has(key) ? "on" : "asked", since: +b.since || 0, until: b.until } : null;
}
function takeBreak(body) {
  const { id, project, dept, on } = body, minutes = body.minutes === undefined ? 10 : body.minutes, now = Date.now();
  if (typeof on !== "boolean") return no(400, "on must be true or false");
  if (typeof minutes !== "number" || !(minutes >= 1 && minutes <= 60)) return no(400, "a break takes 1-60 minutes");
  let them;
  if (typeof id === "string" && id) {
    const w = who(id); if (!w) return no(404, "no such agent");
    if (on && w.fired) return no(409, w.name + " was fired");
    if (on && w.left) return no(409, w.name + " has already left");
    if (on && !w.key) return no(409, w.name + " is still arriving, try again in a moment");
    them = [w];
  } else if (typeof project === "string" && project && (dept === undefined || typeof dept === "string")) {
    // a break can be ended for anyone there, also someone who went quiet before the hook ever held a call
    them = (on ? working(project, dept) : people(project, dept).map((o) => who(o.id))).filter((w) => w && w.key); if (on && !them.length) return no(409, "nobody is working there");
  } else return no(400, "who takes the break?");
  try {
    locked("breaks.json", () => {
      const all = {}; for (const [k, b] of Object.entries(breaks())) if (isMap(b) && b.until > now) all[k] = b;
      if (!on) them = them.filter((w) => all[w.key]);
      for (const w of them) if (on) all[w.key] = { since: all[w.key] ? all[w.key].since : now, until: Math.round(now + minutes * 60e3) }; else delete all[w.key];
      write("breaks.json", all);
    });
  } catch (e) { return no(500, "could not save: " + (e.code || e.message)); }
  return ok({ ids: them.map((w) => w.id) });
}
let breakSig = "";
function checkBreaks(now) {
  const keys = Object.entries(breaks()).filter(([k, b]) => KEY.test(k) && isMap(b) && b.until > now).map(([k]) => k);
  holding = new Set(keys.filter((k) => attempt(() => now - fs.statSync(at("onbreak", k)).mtimeMs < ON_MS, false)));
  const sig = keys.map((k) => k + holding.has(k)).join(); if (sig === breakSig) return false;
  breakSig = sig; return true;
}

// ---------- custom sections ----------

const sections = () => read("sections.json", Array.isArray, []);
const section = (body) => locked("sections.json", () => changeSection(body));
function changeSection(body) {
  const all = sections(), old = body.op === "add" ? undefined : all.find((s) => s && s.id === body.id);
  if (!["add", "edit", "remove"].includes(body.op)) return no(400, "unknown op");
  if (body.op !== "add" && !old) return no(404, "no such section");
  const store = (next, fields) => { try { write("sections.json", next); } catch (e) { return no(500, "could not save: " + (e.code || e.message)); } loadSections(); return ok(fields); };
  if (body.op === "remove") return store(all.filter((s) => s !== old), { id: old.id });
  if (!old && all.length >= MAX_SECTIONS) return no(409, `at most ${MAX_SECTIONS} sections of your own`);
  const { op, id, ...want } = body;
  if (typeof want.project === "string" && want.project) want.project = realProject(want.project);
  if (want.project && !(old && old.project === want.project) && !T().projectCwds().has(want.project)) return no(400, "unknown project");
  loadSections();
  const c = Roles.cleanSection(want, old); if (!c.ok) return no(400, c.error);
  return store(old ? all.map((x) => (x === old ? c.section : x)) : [...all, c.section], { id: c.section.id });
}

// ---------- floors opened from the page ("New project") ----------
// projects.json: [{ cwd, at }]. A new project is a folder: made here, or one that is already there. The floor
// stays with nobody on it, and people can be hired there. Deleting a floor never touches the folder.
// closed.json: { project: when } for deleted floors. What happened there before that is no longer shown, so a floor that was
// only there because agents worked in it goes too. It comes back when somebody works there again.
const CLOSED_DAYS = 30, closed = () => read("closed.json", isMap, {});
const MAX_FLOORS = 40, FOLDER = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u;
const userHome = () => attempt(() => fs.realpathSync.native(os.homedir()), os.homedir());
const isDir = (d) => attempt(() => fs.statSync(d).isDirectory(), false);
const floorList = () => read("projects.json", Array.isArray, []).filter((x) => isMap(x) && typeof x.cwd === "string");
const floors = () => floorList().map((x) => x.cwd).filter(isDir);
// only folders of the user's own: inside the home folder, nothing hidden and not the Library
function ownFolder(dir, home) {
  const rel = path.relative(home, dir), parts = rel.split(path.sep);
  return !path.isAbsolute(rel) && !parts.some((x) => x.startsWith(".")) && parts[0].toLowerCase() !== "library";
}
// where new projects go unless the user says otherwise: beside the last one opened here, else where most projects are
function projectHome() {
  const home = userHome(), last = floorList().filter((x) => isDir(path.dirname(x.cwd))).pop(); if (last) return path.dirname(last.cwd);
  const n = new Map();
  for (const cwd of T().projectCwds().values()) { const up = path.dirname(attempt(() => fs.realpathSync.native(cwd), cwd)); if (up !== home && ownFolder(up, home) && isDir(up)) n.set(up, (n.get(up) || 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).map(([d]) => d)[0] || path.join(home, "Projects");
}
const tilde = (d) => { const home = userHome(); return d === home ? "~" : d.startsWith(home + path.sep) ? "~" + d.slice(home.length) : d; };
const project = (body) => locked("projects.json", () => changeProject(body));
function changeProject(body) {
  const all = floorList(), store = (next) => write("projects.json", next);
  if (body.op === "remove") {
    const shown = String(body.project || ""), name = realProject(shown), keep = all.filter((x) => T().projectOf(x.cwd) !== name), now = Date.now();
    const v = T().view(), there = v.agents.filter((a) => a.project === shown); if (!v.projects.some((p) => p.project === shown) && keep.length === all.length) return no(404, "no such floor");
    const busy = there.find((a) => !a.fired && (a.state === "working" || a.hired && a.state !== "done")) || C.hiredRuns().find((r) => !r.done && r.project === name);   // also who is still on the way in
    if (busy) return no(409, busy.name + " is still working there. Wait until they are done, or fire them first");
    try {
      if (keep.length !== all.length) store(keep);
      locked("closed.json", () => write("closed.json", { ...Object.fromEntries(Object.entries(closed()).filter(([, t]) => now - t < CLOSED_DAYS * DAY)), [name]: now }));
    } catch (e) { return no(500, "could not save: " + (e.code || e.message)); }
    return ok({ project: body.project });
  }
  if (body.op !== "add") return no(400, "unknown op");
  const name = typeof body.name === "string" ? body.name.trim() : "", where = typeof body.where === "string" ? body.where.trim() : "";
  if (!FOLDER.test(name) || /[. ]$/.test(name)) return no(400, "Use letters, digits, spaces, dots and dashes in the name (60 at most).");
  const home = userHome(), usual = projectHome(); let up = where ? where.replace(/^~(?=$|[\\/])/, home) : usual;
  if (!path.isAbsolute(up)) return no(400, "Write the folder from the start, like ~/Projects.");
  up = path.resolve(up);
  if (!isDir(up) && up !== usual) return no(400, "There is no folder " + (where || tilde(up)) + ".");
  let made = false, dir;
  try {
    if (!isDir(up)) { if (!ownFolder(up, home)) return no(400, "Pick a folder inside your home folder."); fs.mkdirSync(up, { recursive: true }); }
    up = fs.realpathSync.native(up); dir = path.join(up, name);
    if (!ownFolder(dir, home)) return no(400, "Pick a folder inside your home folder.");
    if (!fs.existsSync(dir)) {
      if (all.length >= MAX_FLOORS) return no(409, `at most ${MAX_FLOORS} floors of your own`);
      fs.mkdirSync(dir); made = true;
    }
    dir = fs.realpathSync.native(dir);                              // a link may lead elsewhere; also the name as it is on disk
    if (!isDir(dir)) return no(409, "There is a file with that name, not a folder.");
    if (!ownFolder(dir, home)) return no(400, "Pick a folder inside your home folder.");
    if (!all.some((x) => x.cwd === dir)) {
      if (all.length >= MAX_FLOORS) return no(409, `at most ${MAX_FLOORS} floors of your own`);
      store([...all, { cwd: dir, at: Date.now() }]);
    }
  } catch (e) { if (made) attempt(() => fs.rmdirSync(path.join(up, name)), 0); return no(500, "could not make the folder: " + (e.code || e.message)); }
  return ok({ project: T().projectShown(dir), made });
}

let shownSections = null;
function loadSections() { const all = sections(); if (all === shownSections) return false; shownSections = all; Roles.setSections(all); return true; }

// ---------- for server.js ----------

// is office-hook.js (not the older fire-hook.js) in Claude Code's settings?
let hookSig = "", hookOn = false;
function hooked() {
  const f = path.join(os.homedir(), ".claude", "settings.json"), st = attempt(() => fs.statSync(f)), sig = st ? st.size + "," + st.mtimeMs : "";
  if (sig === hookSig) return hookOn; hookSig = sig;
  const o = attempt(() => JSON.parse(fs.readFileSync(f, "utf8")), null) || {}, groups = attempt(() => o.hooks.PreToolUse, []);
  return (hookOn = o.disableAllHooks !== true && Array.isArray(groups) && groups.some((g) => g && Array.isArray(g.hooks) && g.hooks.some((h) => h && /office-hook\.js["']?\s+--agent-office\s*$/.test(String(h.command)))));
}
// what view() adds (transcripts.js hides names and texts under --private)
const office = () => ({ messages: messages().slice(-SHOWN).map(({ key, held, ...m }) => m), hooks: { messages: hooked() }, projectHome: T().config.private ? "" : tilde(projectHome()) });

// files nobody came for within a day
function sweep(now) {
  const old = (f) => attempt(() => now - fs.statSync(f).mtimeMs > DAY, false) && gone(f);
  for (const n of list(at())) if (n.endsWith(".tmp")) old(at(n));   // left by a server that was killed while writing
  for (const d of ["delivered", "onbreak"]) for (const n of list(at(d))) old(at(d, n));
  for (const k of list(at("inbox"))) { for (const n of list(at("inbox", k))) old(at("inbox", k, n)); attempt(() => fs.rmdirSync(at("inbox", k))); }
}
let sweptAt = 0, hookWas;
function poll(now = Date.now()) {
  const a = checkMessages(now), b = checkBreaks(now), c = loadSections(), h = hooked(), d = h !== hookWas; hookWas = h;
  if (now - sweptAt > 3600e3) { sweptAt = now; sweep(now); }
  return a || b || c || d;
}
// Called once at start, after control.js has its transcripts. Reads and writes nothing by itself.
function configure() { T().configure({ breakOf, office, floors, closed }); }

module.exports = { configure, poll, message, break: takeBreak, section, project, breakOf, office, hooked, MAX_TEXT };
