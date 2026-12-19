// The office cat. It strolls between desks, naps in the lounge, stretches, and runs when somebody
// burns. One plan at a time: a place (a project's floor or the lounge), then sit, sleep, stretch or walk
// to a node of that place. Nodes are kept by name and looked up again after every relayout.
import { st, still, workers, clock } from "./state.js";
import * as M from "./motion.js";
import * as S from "./sprites.js";
import * as LG from "./sprites/lounge.js";
import { loungeZoom, wayTo } from "./life.js";

const LOUNGE = "@lounge", WALK = 34, RUN = 130, MAX_CELLS = 60000;   // art px a second
const C = { place: null, mode: "sit", node: null, to: null, way: null, t0: 0, until: 0, office: null, flip: false, flee: false };
const SOFT = new Set(["sofa", "read"]);
const item = { k: 0, life: draw };
let n = 11;
const rnd = () => { n = (Math.imul(n, 1103515245) + 12345) >>> 0; return (n >>> 8) / 16777216; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const floorOf = (p) => st.office.floors.find((f) => f.project === p);
const inView = (p) => (p === LOUNGE ? !!st.office.lounge : !!floorOf(p));
const places = () => [...st.office.floors.map((f) => f.project), ...(st.office.lounge ? [LOUNGE] : [])];
const bedOf = (L) => L.items.find((i) => i.kind === "cat_bed");
const desksOf = (p) => { const f = floorOf(p); return f ? f.sections.flatMap((s) => s.desks.map((d) => d.id)).filter((id) => st.byId[id]) : []; };
const zoomAt = (p) => (p === LOUNGE ? loungeZoom() : st.sc);
// A node's point: "door", a desk id (the open floor beside it), "spot:<id>" (a free sofa), "bed", or { x, y }
function point(p, node) {
  if (node && typeof node === "object") return node;
  const z = zoomAt(p);
  if (p === LOUNGE) {
    const L = st.office.lounge; if (!L) return null;
    if (node === "door") return { x: L.door.x, y: L.door.y - 6 * z };
    if (node === "bed") { const b = bedOf(L); return b ? { x: b.anchor.x, y: b.anchor.y - 2 * z, k: 2 * z + 0.6 } : null; }
    const s = L.spots.find((o) => "spot:" + o.id === node && SOFT.has(o.pose)); return s ? { x: s.x, y: s.y, lift: 12 * z, k: 0.6 } : null;
  }
  const f = floorOf(p); if (!f) return null;
  if (node === "door") { const id = desksOf(p)[0], r = id && M.route(id); return { x: f.door.x, y: f.door.y - 6 * z, gate: { x: f.door.x, y: r ? r.walkY : f.door.y - 20 * z } }; }
  const r = st.office.byId[node] && M.route(node); if (!r || !r.exit) return null;
  const e = r.exit[r.exit.length - 1]; return { x: e.x + 12 * z, y: e.y };
}
export const catInBed = () => C.place === LOUNGE && C.node === "bed" && C.mode !== "walk";
const petted = () => [...workers.values()].some((w) => w.lg && w.lg.mode !== "out" && w.lg.spot && w.lg.spot.act === "cat");   // or on the way to it
export const catSpot = () => (C.place === LOUNGE && typeof C.to === "string" && C.to.startsWith("spot:") ? C.to.slice(5) : null);

function wayOf(p, a, b) {
  const A = point(p, a), B = point(p, b); if (!A || !B) return null;
  if (p === LOUNGE) return loungeWay(a, b, A, B);
  const f = floorOf(p), cell = 4 * zoomAt(p), from = A.gate || A, to = B.gate || B;
  const big = (f.w * f.h) / (cell * cell) > MAX_CELLS, home = b === "door";
  // a huge floor: only ways to or from the door, which the workers' own routes already know
  const mid = st.office.zoom < 1 ? null : home || !big ? M.floorPath(f, from, to, cell) : a === "door" ? (M.floorPath(f, to, from, cell) || []).reverse() : null;
  if (!mid || mid.length < 2) return null;
  return M.polyline([...(A.gate ? [A] : []), ...mid, ...(B.gate ? [B] : [])]);
}
// In the lounge every way goes by the door: along the lane below the spot or the cat bed
function loungeWay(a, b, A, B) {
  const L = st.office.lounge, out = b === "door", node = out ? a : b, P = out ? A : B;
  if (node && typeof node === "object") return M.polyline([A, { x: A.x, y: laneBelow(L, A) }, { x: B.x, y: laneBelow(L, A) }, B]);
  const s = L.spots.find((o) => "spot:" + o.id === node), lane = s ? 0 : laneBelow(L, P);
  const pts = s ? wayTo(s).pts : [point(LOUNGE, "door"), { x: L.door.x, y: lane }, { x: P.x, y: lane }, P];
  return M.polyline(out ? [...pts].reverse() : pts);
}
const laneBelow = (L, p) => Math.min(...L.lanes.filter((l) => p.x >= l.x0 - 2 && p.x <= l.x1 + 2 && l.y >= p.y - 2).map((l) => l.y), L.walkY);   // of its own room
const rest = (mode, now, s) => Object.assign(C, { mode, t0: now, until: now + s, way: null, flee: false });
const seatless = (way) => Object.assign(way, { seat: way.pts[way.pts.length - 1], facing: "down" });   // pointAt wants an end to stand at
function go(now, to, flee) {
  const way = wayOf(C.place, C.node, to); if (!way) return false;
  Object.assign(C, { mode: "walk", to, way: seatless(way), t0: now, flee: !!flee }); return true;
}
// In at the door of another place, then to somewhere nice there
function enter(now, p, flee) {
  C.place = p; C.node = "door";
  if (!go(now, goal(p), flee)) { C.node = C.to = goal(p); rest("sit", now, 10); }
}
function goal(p) {
  if (p !== LOUNGE) return pick(desksOf(p)) || "door";
  const L = st.office.lounge, used = new Set([...workers.values()].map((w) => w.lg && w.lg.spot && w.lg.spot.id));
  const sofas = L.spots.filter((s) => SOFT.has(s.pose) && !used.has(s.id)), bed = bedOf(L);
  return bed && (!sofas.length || rnd() < 0.4) ? "bed" : sofas.length ? "spot:" + pick(sofas).id : "door";
}
const burning = () => { for (const [id, w] of workers) if (w.phase === "fire" && w.fire && w.fire.path) return w.fire.lounge ? LOUNGE : M.projectOf(id); return null; };
const other = (p) => { const o = places().filter((x) => x !== p); return !o.length ? null : o.includes(LOUNGE) && rnd() < 0.6 ? LOUNGE : pick(o); };

export function stepCat(now) {
  if (!st.office.floors.length && !st.office.lounge) return;
  if (!C.place || !inView(C.place)) {                                 // first time, or its place is not on screen now: be somewhere that is
    const p = st.office.lounge && (still.matches || rnd() < 0.5) ? LOUNGE : pick(places()); if (!p) return;
    Object.assign(C, { place: p, node: goal(p), office: st.office }); C.to = C.node; rest(p === LOUNGE ? "sleep" : "sit", now, 8 + rnd() * 10); return;
  }
  if (C.office !== st.office) {                                      // laid out again: same nodes, same share of the way
    C.office = st.office;
    if (C.mode === "walk") {
      const old = C.way.total, v = speed(), way = typeof C.node === "string" ? wayOf(C.place, C.node, C.to) : null;
      if (way) { C.t0 = now - (clampK((now - C.t0) * v / old) * way.total) / v; C.way = seatless(way); } else { C.node = C.to; rest("sit", now, 6); }
    }
    if (!point(C.place, C.node)) { C.node = C.to = goal(C.place); rest("sit", now, 6); }
  }
  if (still.matches) { if (C.mode === "walk") { C.node = C.to; rest("sit", now, 1e9); } return; }
  const hot = burning();
  if (hot === C.place && !C.flee) {
    const at = where(now); C.node = C.mode === "walk" || at.lift ? { x: at.x, y: at.y } : C.node;
    if (C.node !== "door" && go(now, "door", true)) return;
  }
  if (C.mode === "walk") {
    if ((now - C.t0) * speed() < C.way.total) return;
    C.node = C.to;
    if (C.to === "door") { const p = other(C.place); if (p && (p !== hot || !C.flee)) enter(now, p, C.flee); else rest("sit", now, 5); }
    else rest(C.place === LOUNGE ? "sleep" : rnd() < 0.3 ? "sleep" : "sit", now, C.place === LOUNGE ? 35 + rnd() * 50 : 7 + rnd() * 12);
  } else if (now >= C.until) {
    if (catInBed() && petted()) { C.until = now + 4; return; }        // it stays while it is being stroked
    if (C.mode === "sleep") { rest("stretch", now, 1.4); return; }
    const next = C.place === LOUNGE || rnd() < 0.3 || desksOf(C.place).length < 2 ? "door" : pick(desksOf(C.place).filter((id) => id !== C.node));
    if (C.node === "door" ? !go(now, goal(C.place)) : !go(now, next) && !go(now, "door")) rest("sit", now, 12);
  }
}
const clampK = (k) => Math.max(0, Math.min(1, k)), speed = () => (C.flee ? RUN : WALK) * zoomAt(C.place);
function where(now) {
  if (C.mode !== "walk") return point(C.place, C.node) || { x: 0, y: -99 };
  const d = (now - C.t0) * speed(); return M.pointAt(C.way, Math.min(d, C.way.total), false);
}
const shown = { x: 0, y: 0, lift: 0 };
export function catItem(now) {
  if (!C.place || typeof LG.drawCat !== "function" || !inView(C.place) || st.office.zoom === 0 && C.place !== LOUNGE) return null;
  const p = where(now); if (!p || C.office !== st.office && C.mode === "walk") return null;
  shown.x = p.x; shown.y = p.y; shown.lift = p.lift || 0;
  if (p.facing === "left") C.flip = true; else if (p.facing === "right") C.flip = false;
  item.k = p.y + (p.k || 0); return item;
}
function draw(ctx, now) {
  const z = zoomAt(C.place), t = now - C.t0, calm = still.matches;
  const f = calm ? 0 : C.mode === "walk" ? Math.floor(((now - C.t0) * speed()) / (6 * z)) % 4 : C.mode === "stretch" ? Math.min(1, Math.floor(t / 0.5)) : Math.floor(now / (C.mode === "sleep" ? 1.3 : 0.9)) % 2;
  LG.drawCat(ctx, Math.round(shown.x), Math.round(shown.y - shown.lift), C.mode, f, z, C.flip);
  if (C.mode === "sleep" && !calm && typeof S.workerHead === "function") {      // one quiet z now and then
    const k = (now * 0.4) % 1; ctx.globalAlpha = 0.8 * Math.sin(k * Math.PI); ctx.fillStyle = "#dfe8ee";
    const x = Math.round((shown.x + (C.flip ? -10 : 10) * z) / z) * z, y = Math.round((shown.y - shown.lift - (14 + k * 9) * z) / z) * z;
    ctx.fillRect(x, y, 4 * z, z); ctx.fillRect(x + 2 * z, y + z, z, z); ctx.fillRect(x + z, y + 2 * z, z, z); ctx.fillRect(x, y + 3 * z, 4 * z, z); ctx.globalAlpha = 1;
  }
}
// For tests: what the cat is up to and where, and putting it somewhere
export const catPoint = () => ({ x: shown.x, y: shown.y });
export const putCat = (place, node, mode) => { Object.assign(C, { place, node, to: node, office: st.office }); rest(mode, clock(), 30); };
export const catState = () => ({ place: C.place, mode: C.mode, node: C.node, to: C.to, flee: C.flee });
