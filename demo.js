// --demo: two made-up projects and the break room, all simulated: no transcripts are read,
// nothing is spawned and no file is written. Every 20-40 seconds someone hands in their work and
// walks out, and a few seconds later someone new walks in. Now and then someone takes a break.
// demo(push, { crowd }): fills the agents and leads maps of transcripts.js and calls push() after
// each change. crowd N (or --crowd N on the command line) starts N agents across 3 projects instead.
// fire(id), hire, message, break, section and project (body) answer the page's buttons with the same
// replies as the real routes. A break minute lasts 6 seconds here.
"use strict";
const { classify, isDept, setSections, getSections, cleanSection } = require("./roles.js");
const T = require("./transcripts.js"), { agents, leads, blank } = T, Staff = require("./staff.js");
const { touch, message: sendLink, fromUser } = require("./links.js");

const DEMO_PROJECTS = {
  "todo-app": {
    files: ["app.js", "store.js", "search.js", "dates.js", "list.css", "auth.js", "app.test.js", "README.md"],
    crew: [["Pixel", "Draws the empty-state screens"], ["Ledger", "Checks the totals in the data export"], ["Scout", "Explores why search feels slow"], ["Patch", "Fixes the date picker component"], ["Echo", "Writes the missing tests"], ["Harbor", "Reviews the sign-in flow"], ["Quill", "Tidies the wording in the docs"], ["Rivet", "Builds the mobile list"], ["Moss", "Fixes swipes on the phone"], ["Comet", "Speeds up the search API"], ["Sable", "Hunts for leaked secrets"], ["Juno", "Reviews everyone's changes"]],
    spare: [["Bolt", "Ships the release build"], ["Wren", "Polishes the phone buttons"], ["Tally", "Writes unit tests for the store"], ["Fern", "Updates the user guide"], ["Kite", "Reviews the new list code"]],
  },
  "weather-api": {
    files: ["forecast.js", "routes.js", "stations.sql", "cache.js", "server.test.js", "Dockerfile", "README.md"],
    crew: [["Nimbus", "Adds the forecast endpoint"], ["Drift", "Writes the SQL migration for stations"], ["Gale", "Fixes the flaky e2e tests"], ["Vane", "Sets up the Docker build"], ["Frost", "Checks the auth headers"], ["Mist", "Writes the README guide"], ["Squall", "Compares three forecast providers"]],
    spare: [["Hail", "Adds the weather alerts endpoint"], ["Storm", "Tests the cache under load"], ["Breeze", "Explores rate limit options"], ["Cirrus", "Cleans up the station data"]],
  },
};
// a third project, only used by --crowd
const CROWD_PROJECTS = {
  "pixel-shop": {
    files: ["cart.js", "checkout.js", "products.sql", "theme.css", "payments.js", "shop.test.js", "deploy.yml", "README.md"],
    crew: [["Tinker", "Builds the cart drawer"], ["Ember", "Fixes rounding in checkout"], ["Onyx", "Reviews the payments code"], ["Lumen", "Writes the shop docs"], ["Flint", "Sets up the deploy job"], ["Coral", "Tests the product search"]],
    spare: [["Pebble", "Adds gift cards"], ["Rook", "Audits the checkout headers"], ["Sprig", "Tidies the theme colours"]],
  },
};
const SECTION = { id: "c-mobile", label: "Mobile App", icon: "frontend", project: "todo-app", words: ["mobile", "phone"], custom: true };
const MAX_HIRED = 6, MAX_CROWD = 600, NAME_RE = /^[A-Za-z0-9 -]{1,24}$/, MINUTE = 6e3, MAX_MESSAGES = 60;

