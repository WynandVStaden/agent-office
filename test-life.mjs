// Drives motion.js, life.js, cat.js and mail.js in node with a fake clock (no browser): breaks started
// and ended at any moment, moving on to other activities, fires, strolls, messages, the cat. Nobody may jump, get
// stuck, or be in two places. Run: node test-life.mjs [-v]
import fs from "fs";
const ROOT = new URL("./public/", import.meta.url).href, log = (...a) => process.argv.includes("-v") && console.log(...a);
console.warn = () => {};                                             // art.js cannot fetch here
let T = 100; const perf = { now: () => T * 1000 }; Object.defineProperty(globalThis, "performance", { value: perf, configurable: true });
const mm = { matches: false, addEventListener() {}, removeEventListener() {} };
globalThis.matchMedia = () => mm;
const g2 = new Proxy({}, { get: (t, k) => k in t ? t[k] : k === "measureText" ? () => ({ width: 50 }) : k === "getTransform" ? () => ({ a: 1, b: 0, e: 0, f: 0 }) : k === "canvas" ? cvs : k.startsWith?.("create") ? () => ({ addColorStop() {} }) : () => {}, set: (t, k, v) => { t[k] = v; return true; } });
const cvs = { width: 1440, height: 900, style: {}, getContext: () => g2, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900, bottom: 900 }) };
globalThis.document = { getElementById: () => cvs, createElement: () => cvs, querySelector: () => null, addEventListener() {}, dispatchEvent() {}, body: { classList: { contains: () => false } } };
globalThis.window = globalThis; globalThis.devicePixelRatio = 1; globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { st, workers, routes, castStaff } = await import(ROOT + "state.js");
const M = await import(ROOT + "motion.js"), LIFE = await import(ROOT + "life.js"), C = await import(ROOT + "cat.js"), LY = await import(ROOT + "layout.js"), FX = await import(ROOT + "fx.js");
const art = LY.artFromFurniture(JSON.parse(fs.readFileSync(new URL("art/furniture.json", ROOT))));
let W = 1400; const depts = ["research", "frontend", "frontend", "frontend", "frontend", "frontend", "frontend", "backend", "qa", "docs"];
let agents = []; const mk = (i, o) => ({ id: "a" + i, name: "A" + i, project: i % 2 ? "one" : "two", dept: depts[i % 10], state: "working", kind: "edit", edits: 0, born: i, lead: "lead:" + (i % 2), ...o });
const lay = () => { st.office = LY.layoutOffice(st.data.agents, { x: 12, y: 60, w: W, h: 820 }, { prev: st.office, art, lounge: true }); st.sc = Math.max(1, st.office.zoom); routes.clear(); };
let key = "";
const sync = () => { st.data = { agents, messages: msgs, links: [], staff }; castStaff(); st.byId = Object.fromEntries([...agents, ...st.idle].map((a) => [a.id, a])); const k = agents.map((a) => a.id).join() + W; if (k !== key) { key = k; lay(); } M.syncWorkers(T, mm.matches); LIFE.syncLife(T); st.first = false; };
var staff = []; let msgs = [], errs = 0, seen = {}; const last = new Map(), maxStep = {};
const fail = (m) => { if (errs++ < 25) console.log("FAIL", T.toFixed(2), m); };
function frame(dt = 1 / 30) {
  T += dt; M.step(T); LIFE.stepLife(T);
  const items = LIFE.lifeItems(T); for (const it of items) it.life(g2, T); LIFE.drawLifeOver(g2, T); FX.drawFx(g2, T, null, mm.matches, { fxFrames: true });
  for (const [id, w] of workers) {
    const a = M.spot(id, w, T), b = LIFE.loungeAt(id, T), p = a || b;
    if (a && b) fail(id + " in two places " + w.phase);
    seen[w.phase + (w.lg ? ":" + w.lg.mode : "") + (b ? "/" + b.pose : "")] = 1;
    if (p && !(Number.isFinite(p.x) && Number.isFinite(p.y))) fail(id + " NaN " + w.phase);
    const l = last.get(id), where = a ? "F" : "L", cur = p && { x: p.x, y: p.y, where, o: st.office, al: p.alpha };
    if (l && cur && l.where === where && l.o === st.office && l.al > 0.2 && cur.al > 0.2) { const d = Math.hypot(cur.x - l.x, cur.y - l.y), m = 14 * st.sc; maxStep[w.phase] = Math.max(maxStep[w.phase] || 0, d); if (d > m) fail(`${id} jumps ${d.toFixed(0)}px in ${w.phase} ${w.lg ? w.lg.mode : ""}`); }
    cur ? last.set(id, cur) : last.delete(id);
  }
}
const run = (s, dt) => { const e = T + s; while (T < e) frame(dt); };
const ph = (id) => { const w = workers.get(id); return w ? w.phase + (w.lg ? ":" + w.lg.mode : "") : "none"; };
const set = (id, o) => { Object.assign(agents.find((a) => a.id === id), o); sync(); };
agents = Array.from({ length: 20 }, (_, i) => mk(i)); sync(); run(1);
log("zoom", st.office.zoom, "lounge zoom", st.office.lounge.zoom, "spots", st.office.lounge.spots.length);
// ways to the door: round the side wall at the end of a row, over the back only in the middle; never through another desk or furniture
for (const f of st.office.floors) for (const s of f.sections) for (const d of s.desks) {
  if (!d.id) continue;
  const e = M.deskExit({ section: s, floor: f }, d), P = M.route(d.id), z = st.office.zoom, row = s.desks.filter((o) => Math.abs(o.y - d.y) < 2), end = !row.some((o) => o.x < d.x) || !row.some((o) => o.x > d.x);
  if (d.facing === "down" && e.length === 1) { log("over the back:", s.dept, d.id, end ? "(wall or furniture beside it)" : "(middle)"); if (!row.some((o) => o.x < d.x) && d.x - f.x > 28 * z) fail(d.id + " steps over the back at the end of its row"); }
  for (let q = 0; q < P.total; q += 3) { const p = M.pointAt(P, q, false); if (M.floorBlocks(f).some((b) => !(b.x === d.x && b.y === d.y) && p.x > b.x + 2 * z && p.x < b.x + b.w - 2 * z && p.y > b.y + 2 * z && p.y < b.y + b.h - 2 * z)) { fail(d.id + " walks through something"); break; } }
}
const on = () => ({ break: { state: "on", since: T, until: 9e9 } });
set("a0", { break: { state: "asked" } }); run(2); if (ph("a0") !== "seated") fail("asked must stay seated");
set("a0", on()); set("a1", on()); set("a2", on()); run(25); log("on break:", ph("a0"), LIFE.loungeAt("a0", T).pose, ph("a1"), LIFE.loungeAt("a1", T).pose);
set("a0", { break: null }); run(30); log("back:", ph("a0")); if (ph("a0") !== "seated") fail("back at desk");
// a break that starts / ends at every moment
let n = 3; for (let q = 0.1; q < 22; q += 0.9) { const id = "a" + (3 + (n++ % 12)); set(id, on()); run(q); set(id, { break: null }); run(0.7); set(id, on()); run(0.5); set(id, { break: null }); run(35); if (ph(id) !== "seated") fail(`${id} stuck ${ph(id)} after ${q}`); }
// finishing on a break at every moment, then resumed
for (let q = 0.1; q < 22; q += 2.1) { const id = "a" + (3 + (n++ % 12)); set(id, on()); run(q); set(id, { state: "done" }); run(25); if (ph(id) !== "gone") fail(`${id} not gone ${ph(id)}`); set(id, { state: "working", break: null }); run(20); if (ph(id) !== "seated") fail(`${id} resumed ${ph(id)}`); }
// an employee sits in the break room between jobs and walks from there to the next one, whatever the run is called; never two of them
{
  const sam = { id: "s-sam", name: "Sam", dept: "qa", look: null, createdAt: 1, lastJobAt: 1, working: null }, had = agents; staff = [sam]; sync(); run(20);
  if (ph("staff:s-sam") !== "away:at") fail("Sam waits in the break room: " + ph("staff:s-sam"));
  let k = 100, was = "staff:s-sam";
  for (let q = 0.1; q < 24; q += 2.3) {
    const id = "a" + k++, w = workers.get(was), rests = w.phase === "away"; sam.working = id; agents = [...agents, mk(k, { id, staff: "s-sam", hired: true, born: 1000 + k })]; sync();
    if (rests && workers.get(id) !== w) fail("Sam is the same person at the next job"); run(45); if (ph(id) !== "seated") fail("Sam at work " + ph(id));
    sam.working = null; set(id, { state: "done", last: Date.now() - 3600e3 }); run(q); was = id;
    if (q > 20 && ph(id) !== "away:at") fail("Sam is back in the break room " + ph(id)); if ([...workers.keys()].filter((x) => (st.byId[x] || {}).staff && workers.get(x).phase !== "gone").length > 1 && q > 20) fail("two Sams");
  }
  run(30); agents = had; sync(); run(5); if (ph("staff:s-sam") !== "away:at" || workers.has(was)) fail("Sam stays when the old run is forgotten " + ph("staff:s-sam")); staff = []; sync(); if (workers.has("staff:s-sam")) fail("Sam left the staff"); run(2);
}
// finished people relax in the lounge, come back when asked to work again, and make room for real breaks
{
  const now = () => Date.now(), done = () => ({ state: "done", break: null, last: now() });
  for (let q = 0.1; q < 12; q += 1.7) { set("a6", done()); run(q); set("a6", { state: "working" }); run(30); if (ph("a6") !== "seated") fail("asked back after " + q + " " + ph("a6")); set("a6", done()); run(30); if (!ph("a6").startsWith("away")) fail("finished, not in the lounge " + ph("a6")); set("a6", { state: "working" }); run(30); if (ph("a6") !== "seated") fail("back from the lounge " + ph("a6")); }
  const seats = st.office.lounge.spots.length; agents.forEach((a, i) => Object.assign(a, done(), { last: now() - i * 1000 })); sync(); run(60);
  const here = () => agents.filter((a) => ph(a.id).startsWith("away")).length;
  if (here() !== Math.min(seats, agents.length)) fail(`a whole team finished: ${here()} in the lounge, ${seats} seats`);
  set("a19", { state: "working" }); run(20); set("a19", on()); run(40); if (!ph("a19").startsWith("away")) fail("a real break finds a seat " + ph("a19"));
  if (here() > seats) fail(`${here()} people for ${seats} seats`);
  agents.forEach((a) => { if (a.state === "done") a.last = now() - 31 * 60e3; }); sync(); run(30); if (here() !== 1) fail(`after half an hour ${here()} still there`);
  agents.forEach((a) => Object.assign(a, { state: "working", break: null, last: undefined })); sync(); run(40); for (const a of agents) if (ph(a.id) !== "seated") fail(a.id + " not back at work " + ph(a.id));
}
// relayout during a trip
set("a5", on()); run(6); W = 1300; sync(); run(4); W = 1400; sync(); run(10); if (ph("a5") !== "away:at") fail("relayout " + ph("a5")); 
// newcomers on the way in who are sent on a break
for (const q of [0.05, 1, 3, 6]) { const a = mk(40 + q * 100, { born: 999 }); agents.push(a); sync(); run(q); set(a.id, on()); run(20); if (ph(a.id) !== "away:at") fail("new " + ph(a.id)); }
// a long break: several activities in both rooms, and called back, finished or fired at any moment of a move
const lg = (id) => workers.get(id).lg, acts = new Set(), rooms = new Set(), until = (id, mode) => { for (let i = 0; i < 9000 && lg(id).mode !== mode; i++) frame(); if (lg(id).mode !== mode) fail(id + " never " + mode); };
set("a2", on()); set("a7", on()); run(25); for (let i = 0; i < 600; i++) { run(1, 0.05); for (const id of ["a2", "a7"]) if (lg(id).mode === "at") { acts.add(lg(id).spot.act); rooms.add(lg(id).spot.room); if (lg(id).spot.act === "cat" && !C.catInBed() && T - lg(id).t0 > 3) fail("strokes an empty bed"); } }
log("activities:", [...acts].join(" ")); if (acts.size < 5 || rooms.size < 2) fail("too few activities: " + [...acts]);
for (let q = 0.1; q < 9; q += 0.7) { until("a2", "at"); until("a2", "move"); run(q); set("a2", { break: null }); run(0.4); set("a2", on()); run(0.3); if (lg("a2").mode === "out") fail("stays out"); until("a2", "at"); }
until("a2", "move"); run(2); W = 1300; sync(); run(1); W = 1400; sync(); until("a2", "at"); until("a2", "move"); run(1.5); set("a2", { break: null }); run(40); if (ph("a2") !== "seated") fail("home from a move " + ph("a2"));
until("a7", "move"); run(1.2); set("a7", { fired: true }); run(0.5); if (!LIFE.loungeAt("a7", T).fire) fail("no fire on a move"); run(8); if (ph("a7") !== "gone") fail("fired on a move " + ph("a7"));
// everybody on a break: more than the spots
for (const a of agents) if (a.state !== "done") a.break = on().break; sync(); run(30); const at = LIFE.loungeWorkers(T); log("all in:", at.length, at.map((p) => p.pose).join(" ")); log("same place twice:", at.length - new Set(at.map((p) => p.x + "," + p.y)).size, "cat", JSON.stringify(C.catState()));
// fire in the lounge: sitting, walking in, walking out
for (const id of ["a0", "a9"]) { set(id, { fired: true }); run(0.5); const p = LIFE.loungeAt(id, T); if (!p || !p.fire) fail("no fire " + id + ph(id)); run(8); if (ph(id) !== "gone") fail("fired " + ph(id)); }
set("a1", { break: null }); run(1); set("a1", { fired: true }); run(1); W = 1250; sync(); run(8); if (ph("a1") !== "gone") fail("fired out " + ph("a1"));
for (const a of agents) a.break = null; sync(); run(40); log("all back:", [...workers].filter(([, w]) => w.phase !== "seated").map(([id, w]) => id + ":" + w.phase).join(" "));
// visit
let v = 0; for (const a of agents) for (const b of agents) if (a !== b && !v && M.startVisit(a.id, b.id, T)) { v = 1; run(1); log("visit", a.id, b.id, ph(a.id)); run(15); if (ph(a.id) !== "seated") fail("visit " + ph(a.id)); }
v = 0; run(15); for (const a of agents) for (const b of agents) if (a !== b && !v && M.startVisit(a.id, b.id, T)) { v = 1; run(2); set(a.id, { fired: true }); run(9); if (ph(a.id) !== "gone") fail("visit fire"); }
// messages
msgs.push({ id: 1, to: { kind: "agent", id: "a2" }, at: Date.now(), state: "waiting", agentId: "a2" }); st.offset = 0; sync(); run(4); msgs[0].state = "delivered"; sync(); run(3); LIFE.cheer("a2"); run(3);
// the cat for 20 minutes
const cs = {}; for (let i = 0; i < 1200 * 10; i++) { frame(0.1); const c = C.catState(); cs[c.place + " " + c.mode] = (cs[c.place + " " + c.mode] || 0) + 0.1; } log("cat", cs);
// several sent at once come in through the lounge door one by one, and nobody stands on the furniture
for (const id of ["a2", "a3", "a4", "a6", "a8"]) workers.get(id).phase === "seated" && LIFE.enterLounge(id, Object.assign(workers.get(id), { phase: "away" }), T);
{ const t = [...workers.values()].filter((w) => w.lg).map((w) => w.lg.t0).sort((x, y) => x - y); if (t.length < 3 || t.some((x, i) => i && x - t[i - 1] < 0.5)) fail("a heap at the lounge door"); }
for (let i = 0; i < 30 * 16; i++) { frame(); const L = st.office.lounge, z = L.zoom; for (const p of LIFE.loungeWorkers(T)) if (p.pose === "walk" && p.facing === "up") for (const it of L.items) if (/^(sofa|armchair|beanbag)/.test(it.kind) && it.kind !== "sofa_back") { const f = it.foot, d = Math.min(p.x - f.x, f.x + f.w - p.x, p.y - f.y, f.y + f.h - p.y) / z; if (d > 6) fail(p.id + " climbs on the " + it.kind); } }
for (const a of agents) a.break = null; sync(); run(40);
// the cat goes round the furniture of the lounge view
{ const was = st.office; st.office = LY.layoutOffice(agents, { x: 12, y: 60, w: 1056, h: 756 }, { art, lounge: true, focus: "@lounge" }); routes.clear();
  for (let i = 0; i < 9000; i++) { T += 0.1; C.stepCat(T); C.catItem(T); const s = C.catState(), p = C.catPoint(); if (s.mode === "walk" && s.place === "@lounge") for (const it of st.office.lounge.items) if (!it.flat && !it.hang && !/sofa|armchair|cat_bed/.test(it.kind) && p.x > it.foot.x + 2 && p.x < it.foot.x + it.foot.w - 2 && p.y > it.foot.y + 4 && p.y < it.foot.y + it.foot.h - 4) fail("the cat walks through the " + it.kind); }
  st.office = was; routes.clear(); }
mm.matches = true; M.calmDown(); sync(); run(2); set("a6", on()); run(1); log("calm break", ph("a6")); set("a6", { break: null }); run(1); log("calm back", ph("a6"));
log("states seen:", Object.keys(seen).sort().join(" ")); log("max step", maxStep); console.log(errs ? errs + " life tests FAILED" : "life tests ok");
process.exit(errs ? 1 : 0);