// ---- small helpers ----
const any = (list) => list[Math.floor(Math.random() * list.length)], between = (a, b) => a + Math.random() * (b - a);
const clip = (s, n) => { s = String(s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s; };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Results fit both callers: control.js route() reads { ok, status, error, ...fields }, server.js
// reads { status, body }. body is non-enumerable so spreading the result does not repeat it.
function out(status, fields) {
  const ok = status < 300, r = { ok, status, ...fields };
  Object.defineProperty(r, "body", { value: { ok, ...fields }, enumerable: false });
  return r;
}
const no = (status, error, more) => out(status, { error, ...more });
// set by demo(); the buttons do nothing useful before it runs
const S = { push: null, P: null, floors: [], closed: {}, edited: {}, n: 0, m: 0, messages: [] };

// "--crowd N" from the command line, for when server.js does not pass it
function crowdArg() {
  const i = process.argv.indexOf("--crowd"), v = i >= 0 ? parseInt(process.argv[i + 1], 10) : 0;
  return Number.isFinite(v) && v > 0 ? v : 0;
}
// projects a demo hire can go to: { project, cwd }
function demoProjects() { return S.P ? Object.keys(S.P).map((project) => ({ project, cwd: "/demo/" + project })) : []; }
const world = (project) => S.P[project];
const real = (shown) => { const p = String(shown || ""); return S.P && has(S.P, p) ? p : T.realProject(p) || p; };   // "Project 1" under --private
const working = (a) => !a.done && !a.fired;
const find = (id) => { const a = agents.get(String(id || "")) || agents.get("agent-" + id); return a && a.id.startsWith("demo-") ? a : null; };
// everybody at work in a project, or in one section of it
const team = (project, dept) => [...agents.values()].filter((a) => working(a) && a.project === project && (!dept || a.dept === dept));
// someone with time for something new: not on a break and not busy with a message from you
const free = (a) => working(a) && !a.break && !a.todo && !(a.holdUntil > Date.now()) && !S.messages.some((m) => m.state === "waiting" && m.agentId === a.id);

// one step of an agent: what it does now, and a line in its history
function step(a, kind, text, file) {
  const t = Date.now(); Object.assign(a, { kind, text, last: t });
  a.log.push({ t, kind, text, file }); if (a.log.length > 40) a.log.shift();
}
const says = (a, text) => { a.said = text; a.saidAt = Date.now(); };
function finish(a) {
  step(a, "report", "handing in its report"); says(a, "All done. " + a.task + ".");
  Object.assign(a, { done: true, doneAt: Date.now(), tools: a.tools + 1, todo: null });
}
function enter(project, [name, task], born = Date.now()) {
  const a = blank("demo-" + S.n++, {});
  Object.assign(a, { name, task, project, cwd: "/demo/" + project, born, last: Date.now(), tokens: 400 + Math.floor(Math.random() * 6000), lead: "lead:demo-" + project });
  // each newcomer looks after a file that suits the task and that few people in the project have
  classify(a); const suits = FILES[a.dept] || /^(app|store|search|dates|forecast|routes|cart)\.js$/;
  const load = (f) => team(project).filter((x) => x.own === f).length - (suits.test(f) ? 2 : 0) - (f.toLowerCase().split(/\W/).slice(0, -1).some((w) => w.length > 2 && task.toLowerCase().includes(w.replace(/s$/, ""))) ? 4 : 0);
  a.own = world(project).files.slice().sort((x, y) => load(x) - load(y) || Math.random() - 0.5)[0];
  agents.set(a.id, a); return a;
}
const FILES = { frontend: /css|^(app|dates|cart)\.js/, qa: /test/, docs: /\.md/, data: /sql|store|cache/, security: /auth|payments|routes/, ops: /Docker|\.yml/, review: /search|cart|checkout|cache/, backend: /routes|search|forecast|cache/, "c-mobile": /css|^(app|dates)\.js/ };
// the steps of somebody who was here before the page was opened
function past(a) {
  const n = 5 + Math.floor(Math.random() * 6), span = Date.now() - a.born;
  for (let i = 1; i <= n; i++) {
    const kind = any(K); Object.assign(a, { kind, text: V[kind] + a.own, file: a.own, tools: i, edits: a.edits + (kind === "edit") });
    a.files[a.own] = i; a.log.push({ t: Math.round(a.born + span * i / (n + 1)), kind, text: a.text, file: a.own });
  }
  a.said = remark(a, a.kind); a.saidAt = a.log[n - 1].t;
}
// a name and task from the roster that nobody in the office has right now
function newcomer(project, start = 0) {
  const d = world(project), pool = [...d.spare, ...d.crew], taken = new Set([...agents.values()].map((x) => x.name));
  for (let i = 0; i < pool.length; i++) { const c = pool[(start + i) % pool.length]; if (!taken.has(c[0])) return c; }
  const c = pool[start % pool.length]; return [c[0] + " " + (S.n % 97 + 2), c[1]];
}

// ---- the page's buttons ----
function fire(id) {
  const a = find(id);
  if (!S.push || !a) return no(404, "no such agent");
  if (a.fired) return out(200, { id: a.id, name: a.name, already: true });
  if (a.done) return no(409, a.name + " has already left");
  const now = Date.now();
  step(a, "fired", "was fired"); Object.assign(a, { fired: true, firedAt: now, said: "", break: null, todo: null });
  const L = leads.get(a.lead); if (L) Object.assign(L, { kind: "think", text: "firing " + a.name, mtime: now });
  // like a real fired agent: it stops at its next step, so it is done a moment later
  setTimeout(() => { if (!a.done) { Object.assign(a, { done: true, doneAt: Date.now(), last: Date.now() }); S.push(); } }, 2500);
  S.push();
  return out(200, { id: a.id, name: a.name, firedAt: now });
}

// what hire and a message to somebody new share
function take(project, dept, task, name) {
  name = name == null ? "" : String(name).trim();
  if (name && !NAME_RE.test(name)) return no(400, "name: 1-24 letters, digits, spaces or -");
  if ([...agents.values()].filter((x) => x.hired && !x.done).length >= MAX_HIRED) return no(429, "at most " + MAX_HIRED + " hired agents at once");
  const a = enter(project, [name || newcomer(project)[0], clip(task.split("\n")[0], 120)]), t = Date.now();
  // a hired run ends on its own after a while, like a real one whose process exits
  Object.assign(a, { hired: true, canResume: true, deptBy: "fixed", dept, tokens: 0, holdUntil: t + 5000, endAt: t + between(60e3, 120e3) });
  step(a, "hired", "was hired"); Object.assign(a, { kind: "think", text: "unpacking a box" });
  const L = leads.get(a.lead); if (L) Object.assign(L, { kind: "think", text: "hiring " + a.name, mtime: t });
  S.push();
  return out(200, { id: a.id, name: a.name });
}
function hire(body) {
  const b = body || {}, project = real(b.project), dept = String(b.dept || ""), task = typeof b.task === "string" ? b.task.trim() : "";
  if (!S.push) return no(503, "demo not running");
  if (!has(S.P, project)) return no(400, "unknown project");
  if (!isDept(dept, project)) return no(400, "unknown section");
  if (!task || task.length > 4000) return no(400, "task must be 1-4000 characters");
  return take(project, dept, task, b.name);
}
function note(to, a, text, state, group) {
  const m = { id: "msg-" + ++S.m, to, toName: a.name || "Lead", text, at: Date.now(), state, agentId: a.id, group };
  if (state === "delivered") m.deliveredAt = m.at; else m.due = m.at + between(1e3, 2.6e3);
  S.messages.push(m); if (S.messages.length > MAX_MESSAGES) S.messages.shift();
  return m;
}
function message(body) {
  const b = body || {}, to = b.to || {}, text = typeof b.text === "string" ? b.text.trim() : "", project = real(to.project);
  if (!S.push) return no(503, "demo not running");
  if (!text || text.length > 4000) return no(400, "message must be 1-4000 characters");
  const group = "g" + (S.m + 1);
  const sent = (list, state) => { S.push(); return out(200, { ids: list.map((m) => m.id), agentIds: list.map((m) => m.agentId), state }); };
  if (to.kind === "lead") { const L = leads.get(String(to.id || "")); return L ? sent([note({ kind: "lead", id: L.id }, L, text, "waiting", group)], "waiting") : no(404, "no such lead"); }
  if (to.kind === "agent") {
    const a = find(to.id);
    if (!a) return no(404, "no such agent");
    if (a.fired || a.done && !a.hired) return no(409, a.name + " has already left", { canHire: true });
    if (a.done && Staff.busy(a.id)) return no(409, Staff.busy(a.id));
    return sent([note({ kind: "agent", id: a.id }, a, text, "waiting", group)], "waiting");
  }
  if (to.kind === "section") {
    const T1 = team(project, to.dept); if (!T1.length) return no(409, "Nobody is working there right now.", { canHire: true });
    return sent(T1.map((a) => note({ kind: "section", project, dept: to.dept }, a, text, "waiting", group)), "waiting");
  }
  const L = to.kind === "project" && leads.get("lead:demo-" + project);
  if (L && team(project).some(working) && !L.break) return sent([note({ kind: "project", project }, L, text, "waiting", group)], "waiting");
  if (to.kind === "project") { const a = Object.assign(blank("new", {}), { name: "", task: text, project }); classify(a); Object.assign(to, { kind: "new", dept: isDept(a.dept, project) ? a.dept : "general" }); }
  if (to.kind === "new") {
    if (!has(S.P, project)) return no(400, "unknown project");
    if (!isDept(to.dept, project)) return no(400, "unknown section");
    return Staff.assign({ project, dept: to.dept, task: text, name: to.name }).then(({ status, body: r }) => {
      if (!r.ok) return no(status, r.error);
      const s = sent([note({ kind: "new", project, dept: to.dept }, agents.get(r.id), text, "delivered", group)], "delivered"); s.body.fresh = r.fresh; return s;   // they start with it
    });
  }
  return no(400, "unknown recipient");
}

// asked now, taken at the next step; the time runs from when it really starts
function rest(body) {
  const b = body || {}, on = b.on !== false, minutes = b.minutes == null ? 10 : +b.minutes;
  if (!S.push) return no(503, "demo not running");
  if (!(minutes >= 1 && minutes <= 60)) return no(400, "minutes: 1-60");
  let list;
  if (b.id) {
    const x = leads.get(String(b.id)) || find(b.id); if (!x) return no(404, "no such agent");
    if (x.done || x.fired) return no(409, x.name + " has already left");
    list = [x];
  } else list = team(real(b.project), b.dept);
  if (!list.length) return no(409, "Nobody is working there right now.");
  for (const x of list) {
    if (on) ask(x, minutes); else if (x.break) back(x, x.break.state === "on" ? "called back from the break" : "carrying on without a break");
  }
  S.push();
  return out(200, { ids: list.map((x) => x.id) });
}
function ask(x, minutes) {
  const now = Date.now(), span = minutes * MINUTE;
  x.break = x.break && x.break.state === "on" ? { ...x.break, until: now + span, span } : { state: "asked", since: now, until: now + span, span, due: now + between(800, 2500) };
}
const line = (x, kind, text) => { if (x.log) step(x, kind, text); else Object.assign(x, { kind, text, mtime: Date.now() }); };   // a lead keeps no history
function back(x, text) { x.break = null; x.holdUntil = Date.now() + 2500; line(x, "think", text); }

function section(body) {
  const b = body || {}, list = getSections(), old = list.find((s) => s.id === b.id);
  if (!S.push) return no(503, "demo not running");
  if (b.op !== "add" && !old) return no(b.op === "edit" || b.op === "remove" ? 404 : 400, b.op === "edit" || b.op === "remove" ? "no such section" : "unknown op");
  if (b.op === "remove") { setSections(list.filter((s) => s !== old)); S.push(); return out(200, { id: old.id }); }
  const { op, id, ...want } = b; void op; void id;
  if (want.project) { want.project = real(want.project); if (!has(S.P, want.project)) return no(400, "unknown project"); }
  const c = cleanSection(want, old); if (!c.ok) return no(400, c.error);
  setSections(old ? list.map((s) => (s === old ? c.section : s)) : [...list, c.section]); S.push();
  return out(200, { id: c.section.id });
}

// a floor opened from the page: only on screen, no folder is made
function project(body) {
  const b = body || {}, name = typeof b.name === "string" ? b.name.trim() : "", p = real(b.project);
  if (!S.push) return no(503, "demo not running");
  if (b.op === "remove") { const busy = team(p)[0]; if (!S.floors.includes(p) && ![...agents.values()].some((a) => a.project === p)) return no(404, "no such floor"); if (busy) return no(409, busy.name + " is still working there. Wait until they are done, or fire them first"); S.floors = S.floors.filter((x) => x !== p); S.closed[p] = Date.now(); S.push(); return out(200, { project: b.project }); }
  if (b.op !== "add") return no(400, "unknown op");
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u.test(name)) return no(400, "Use letters, digits, spaces, dots and dashes in the name (60 at most).");
  const made = !has(S.P, name);
  if (made) {
    S.P[name] = { files: ["index.html", "app.js", "style.css", "server.js", "app.test.js", "README.md"], crew: [["Sunny", "Sets up the new project"], ["Maple", "Builds the first page"]], spare: [["Juniper", "Writes the README"], ["Otter", "Tests the first page"]] };
    S.edited[name] = [];
    leads.set("lead:demo-" + name, { id: "lead:demo-" + name, sid: "demo-" + name, file: "", mtime: Date.now(), kind: "think", text: LEADSAY[0] });
  }
  if (!S.floors.includes(name)) S.floors.push(name);
  S.push(); return out(200, { project: T.projectShown("/demo/" + name), made });
}

// ---- what happens by itself ----
// What an agent says to a message, and what it says once it has seen to it
function answer(a, text) {
  const t = text.toLowerCase(), q = /\?\s*$/.test(t), mine = a.own, quote = "\"" + clip(text, 70).replace(/[.!]+$/, "") + "\"";
  if (/\b(thanks?|thank you|nice|great|good job|well done|love)\b/.test(t) && !q) return ["Thank you, that is good to hear! Carrying on with " + mine + "."];
  if (q && /\b(how|status|progress|far|going|doing)\b/.test(t)) return ["Going well. " + a.tools + " steps and " + a.edits + " edits so far, and " + mine + " is open in front of me."];
  if (q) return ["Good question. Let me look at " + mine + " and come back to you.", "About " + quote + " I looked into it, and the answer goes in my report."];
  if (/\b(stop|don'?t|do not|wait|hold|pause|instead)\b/.test(t)) return ["Understood: " + quote + " I change course now.", "Changed course as you asked. " + mine + " is up to date."];
  return ["Got it: " + quote + " I start on that now.", "Done: " + quote + " Back to my own task."];
}
// A waiting message reaches its reader at the reader's next step; on a break it waits until they are back
function deliver(m, now) {
  if (m.state !== "waiting" || now < m.due) return;
  const L = leads.get(m.agentId), a = L || agents.get(m.agentId);
  if (!a || a.fired || a.done && !a.hired) return Object.assign(m, { state: "failed", note: "left before reading it" });
  if (a.break && a.break.state === "on") return;
  const again = !!a.done;
  Object.assign(m, { state: again ? "resumed" : "delivered", deliveredAt: now }); fromUser(m.id, m.agentId, now);
  if (again) Object.assign(a, { done: false, doneAt: 0, endAt: now + between(45e3, 80e3) });
  a.holdUntil = now + 4500;
  if (L) return line(L, "think", "reading your message");
  const [first, later] = answer(a, m.text);
  step(a, "think", "reading your message"); says(a, first);
  a.todo = later ? { text: "on your request: " + clip(m.text, 50), later, at: now + between(13e3, 20e3), begun: false } : null;
}
const K = ["read", "read", "think", "edit", "edit", "test", "run", "git"];
const V = { read: "reading ", edit: "editing ", test: "testing ", run: "checking ", git: "saving work on ", think: "thinking about " };
const SAY = {
  read: ["Found the part I was looking for in %.", "% is shorter than I thought.", "I see how % fits in now."],
  edit: ["% is simpler now, the old code can go.", "First version of % is in.", "Cleaned up % a little on the way."],
  test: ["% passes. One more edge case to try.", "One test in % still fails, looking into it.", "All green for %."],
  run: ["% behaves as expected.", "% works here, trying it with more data."], git: ["Saved. % is in good shape."], think: ["There are two ways to go about %. Taking the simple one."],
};
const remark = (a, k) => any(SAY[k]).replace("%", a.own);
const LEADSAY = ["reading the plan", "checking on the team", "handing out work", "reading a report", "thinking"];
const READERS = new Set(["review", "qa", "security", "docs"]);

const extras = () => ({ sections: getSections(), messages: S.messages.map(({ due, ...m }) => m), hooks: { messages: true }, projectHome: "~/Projects" });

function demo(push, opts = {}) {
  const crowd = Math.min(MAX_CROWD, Math.max(0, parseInt(opts.crowd, 10) || crowdArg()));
  const P = crowd ? { ...DEMO_PROJECTS, ...CROWD_PROJECTS } : { ...DEMO_PROJECTS };
  const next = {}, edited = S.edited = {};   // project -> how many left so far; project -> [{ id, f, t }] recent edits
  Object.assign(S, { push, P });
  T.configure({ breakOf: (id, x) => x.break, office: extras, floors: () => S.floors.map((p) => "/demo/" + p), closed: () => S.closed });
  setSections([SECTION]);
  let t0 = Date.now() - 150e3;
  for (const [p, d] of Object.entries(P)) {
    next[p] = 0; edited[p] = [];
    leads.set("lead:demo-" + p, { id: "lead:demo-" + p, sid: "demo-" + p, file: "", mtime: Date.now(), kind: "think", text: LEADSAY[0] });
    if (!crowd) d.crew.forEach((c) => enter(p, c, (t0 += 4000)));
  }
  // --crowd N: N people spread over the 3 projects; names repeat with a number once the roster runs out
  if (crowd) {
    const ps = Object.keys(P), gap = Math.max(50, Math.floor(150e3 / crowd)); t0 = Date.now() - 150e3;
    for (let i = 0; i < crowd; i++) {
      const p = ps[i % ps.length], pool = [...P[p].crew, ...P[p].spare], k = Math.floor(i / ps.length), c = pool[k % pool.length];
      enter(p, [k < pool.length ? c[0] : c[0] + " " + (Math.floor(k / pool.length) + 1), c[1]], (t0 += gap));
    }
  }
  for (const a of agents.values()) past(a);
  Staff.startDemo({ agents, hire }).catch(() => {});
  function act(a, now) {
    const k = any(K), E = edited[a.project].filter((e) => e.id !== a.id && now - e.t < 60e3);
    // reviewers, testers and writers pick up files others just edited; everyone else works on their own
    const pick = k === "read" && READERS.has(a.dept) && E.length && Math.random() < 0.1 ? any(E).f : a.own;
    step(a, k, V[k] + pick, pick);
    Object.assign(a, { file: pick, tokens: a.tokens + Math.floor(Math.random() * 500), tools: a.tools + 1, edits: a.edits + (k === "edit") });
    a.files[pick] = (a.files[pick] || 0) + 1;
    if (!a.todo && now - (a.saidAt || 0) > 12e3 && Math.random() < 0.12) says(a, remark(a, k));
    // a file two people look after stays private in the demo: handoffs come from the readers
    const shared = pick === a.own && team(a.project).some((x) => x !== a && x.own === pick);
    if ((k === "read" || k === "edit") && !shared) touch(a.id, "/demo/" + a.project + "/" + pick, k === "edit", now);
    if (k === "edit") { edited[a.project].push({ id: a.id, f: pick, t: now }); if (edited[a.project].length > 30) edited[a.project].shift(); }
  }
  setInterval(() => {
    const now = Date.now();
    for (const m of S.messages) deliver(m, now);
    for (const x of [...leads.values(), ...agents.values()]) if (x.break) {
      if (x.break.state === "asked") { if (now >= x.break.due) { x.break = { state: "on", since: now, until: now + x.break.span, span: x.break.span }; line(x, "think", "went on a break"); } }
      else if (now >= x.break.until) back(x, "back from the break");
    }
    for (const L of leads.values()) { L.mtime = now; if (!L.break && !(now < L.holdUntil) && Math.random() < 0.03) L.text = any(LEADSAY); }
    for (const a of agents.values()) {
      if (!working(a) || a.break && a.break.state === "on" || now < a.holdUntil) continue;   // also: a new hire unpacks first
      if (a.todo && !a.todo.begun) { a.todo.begun = true; step(a, "edit", a.todo.text, a.own); a.holdUntil = now + 4e3; continue; }
      if (a.todo && now >= a.todo.at) { says(a, a.todo.later); a.todo = null; }
      if (a.endAt && now > a.endAt && free(a)) { finish(a); continue; }
      if (Math.random() < 0.35) act(a, now);
    }
    // desks of people who left a while ago are cleared
    for (const a of agents.values()) if (a.done && now - a.last > 150e3) agents.delete(a.id);
    Staff.poll(); push();
  }, 900);
  const every = (min, max, f) => setTimeout(() => { f(); every(min, max, f); }, between(min, max));
  // now and then someone messages a colleague by name, or the lead messages someone
  every(15e3, 35e3, () => {
    const p = any(Object.keys(P)), B = team(p).filter(free); if (B.length < 2) return;
    const a = any(B), others = B.filter((x) => x !== a), b = others.find((x) => READERS.has(x.dept) && Math.random() < 0.6) || any(others);
    if (Math.random() < 0.3) sendLink("lead:demo-" + p, b.id, Date.now());
    else { sendLink(a.id, b.name, Date.now()); step(a, "run", "sending " + b.name + " a message"); }
    push();
  });
  // someone hands in their work; a few seconds later a newcomer takes the desk
  every(20e3, 40e3, () => {
    const busy = [...agents.values()].filter((a) => !a.hired && free(a)); if (!busy.length) return;
    const a = any(busy); finish(a); push();
    setTimeout(() => { enter(a.project, newcomer(a.project, next[a.project]++)); push(); }, between(3e3, 6e3));
  });
  // and people take a break of their own, so the lounge and the playground have company
  const most = crowd > 60 ? 6 : 4, stroll = (start) => {
    const A = [...agents.values()].filter((a) => !a.hired && free(a));
    if (!A.length || [...agents.values()].filter((a) => a.break).length >= most) return;
    const a = any(A), m = between(5, 9); ask(a, m);
    if (start) a.break = { ...a.break, state: "on", since: Date.now() - 20e3 };
    push();
  };
  for (let i = 0; i < most; i++) stroll(true);
  every(8e3, 16e3, () => stroll());
}

module.exports = { demo, DEMO_PROJECTS, CROWD_PROJECTS, fire, hire, message, break: rest, section, project, extras, demoProjects, crowdArg, MAX_HIRED };
