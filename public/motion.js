// Worker motion: the walk state machine (in, seated, out, report via the lead office, back, visit a
// colleague; "away" = on a break in the lounge or the playground, where life.js moves them), the
// routes along the aisles, door and cabinet state, papers flying to the cabinet, and the monitor
// colour crossfade. All motion is computed from time (seconds), never from frame counts.
import { st, still, workers, routes, floorFx, papers, flights, clamp01, easeOutCubic, easeInOutSine, blend, kind, resting, seatFinished } from "./state.js";
import { fly } from "./linkfx.js";
import * as FX from "./fx.js";
import * as LIFE from "./life.js";

// Timings from the art spec, in seconds; distances in art px
export const PAUSE = 0.12, SIT = 0.1, DIP = 0.08, RISE = 0.12, FADE = 0.2;
export const DOOR_STEP = 0.06, DOOR_SHUT = 0.4, FLY = 0.65, DRAWER_PRE = 0.1, DRAWER_POST = 0.12;
export const FLASH = 0.16, MIX = 0.25, SPEED = 40, EASE_PX = 8, MAX_PAPERS = 16;
// hand-over pause at the lead office
export const HAND = 0.7;
// Fire: jump out of the chair, panic-flail at the desk (1.5 s), then sprint (2x walk speed) along the
// open floor (aisles, then the walkway) out of the floor door and off the floor.
// Hire: the newcomer carries a box in, unpacks it at the desk, then sits.
export const FIRE_JUMP = 0.3, FIRE_FLAIL = 1.5, FIRE_RUN = 2, FIRE_OFF = 26, UNPACK = 1.3;
// No run to the door lasts longer than FIRE_RUN_MAX and no walk much longer than WALK_MAX: from a far
// desk they just go faster (never slower than FIRE_RUN x walking, or SPEED)
export const FIRE_RUN_MAX = 3.5, WALK_MAX = 8;
// A stroll to a colleague's desk (a shared file): brisk, a short talk, and back. Only short ones.
export const TALK = 1.5, BRISK = 1.6, VISIT_MAX = 420, VISIT_GAP = 14;
export const CHEER_T = 1.7;                                          // a happy hop at the desk (life.js cheer)
export const fireSpeed = (doorAt) => Math.max(FIRE_RUN * SPEED * st.sc, doorAt / FIRE_RUN_MAX);
export const walkSpeed = (L) => Math.max(SPEED * st.sc, L / WALK_MAX);
const stepRate = (L) => Math.min(2, walkSpeed(L) / (SPEED * st.sc));   // the legs keep up with a fast walk

// ---------- routes: in at the door, along the walkway, up the section's aisle, along the pod row, into the seat ----------
export function route(id) {
  let r = routes.get(id); if (r) return r;
  const L = st.office.byId[id]; if (!L) return null;
  const { door, x: fx } = L.floor, sec = L.section, d = L.desk, s = st.office.desk;
  const seat = { x: d.seatX, y: d.seatY }, walkY = door.y - Math.max(13 * st.sc, s * 0.2);   // feet clear of the near wall
  const doorPt = { x: door.x, y: door.y - 6 * st.sc };
  if (st.office.zoom >= 1) {                                         // Blender cubicles: the open floor between the furniture
    const exit = deskExit(L, d), lane = exit[exit.length - 1], gate = { x: door.x, y: walkY };
    const way = floorPath(L.floor, lane, gate, 4 * st.office.zoom);
    if (way) {
      r = { ...polyline([doorPt, ...way.reverse(), ...exit.slice(0, -1).reverse(), seat]), seat, facing: d.facing, walkY, aisleX: lane.x, laneY: lane.y, exit, doorIn: doorPt };
      routes.set(id, r); return r;
    }
  }
  let aisleX = sec.x - Math.max(4, Math.min(Math.max(16, s * 0.5), sec.x - fx) / 2);
  aisleX = Math.max(aisleX, Math.min(sec.x, fx + 11 * st.sc));      // keep the walker off the floor's side wall
  const laneY = d.facing === "down" ? d.y - Math.max(3, s * 0.09) : d.y + d.h + Math.max(3, s * 0.09);
  const lead = L.floor.lead, doorIn = doorPt;                        // stand in the doorway, not under the wall
  const raw = [doorIn, { x: door.x, y: walkY }, ...around(door.x, aisleX, walkY, lead), { x: aisleX, y: walkY }, { x: aisleX, y: laneY }, { x: seat.x, y: laneY }, seat];
  r = { ...polyline(raw), seat, facing: d.facing, walkY, aisleX, laneY, exit: [{ x: seat.x, y: laneY }], doorIn }; routes.set(id, r); return r;
}
// From the seat to the open floor, as points after the seat. Up-facing desks are open behind the chair.
// Down-facing ones leave through the gap beside the desk, out at the front. When a desk stands right in
// front (the top row of a pod), the one at the end of its row goes round its side wall; only a desk with
// neighbours on every side steps out over the low partition at the back.
export function deskExit(L, d) {
  const z = d.zoom || 1, seat = { x: d.seatX, y: d.seatY }, pad = 4 * z, below = d.y + d.h, side = L.floor.door.x < seat.x ? -1 : 1;
  if (d.facing === "up") return [{ x: seat.x, y: below + pad }];
  const blocked = L.section.desks.some((o) => o !== d && o.y > d.y && o.y < below + 20 * z && o.x < d.x + d.w && o.x + o.w > d.x);
  if (!blocked) { const gx = seat.x + side * 35 * z; return [{ x: gx, y: seat.y }, { x: gx, y: below + pad }]; }
  const boxes = floorBlocks(L.floor), x0 = L.floor.x + 18 * z, x1 = L.floor.x + L.floor.w - 18 * z, y = below - 3 * z;
  for (const dir of [side, -side]) {
    const gx = seat.x + dir * 35 * z, x = (dir < 0 ? d.x : d.x + d.w) + dir * 9 * z;
    const free = x > x0 && x < x1 && !boxes.some((o) => x > o.x - 6 * z && x < o.x + o.w + 6 * z && y > o.y - z && y < o.y + o.h + z && !(o.x === d.x && o.y === d.y));
    if (free) return [{ x: gx, y: seat.y }, { x: gx, y }, { x, y }];
  }
  return [{ x: seat.x, y: d.y - pad }];
}
export function polyline(raw) {
  const pts = [raw[0]], segs = []; let total = 0;
  for (let i = 1; i < raw.length; i++) {
    const l = Math.hypot(raw[i].x - pts[pts.length - 1].x, raw[i].y - pts[pts.length - 1].y);
    if (l < 0.5) continue; pts.push(raw[i]); segs.push(l); total += l;
  }
  return { pts, segs, total };
}
// A walk along y from x0 to x1 that would cross the glass lead office goes round it, above its top wall
export function around(x0, x1, y, box) {
  if (!box) return [];
  const m = 6 * st.sc, lo = Math.min(x0, x1), hi = Math.max(x0, x1);
  if (y < box.y - m || y > box.y + box.h + m || hi < box.x - m || lo > box.x + box.w + m) return [];
  const top = box.y - m, l = box.x - m, r = box.x + box.w + m, a = x0 < x1 ? l : r, b = x0 < x1 ? r : l;
  return [{ x: a, y }, { x: a, y: top }, { x: b, y: top }, { x: b, y }];
}
// Where a reporting worker stands to hand in their folder: outside the lead office, by its door (layout
// may give floor.lead.door), else on the walkway in front of it, else beside it on the side they come from
export function handoffAt(lead, r) {
  if (lead.door && lead.door.x != null) return { x: lead.door.x, y: Math.min(lead.door.y + 3 * st.sc, r.walkY) };   // in the glass doorway, facing in
  const m = 6 * st.sc, cx = lead.x + lead.w / 2;
  if (r.walkY < lead.y - m || r.walkY > lead.y + lead.h + m) return { x: cx, y: r.walkY };
  return { x: r.aisleX > cx ? lead.x + lead.w + m : lead.x - m, y: r.walkY };
}
// The lead's desk top: where a handed-in folder lands and assigned work flies from
export function leadDeskAt(lead) {
  if (lead.deskX != null) return { x: lead.deskX, y: lead.deskY };
  return { x: lead.seatX, y: lead.seatY + Math.round((st.office.desk || 40) * 0.38) };
}
// Report walk: seat -> lead office (A), hand over, lead office -> door (B). Cached with the routes.
export function reportRoute(id) {
  const key = id + "|report"; let rr = routes.get(key); if (rr) return rr;
  const L = st.office.byId[id], r = route(id), lead = L && L.floor.lead; if (!r || !lead) return null;
  const h = handoffAt(lead, r), hw = { x: h.x, y: r.walkY }, dw = { x: r.doorIn.x, y: r.walkY };
  if (st.office.zoom >= 1) {
    const cell = 4 * st.office.zoom, lane = r.exit[r.exit.length - 1];
    const a = floorPath(L.floor, lane, h, cell), b = floorPath(L.floor, h, { x: r.doorIn.x, y: r.walkY }, cell);
    if (a && b) return reportLegs(key, lead, h, polyline([r.seat, ...r.exit.slice(0, -1), ...a]), polyline([...b, r.doorIn]), r);
  }
  const A = polyline([r.seat, { x: r.seat.x, y: r.laneY }, { x: r.aisleX, y: r.laneY }, { x: r.aisleX, y: r.walkY }, ...around(r.aisleX, h.x, r.walkY, lead), hw, h]);
  const B = polyline([h, hw, ...around(h.x, dw.x, r.walkY, lead), dw, r.doorIn]);
  return reportLegs(key, lead, h, A, B, r);
}
function reportLegs(key, lead, h, A, B, r) {
  const c = { x: lead.x + lead.w / 2, y: lead.y + lead.h / 2 }, dx = c.x - h.x, dy = c.y - h.y;
  const face = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
  const rr = { A: { ...A, seat: h, facing: face }, B: { ...B, seat: r.doorIn, facing: "down" }, hand: h, face, desk: leadDeskAt(lead) };
  routes.set(key, rr); return rr;
}
export const reportTimes = (rr) => {
  const a0 = DIP + RISE, a1 = a0 + walkTime(rr.A.total), h1 = a1 + HAND, b1 = h1 + walkTime(rr.B.total);
  return { a0, a1, h1, b1, end: b1 + FADE };
};
export function pointAt(r, dist, back) {
  let go = Math.max(0, Math.min(r.total, back ? r.total - dist : dist));
  for (let i = 0; i < r.segs.length; i++) {
    if (go <= r.segs[i] || i === r.segs.length - 1) {
      const a = r.pts[i], b = r.pts[i + 1], k = Math.min(1, go / r.segs[i]);
      let dx = b.x - a.x, dy = b.y - a.y; if (back) { dx = -dx; dy = -dy; }
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, facing: Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down" };
    }
    go -= r.segs[i];
  }
  return { x: r.seat.x, y: r.seat.y, facing: r.facing };
}
// Walk at ~40 art px/s; arrival eases (easeOutCubic) over the last 8 art px, departure eases in over the first.
// The eased stretch takes 3e/v so the speed is continuous where it joins the linear part.
// All in terms of the length L walked; a walk in that was reversed mid-way out starts s0 along the route.
export const easeLen = (L) => Math.min(EASE_PX * st.sc, L / 2);
export const walkTime = (L) => { const v = walkSpeed(L), e = easeLen(L); return (L - e) / v + 3 * e / v; };
export function distIn(L, t) {
  const v = walkSpeed(L), e = easeLen(L), t1 = (L - e) / v;
  return t <= t1 ? t * v : L - e + e * easeOutCubic(clamp01((t - t1) / (3 * e / v || 1)));
}
export function distOut(L, t) {
  const v = walkSpeed(L), e = easeLen(L), te = 3 * e / v;
  return Math.min(L, t < te ? e * (t / te) ** 3 : e + (t - te) * v);
}
export const startAt = (r, w) => Math.max(0, Math.min(r.total, w.s0 || 0));
// reversed mid-walk: no pause at the door, it simply turns round and walks back
// a hired newcomer (w.box) unpacks at the desk for UNPACK before sitting down
export const inTimes = (r, w) => { const s0 = startAt(r, w || {}), p = s0 > 0 ? 0 : PAUSE, tw = walkTime(r.total - s0), u = w && w.box ? UNPACK : 0; return { walk0: p, walk1: p + tw, unpack: u, end: p + tw + u + SIT }; };
// w.d0: turned round on the way in, so it walks out from that far along the route (no standing up)
export const outTimes = (r, w) => { const part = w && w.d0 != null, up = part ? 0 : DIP + RISE, tw = walkTime(part ? Math.min(w.d0, r.total) : r.total); return { walk0: up, walk1: up + tw, end: up + tw + FADE, len: part ? Math.min(w.d0, r.total) : r.total }; };
// How far from the door a walking-out worker is now, and how visible (it fades at the door)
export function outState(id, w, now) {
  const r = route(id); if (!r) return { s: 0, alpha: 1 };
  const T = outTimes(r, w), t = now - w.t0;
  if (t < T.walk0) return { s: r.total, alpha: 1 };
  if (t < T.walk1) return { s: T.len - distOut(T.len, t - T.walk0), alpha: 1 };
  return { s: 0, alpha: 1 - clamp01((t - T.walk1) / FADE) };
}

// Where a worker is and how it looks now, or null when it is not in the office.
// inSeat: the worker occupies the chair (the desk draws its chair pulled out).
export function spot(id, w, now) {
  if (w.phase === "gone") return null;
  const r = route(id); if (!r) return null;
  const t = now - w.t0, seat = { x: r.seat.x, y: r.seat.y, pose: "sit", facing: r.facing, walkT: 0, dip: 0, alpha: 1, inSeat: true };
  const snap = (p) => ({ ...p, x: r.seat.x + Math.round((p.x - r.seat.x) / st.sc) * st.sc, y: r.seat.y + Math.round((p.y - r.seat.y) / st.sc) * st.sc });
  const door = r.pts[0];
  switch (w.phase) {
    case "seated": {
      const c = w.cheerT0 > 0 && !still.matches ? t0Cheer(w, now) : -1;
      return c < 0 ? seat : { ...seat, pose: "stand", y: seat.y - Math.round(Math.abs(Math.sin(c * Math.PI * 4)) * (1 - c * 0.5) * 7) * st.sc, cheer: c };
    }
    case "fadein": return { ...seat, alpha: clamp01(t / FADE) };
    case "fadeout": return { ...seat, alpha: 1 - clamp01(t / FADE) };
    case "in": {
      const T = inTimes(r, w), s0 = startAt(r, w), alpha = w.a0 != null && w.a0 < 1 ? clamp01(w.a0 + t / FADE) : 1;
      if (t < T.walk0) return snap({ x: door.x, y: door.y, pose: "stand", facing: "up", walkT: 0, dip: 0, alpha, inSeat: false });
      if (t < T.walk1) return snap({ ...pointAt(r, s0 + distIn(r.total - s0, t - T.walk0), false), pose: "walk", walkT: (t - T.walk0) * stepRate(r.total - s0), dip: 0, alpha, inSeat: false, box: !!w.box });
      if (t < T.walk1 + T.unpack) return { x: r.seat.x, y: r.seat.y, pose: "stand", facing: r.facing, walkT: 0, dip: 0, alpha: 1, inSeat: false, unpack: (t - T.walk1) / T.unpack };   // box on the desk, 2 items pop out
      return { ...seat, dip: 1, unpacked: !!w.box };                // sit, 1px dip held 100ms
    }
    case "out": {
      const T = outTimes(r, w);
      if (t < T.walk0) return t < DIP ? { ...seat, dip: 1 } : { ...seat, pose: "stand", dip: 1 - easeInOutSine((t - DIP) / RISE) };   // anticipation, up
      if (t < T.walk1) return snap({ ...pointAt(r, r.total - T.len + distOut(T.len, t - T.walk0), true), pose: "walk", walkT: (t - T.walk0) * stepRate(T.len), dip: 0, alpha: 1, inSeat: false });
      return snap({ x: door.x, y: door.y, pose: "stand", facing: "down", walkT: 0, dip: 0, alpha: 1 - clamp01((t - T.walk1) / FADE), inSeat: false });
    }
    case "report": {                                                // via the lead office, folder in hand
      const rr = reportRoute(id); if (!rr) return null;
      const T = reportTimes(rr);
      if (t < DIP) return { ...seat, dip: 1 };
      if (t < T.a0) return { ...seat, pose: "stand", dip: 1 - easeInOutSine((t - DIP) / RISE) };
      if (t < T.a1) return snap({ ...pointAt(rr.A, distIn(rr.A.total, t - T.a0), false), pose: "walk", walkT: (t - T.a0) * stepRate(rr.A.total), dip: 0, alpha: 1, inSeat: false, carry: true });
      if (t < T.h1) return snap({ x: rr.hand.x, y: rr.hand.y, pose: "stand", facing: rr.face, walkT: 0, dip: 0, alpha: 1, inSeat: false, hand: (t - T.a1) / HAND });
      if (t < T.b1) return snap({ ...pointAt(rr.B, distOut(rr.B.total, t - T.h1), false), pose: "walk", walkT: (t - T.h1) * stepRate(rr.B.total), dip: 0, alpha: 1, inSeat: false });
      return snap({ x: rr.B.seat.x, y: rr.B.seat.y, pose: "stand", facing: "down", walkT: 0, dip: 0, alpha: 1 - clamp01((t - T.b1) / FADE), inSeat: false });
    }
    case "path": {                                                  // resumed on the way out: walks back to the desk from where it is
      const P = w.path; if (!P) return seat;
      const tw = walkTime(P.total), alpha = w.a0 != null && w.a0 < 1 ? clamp01(w.a0 + t / FADE) : 1;
      if (t < tw) return snap({ ...pointAt(P, distIn(P.total, t), false), pose: "walk", walkT: t, dip: 0, alpha, inSeat: false });
      return { ...seat, dip: 1 };
    }
    case "visit": {                                                 // to a colleague's desk with the shared file, and back
      const v = visitPath(id, w.visit); if (!v) return seat;
      const T = visitTimes(v);
      if (t < T.a0) return t < DIP ? { ...seat, dip: 1 } : { ...seat, pose: "stand", dip: 1 - easeInOutSine((t - DIP) / RISE) };
      const walk = (u, back) => snap({ ...pointAt(v, distIn(v.total, u * BRISK), back), pose: "walk", walkT: u * BRISK * stepRate(v.total), dip: 0, alpha: 1, inSeat: false, carry: !back });
      if (t < T.a1) return walk(t - T.a0, false);
      if (t < T.h1) { const e = v.pts[v.pts.length - 1]; return snap({ x: e.x, y: e.y, pose: "stand", facing: v.face, walkT: 0, dip: 0, alpha: 1, inSeat: false }); }
      return t < T.end - SIT ? walk(t - T.h1, true) : { ...seat, dip: 1 };
    }
    case "away": return null;                                       // in the lounge: life.js has them
    case "fire": return w.fire && w.fire.lounge ? null : fireSpot(w, now);
    case "back": {                                                  // resumed after handing in: back to the desk
      const rr = reportRoute(id); if (!rr) return seat;
      const tw = walkTime(rr.A.total);
      if (t < tw) return snap({ ...pointAt(rr.A, distIn(rr.A.total, t), true), pose: "walk", walkT: t, dip: 0, alpha: 1, inSeat: false });
      return { ...seat, dip: 1 };
    }
  }
  return null;
}

const t0Cheer = (w, now) => { const c = (now - w.cheerT0) / CHEER_T; return c >= 0 && c < 1 ? c : -1; };

// ---------- a stroll to a colleague when two agents share a file ----------
// From the seat to the open floor beside the other desk, kept with the routes of this layout
function visitPath(id, to) {
  const key = id + "|visit|" + to; let v = routes.get(key); if (v !== undefined) return v;
  v = null;
  const L = st.office.byId[id], B = st.office.byId[to], r = route(id), q = route(to);
  if (r && q && L.floor && L.floor === B.floor && st.office.zoom >= 1) {
    const a = r.exit[r.exit.length - 1], b = q.exit[q.exit.length - 1], cell = 4 * st.office.zoom;
    const way = (L.floor.w * L.floor.h) / (cell * cell) < 60000 ? floorPath(L.floor, a, b, cell) : null;   // one search, never on a huge floor
    if (way) {
      const dx = q.seat.x - b.x, dy = q.seat.y - b.y;
      v = { ...polyline([r.seat, ...r.exit.slice(0, -1), ...way]), seat: r.seat, facing: r.facing, face: Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down" };
    }
  }
  routes.set(key, v); return v;
}
const visitTimes = (v) => { const tw = walkTime(v.total) / BRISK, a0 = DIP + RISE; return { a0, a1: a0 + tw, h1: a0 + tw + TALK, end: a0 + 2 * tw + TALK + SIT }; };
let lastVisit = -1e9;
// One stroll at a time, short ones only, both at their desks. true when it starts (then no paper flies)
export function startVisit(from, to, now) {
  const w = workers.get(from), o = workers.get(to);
  if (still.matches || now - lastVisit < VISIT_GAP || workers.size > 80 || !w || !o || w.phase !== "seated" || o.phase !== "seated" || w.cheerT0 > now - CHEER_T) return false;
  const v = visitPath(from, to); if (!v || v.total > VISIT_MAX * st.sc) return false;
  lastVisit = now; Object.assign(w, { phase: "visit", t0: now, visit: to, leave: false });
  return true;
}

// ---------- doors, cabinets, papers ----------
export const fxFor = (project) => { let f = floorFx.get(project); if (!f) floorFx.set(project, f = { openSince: -1, lastNeed: -1, need: false, drawers: [], stack: 0 }); return f; };
export const projectOf = (id) => { const L = st.office.byId[id]; return L ? L.floor.project : (st.byId[id] && st.byId[id].project) || ""; };
export function startIn(id, w, now, s0 = 0, a0 = 1) {
  Object.assign(w, { phase: "in", t0: now, leave: false, s0, a0, d0: null });
}
export function startOut(id, w, now) {
  w.d0 = null;
  if (w.fired || (w.brk && !resting(st.byId[id] || {}))) w.report = null;      // fired or off on a break: never walks to the lead
  if (still.matches) { w.report = null; Object.assign(w, { phase: "fadeout", t0: now }); return; }
  // a report to this floor's lead: walk to the lead office first and hand the folder over
  const L = st.office.byId[id], rep = w.report; w.report = null;
  if (rep && L && L.floor.lead && L.floor.lead.id === rep.to && reportRoute(id)) { Object.assign(w, { phase: "report", t0: now, leave: false, s0: 0, a0: 1, resume: false }); return; }
  if (rep) fly("folder", id, rep.to, now);                                  // no lead office here: the folder flies
  Object.assign(w, { phase: "out", t0: now, leave: false, s0: 0, a0: 1 });
}
// Does this worker need its floor's door open now? Worked out from the current route every frame,
// so a relayout mid-walk (desks resize) never leaves the door out of step with the worker.
export function needsDoor(id, w, now) {
  if (w.phase === "fire") {                                                                     // open as it sprints through
    const f = w.fire; if (!f || !f.path || f.lounge) return false;
    const v = f.v || fireSpeed(f.doorAt), d = (now - f.runT0) * v, pre = 2 * DOOR_STEP * v;
    return d >= f.doorAt - pre && d <= f.doorAt + 14 * st.sc;
  }
  if (w.phase === "path") return !!w.path && w.pathDoor && now - w.t0 < (12 * st.sc) / (SPEED * st.sc);
  if (w.phase !== "in" && w.phase !== "out" && w.phase !== "report") return false;
  const r = route(id); if (!r) return false;
  const t = now - w.t0;
  if (w.phase === "report") { const rr = reportRoute(id); return !!rr && t >= reportTimes(rr).b1 - 2 * DOOR_STEP; }
  if (w.phase === "in") {                                                                       // until it clears the doorway
    const s0 = startAt(r, w), clear = Math.min(r.segs[0] || 0, 12 * st.sc);
    return s0 < clear && t < inTimes(r, w).walk0 + (clear - s0) / walkSpeed(r.total - s0);
  }
  const T = outTimes(r, w);
  return t >= T.walk1 - 2 * DOOR_STEP || (w.d0 != null && w.d0 < 12 * st.sc);                                               // fully open as it arrives
}
// 3 door frames: closed 0, ajar 0.5, open 1; 60ms a frame; closes 400ms after the last worker has passed
export function doorOpen(fx, now) {
  if (fx.openSince < 0) return 0;
  const open = Math.min(2, Math.floor((now - fx.openSince) / DOOR_STEP) + 1) / 2;
  if (fx.need || now < fx.lastNeed + DOOR_SHUT) return open;
  const k = Math.floor((now - fx.lastNeed - DOOR_SHUT) / DOOR_STEP);
  if (k >= 1) { fx.openSince = -1; return 0; }
  return Math.min(open, 0.5);
}
export function drawerOpen(fx, now) {
  fx.drawers = fx.drawers.filter((d) => now < d.b);
  return fx.drawers.some((d) => now >= d.a) ? 1 : 0;
}
export function launchPapers(id, n, now) {
  const fx = fxFor(projectOf(id));
  if (still.matches) { fx.stack += n; return; }                  // reduced motion: the cabinet stack ticks instead
  for (let i = 0; i < Math.min(3, n) && papers.length < MAX_PAPERS; i++) {
    const t0 = now + i * 0.12, land = t0 + FLY;
    papers.push({ id, project: projectOf(id), t0 });
    fx.drawers.push({ a: land - DRAWER_PRE, b: land + DRAWER_POST });
  }
}

// ---------- monitor colour: flash and crossfade on kind change ----------
export const mixK = (w, now) => (w.mixT0 < 0 ? 1 : easeInOutSine(clamp01((now - w.mixT0) / MIX)));
export const screenColor = (w, now) => blend(w.from, w.to, mixK(w, now));
export function flashOf(w, now) {
  if (w.flashT0 < 0 || still.matches) return 0;
  const p = (now - w.flashT0) / FLASH; if (p < 0 || p >= 1) return 0;
  return p < 0.35 ? p / 0.35 : 1 - easeOutCubic((p - 0.35) / 0.65);
}

export function step(now) {
  for (const [id, w] of workers) {
    const t = now - w.t0;
    if (w.phase === "fadein" && t >= FADE) w.phase = "seated";
    else if (w.phase === "fadeout" && t >= FADE) gone(id, w, now);
    else if (w.phase === "in" || w.phase === "out") {
      const r = route(id); if (!r) { if (w.brk && w.phase === "out" && t > 1) gone(id, w, now); continue; }   // its floor is out of view
      if (w.phase === "in" && t >= inTimes(r, w).end) { w.box = false; if (w.leave) startOut(id, w, now); else w.phase = "seated"; }
      else if (w.phase === "out" && t >= outTimes(r, w).end) gone(id, w, now);
    } else if (w.phase === "visit") {
      const v = visitPath(id, w.visit);
      if (!v || t >= visitTimes(v).end) { w.visit = null; if (w.leave) startOut(id, w, now); else w.phase = "seated"; }
    } else if (w.phase === "report") {
      const rr = reportRoute(id), T = rr && reportTimes(rr);
      if (!rr) gone(id, w, now);
      else if (w.resume && t >= T.h1) Object.assign(w, { phase: "back", t0: now, resume: false });   // resumed: walks back to the desk
      else if (t >= T.end) gone(id, w, now);
      if (w.phase === "gone" && !w.fired && st.byId[id] && st.byId[id].state !== "done") startIn(id, w, now);
    } else if (w.phase === "fire") {
      if (w.fire && w.fire.path && w.fire.office && w.fire.office !== st.office && now < w.fire.end) { try { refitFire(id, w, now); } catch (e) { /* keep the old path */ } }
      if (!w.fire || now >= w.fire.end) w.phase = "gone";
    } else if (w.phase === "path") {
      if (!w.path || t >= walkTime(w.path.total) + SIT) { w.path = null; if (w.leave) startOut(id, w, now); else w.phase = "seated"; }
    } else if (w.phase === "back") {
      const rr = reportRoute(id);
      if (!rr) w.phase = "seated";
      else if (t >= walkTime(rr.A.total) + SIT) { if (w.leave) startOut(id, w, now); else w.phase = "seated"; }
    }
  }
  for (let i = papers.length - 1; i >= 0; i--) if (now - papers[i].t0 >= FLY) papers.splice(i, 1);
  for (let i = flights.length - 1; i >= 0; i--) if (now - flights[i].t0 >= flights[i].dur) flights.splice(i, 1);
  for (const fx of floorFx.values()) fx.need = false;
  if (!still.matches) for (const [id, w] of workers) if (needsDoor(id, w, now)) fxFor(projectOf(id)).need = true;
  if (!still.matches && LIFE.atLoungeDoor(now)) fxFor("@lounge").need = true;
  for (const fx of floorFx.values()) if (fx.need) { if (fx.openSince < 0) fx.openSince = now; fx.lastNeed = now; }
}

// Out of the door: gone for good, or off to the lounge
function gone(id, w, now) {
  w.phase = "gone"; w.d0 = null;
  if (w.brk) { w.brk = false; w.phase = "away"; LIFE.enterLounge(id, w, now); }
}

// ---------- fire and hire ----------
const hook = (name, ...args) => { try { if (typeof FX[name] === "function") FX[name](...args); } catch (e) { /* fx must never break motion */ } };
// The points still ahead on polyline P after distance d (forward, or back towards its start)
export function ahead(P, d, back) {
  const pts = back ? [...P.pts].reverse() : P.pts, segs = back ? [...P.segs].reverse() : P.segs;
  let go = back ? P.total - d : d; const out = [];
  for (let i = 0; i < segs.length; i++) { if (go < segs[i] - 0.25) out.push(pts[i + 1]); go -= segs[i]; }
  return out;
}
// Where along its walk a worker is now, as { cur, next[] }: the upcoming points it would pass
function whereNow(id, w, now) {
  const r = route(id), at = spot(id, w, now); if (!r || !at) return null;
  const t = now - w.t0, cur = { x: at.x, y: at.y };
  if (w.phase === "in") { const T = inTimes(r, w), s = t < T.walk0 ? startAt(r, w) : t < T.walk1 ? startAt(r, w) + distIn(r.total - startAt(r, w), t - T.walk0) : r.total; return { at, cur, r, back: ahead(r, s, true) }; }
  if (w.phase === "out") { const s = outState(id, w, now).s; return { at, cur, r, back: ahead(r, s, true) }; }
  if (w.phase === "report" || w.phase === "back") {
    const rr = reportRoute(id); if (!rr) return { at, cur, r, back: [] };
    if (w.phase === "back") { const tw = walkTime(rr.A.total); return { at, cur, r, rr, onA: t < tw ? rr.A.total - distIn(rr.A.total, t) : 0 }; }
    const T = reportTimes(rr);
    if (t < T.a0) return { at, cur, r, rr, onA: 0 };
    if (t < T.a1) return { at, cur, r, rr, onA: distIn(rr.A.total, t - T.a0) };
    if (t < T.h1) return { at, cur, r, rr, onB: 0 };
    return { at, cur, r, rr, onB: t < T.b1 ? distOut(rr.B.total, t - T.h1) : rr.B.total };
  }
  if (w.phase === "path" || w.phase === "visit") return { at, cur, r, back: [] };
  return { at, cur, r, back: ahead(r, r.total, true) };            // at the desk
}
// The fire run, old style: from where it stands back along its walk-in route to the walkway, along it
// (round the lead office) to the door, and off the floor. Used when the floor plan finds no way out.
function escapeAlong(id, where) {
  const { cur, r } = where, L = st.office.byId[id], lead = L && L.floor.lead;
  let next = where.back;
  if (where.rr && where.onA != null) next = ahead(where.rr.A, where.onA, false);
  if (where.rr && where.onB != null) next = ahead(where.rr.B, where.onB, false);
  const off = { x: r.doorIn.x, y: r.doorIn.y + FIRE_OFF * st.sc };
  const near = (p) => Math.abs(p.y - r.walkY) < 0.5, pts = [cur];
  if (!near(cur)) { let hit = false; for (const p of next || []) { pts.push(p); if (near(p)) { hit = true; break; } } if (!hit) pts.push({ x: pts[pts.length - 1].x, y: r.walkY }); }
  const last = pts[pts.length - 1];
  pts.push(...around(last.x, r.doorIn.x, r.walkY, lead), { x: r.doorIn.x, y: r.walkY });
  const toDoor = polyline([...pts, r.doorIn]).total;
  const P = polyline([...pts, r.doorIn, off]);
  return { P, doorAt: toDoor };
}
// What a runner must not cross on this floor (CSS px boxes): every desk, the department furniture,
// the decor (plants, sofa...), the glass lead office. Sections themselves are open floor.
export function floorBlocks(floor, pad = 0) {
  const out = [], add = (x, y, w, h) => { if ([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) out.push({ x: x - pad, y: y - pad, w: w + 2 * pad, h: h + 2 * pad }); };
  for (const s of floor.sections || []) {
    for (const d of s.desks || []) add(d.x, d.y, d.w, d.h);
    for (const p of s.props || []) add(p.x, p.y, p.w, p.h);
  }
  for (const o of floor.decor || []) if (o && o.size) add(o.x - o.size / 2, o.y - o.size / 2, o.size, o.size);
  if (floor.lead) add(floor.lead.x, floor.lead.y, floor.lead.w, floor.lead.h);
  return out;
}
// Ways to one point of a floor: Dijkstra from the goal over a grid of `cell` px (8 ways) round the
// blocks, kept per floor, so every worker walking to the same door shares one search.
const fields = new WeakMap();                                                          // floor -> Map(goal key -> field)
function floorField(floor, b, cell) {
  let m = fields.get(floor); if (!m) fields.set(floor, m = new Map());
  const key = [Math.round(b.x), Math.round(b.y), cell].join(); if (m.has(key)) return m.get(key);
  if (m.size > 24) m.delete(m.keys().next().value);                                     // strolls and the cat have many goals
  const sc = st.sc || 1, z = st.office.zoom >= 1 ? st.office.zoom : 0;
  const x0 = floor.x + (z ? 18 * z : 6 * sc), y0 = floor.y + Math.max(z && floor.head || 0, floor.wallTop || 10 * sc), x1 = floor.x + floor.w - (z ? 18 * z : 6 * sc), y1 = Math.max(b.y + cell, z ? floor.door.y - 8 * z : floor.y + floor.h);
  const W = Math.max(1, Math.ceil((x1 - x0) / cell)), H = Math.max(1, Math.ceil((y1 - y0) / cell));
  if (W * H > 250000) { m.set(key, null); return null; }
  const ix = (x) => Math.max(0, Math.min(W - 1, Math.floor((x - x0) / cell))), iy = (y) => Math.max(0, Math.min(H - 1, Math.floor((y - y0) / cell)));
  const blocked = new Uint8Array(W * H);
  // a person is about 14 art px wide at the feet: keep that far off the sides of things; above and
  // below them a feet line right beside the box is fine
  const px = z ? 7 * z : 3 * sc, py = z ? z : 3 * sc;
  for (const k of floorBlocks(floor)) {
    for (let j = iy(k.y - py); j <= iy(k.y + k.h + py); j++) for (let i = ix(k.x - px); i <= ix(k.x + k.w + px); i++) {
      const cx = x0 + (i + 0.5) * cell, cy = y0 + (j + 0.5) * cell;
      if (cx >= k.x - px && cx <= k.x + k.w + px && cy >= k.y - py && cy <= k.y + k.h + py) blocked[j * W + i] = 1;
    }
  }
  const goal = iy(b.y) * W + ix(b.x); blocked[goal] = 0;
  const N = W * H, g = new Float32Array(N).fill(Infinity), to = new Int32Array(N).fill(-1), done = new Uint8Array(N), heap = [];
  const push = (n, f) => { heap.push([f, n]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let c = k; if (l < heap.length && heap[l][0] < heap[c][0]) c = l; if (r < heap.length && heap[r][0] < heap[c][0]) c = r; if (c === k) break; [heap[c], heap[k]] = [heap[k], heap[c]]; k = c; } } return top[1]; };
  g[goal] = 0; push(goal, 0);
  while (heap.length) {
    const n = pop(); if (done[n]) continue; done[n] = 1;
    const i = n % W, j = (n / W) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const q = nj * W + ni; if (blocked[q] || done[q]) continue;
      if (di && dj && (blocked[j * W + ni] || blocked[nj * W + i])) continue;          // no corner cutting
      const c = g[n] + (di && dj ? 1.4142 : 1);
      if (c < g[q]) { g[q] = c; to[q] = n; push(q, c); }
    }
  }
  const F = { x0, y0, W, H, cell, blocked, done, g, to, goal, ix, iy }; m.set(key, F); return F;
}
// Shortest way across the floor from a to b, pulled tight (each corner kept only where the straight
// line would hit a block). a may stand right beside its own desk. null when there is no way.
export function floorPath(floor, a, b, cell) {
  const F = floorField(floor, b, cell); if (!F) return null;
  const { x0, y0, W, H, blocked, done, to, ix, iy } = F, si = ix(a.x), sj = iy(a.y);
  let s0 = -1, near = Infinity;                                                         // the closest cell that leads to b
  for (let j = Math.max(0, sj - 6); j <= Math.min(H - 1, sj + 6); j++) for (let i = Math.max(0, si - 6); i <= Math.min(W - 1, si + 6); i++) {
    const n = j * W + i; if (!done[n]) continue;
    const dd = Math.hypot(i - si, j - sj); if (dd < near) { near = dd; s0 = n; }
  }
  if (s0 < 0) return null;
  const cells = []; for (let n = s0; n >= 0; n = to[n]) cells.push(n);
  const pt = (n) => ({ x: x0 + ((n % W) + 0.5) * cell, y: y0 + (((n / W) | 0) + 0.5) * cell });
  const clear = (p, q) => {                                                              // straight line p -> q misses every block
    const steps = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / (cell / 2));
    for (let k = 1; k < steps; k++) { const x = p.x + (q.x - p.x) * k / steps, y = p.y + (q.y - p.y) * k / steps; if (blocked[iy(y) * W + ix(x)]) return false; }
    return true;
  };
  const raw = [a, ...(near > 0 ? cells : cells.slice(1)).slice(0, -1).map(pt), b], out = [a];
  for (let k = 1; k < raw.length; k++) {
    if (k === raw.length - 1 || !clear(out[out.length - 1], raw[k + 1])) out.push(raw[k]);
  }
  return out;
}
// The fire run: out of the cubicle into its aisle, then the shortest way across the open floor to
// the walkway in front of the door, through the doorway and off the floor. Falls back to the walk-in
// route backwards when the floor plan has no way through.
function escapeRoute(id, where) {
  const { cur, r } = where, L = st.office.byId[id];
  const off = { x: r.doorIn.x, y: r.doorIn.y + FIRE_OFF * st.sc };
  if (cur.y > r.walkY + 0.5 && Math.hypot(cur.x - r.doorIn.x, cur.y - r.doorIn.y) < 14 * st.sc) {   // already in the doorway
    return { P: polyline([cur, r.doorIn, off]), doorAt: Math.hypot(cur.x - r.doorIn.x, cur.y - r.doorIn.y) };
  }
  try {
    const atDesk = Math.hypot(cur.x - r.seat.x, cur.y - r.seat.y) < 2 * st.sc;
    const start = atDesk ? [cur, ...r.exit] : [cur];                    // step out of the cubicle first
    const gate = { x: r.doorIn.x, y: r.walkY }, cell = st.office.zoom >= 1 ? 4 * st.office.zoom : Math.max(3, Math.round(4 * st.sc));
    const mid = L && floorPath(L.floor, start[start.length - 1], gate, cell);
    if (mid && mid.length >= 2) {
      const pts = [...start, ...mid.slice(1)];
      return { P: polyline([...pts, r.doorIn, off]), doorAt: polyline([...pts, r.doorIn]).total };
    }
  } catch (e) { /* fall back to the aisle route */ }
  return escapeAlong(id, where);
}
// The floor was laid out again during a fire run (someone arrived, the window resized): the old path
// is in old coordinates. Plan the run again from the desk on the new floor plan and carry on the same
// fraction of the way, so the runner never heads for a stale spot.
function refitFire(id, w, now) {
  const f = w.fire; if (f.lounge) { LIFE.refitBurn(id, w, now); return; }
  const L = st.office.byId[id], r = L && route(id);
  if (!L || !r) { w.phase = "gone"; f.end = Math.min(f.end, now); return; }
  const oldTotal = f.path.total || 1, oldV = f.v || fireSpeed(f.doorAt);
  const k = now < f.runT0 ? 0 : clamp01(((now - f.runT0) * oldV) / oldTotal);
  const seat = { x: r.seat.x, y: r.seat.y };
  const { P, doorAt } = escapeRoute(id, { cur: seat, r, back: ahead(r, r.total, true) }), v = fireSpeed(doorAt);
  const runT0 = now < f.runT0 ? f.runT0 : now - (k * P.total) / v;
  Object.assign(f, { at: seat, path: P, doorAt, door: { x: r.doorIn.x, y: r.doorIn.y }, runT0, doorT: runT0 + doorAt / v, end: runT0 + P.total / v, office: st.office, v });
}
// Fired: jump, flail in place, sprint out. Reduced motion: a fade at the desk. w.fire carries the
// timings fx.js draws from (flames, smoke trail, puff and ash at the door, the spinning chair).
export function startFire(id, w, now, calm) {
  w.fired = true; w.report = null; w.resume = false; w.leave = false; w.box = false; w.path = null; w.brk = false; w.cheerT0 = 0;
  const esc = w.phase === "away" ? LIFE.escapeLounge(id, w, now) : null;   // burns in the lounge and runs out of its door
  if (esc && !calm && !still.matches) {
    const v = fireSpeed(esc.doorAt), runT0 = now + FIRE_JUMP + FIRE_FLAIL;
    w.fire = { ...esc, t0: now, runT0, doorT: runT0 + esc.doorAt / v, end: runT0 + esc.path.total / v, project: projectOf(id), office: st.office, v, lounge: true };
    Object.assign(w, { phase: "fire", t0: now, s0: 0, a0: 1, lg: null });
    hook("fireStarted", id, w, now); return;
  }
  if (w.phase === "away") { w.phase = "gone"; w.lg = null; }
  const where = !calm && !still.matches && w.phase !== "gone" && w.phase !== "fadeout" ? whereNow(id, w, now) : null;
  if (!where || where.at.alpha < 0.5) {
    const shown = w.phase !== "gone";
    w.fire = { t0: now, calm: true, project: projectOf(id), end: now + (shown ? FADE : 0) };
    if (shown) Object.assign(w, { phase: "fadeout", t0: now });
    hook("fireStarted", id, w, now); return;
  }
  const { P, doorAt } = escapeRoute(id, where), v = fireSpeed(doorAt), runT0 = now + FIRE_JUMP + FIRE_FLAIL;
  w.fire = { t0: now, at: where.cur, wasSeated: !!where.at.inSeat, facing: where.at.facing || "down", path: P, doorAt, door: { x: where.r.doorIn.x, y: where.r.doorIn.y },
    runT0, doorT: runT0 + doorAt / v, end: runT0 + P.total / v, project: projectOf(id), office: st.office, v };
  Object.assign(w, { phase: "fire", t0: now, s0: 0, a0: 1 });
  hook("fireStarted", id, w, now);
}
// Position of a fire run at time now. fire.stage: "jump" | "flail" | "run"; fire.k: 0..1 within the stage.
export function fireSpot(w, now) {
  const f = w.fire; if (!f || !f.path) return null;
  const t = now - f.t0, sc = st.sc;
  if (t < FIRE_JUMP) { const k = t / FIRE_JUMP; return { x: f.at.x, y: f.at.y - Math.round(Math.sin(Math.PI * k) * 6) * sc, pose: "stand", facing: f.facing, walkT: 0, dip: 0, alpha: 1, inSeat: false, fire: { stage: "jump", k, t } }; }
  if (t < FIRE_JUMP + FIRE_FLAIL) {
    const u = t - FIRE_JUMP, k = u / FIRE_FLAIL, j = Math.round(Math.sin(u * 28) * 1.5);
    return { x: f.at.x + j * sc, y: f.at.y - (Math.floor(u * 9) % 2) * sc, pose: "walk", facing: Math.floor(u / 0.15) % 2 ? "left" : "right", walkT: u * 2.5, dip: 0, alpha: 1, inSeat: false, fire: { stage: "flail", k, t } };
  }
  const u = now - f.runT0, d = u * (f.v || fireSpeed(f.doorAt)), past = d - f.doorAt, off = FIRE_OFF * sc;
  const p = pointAt(f.path, d, false), alpha = past > 0 ? 1 - clamp01(past / off) : 1;
  return { x: Math.round(p.x / sc) * sc, y: Math.round(p.y / sc) * sc, pose: "walk", facing: p.facing, walkT: u * 2.4, dip: 0, alpha, inSeat: false, fire: { stage: "run", k: clamp01(d / f.path.total), t } };
}
// Where the fire run was `ago` seconds before now (for a smoke trail); null before the run started
export function fireTrail(w, now, ago) {
  const f = w.fire; if (!f || !f.path) return null;
  const u = now - ago - f.runT0; if (u < 0) return null;
  return pointAt(f.path, Math.min(f.path.total, u * (f.v || fireSpeed(f.doorAt))), false);
}
// Resumed on the way out of a report (leg B or the fade at the door): turn round where it stands and walk back
function walkBack(id, w, now) {
  const where = whereNow(id, w, now), rr = where && where.rr; if (!rr) return false;
  const pts = [where.cur, ...ahead(rr.B, where.onB || 0, true), ...ahead(rr.A, rr.A.total, true)];
  const P = polyline(pts), r = where.r;
  w.path = { ...P, seat: r.seat, facing: r.facing };
  w.pathDoor = Math.hypot(where.cur.x - r.doorIn.x, where.cur.y - r.doorIn.y) < 12 * st.sc;
  Object.assign(w, { phase: "path", t0: now, resume: false, a0: where.at.alpha });
  return true;
}

// Worker state from a new /events message: new workers walk in (or are seated on the first load),
// finished ones walk out (via the lead office when they report), resumed ones come back; the
// monitor crossfades when the kind changes, edits launch papers. Workers no longer listed are dropped.
// Fired agents (a.fired) do the fire run instead of any exit and never come back; hired newcomers
// (a.hired, arriving after the first load) carry a box in and unpack it.
let figures = new Map();                                             // staff id -> who they were on screen at the last message
export function syncWorkers(now, calm) {
  if (st.office.lounge) seatFinished();                                // zoomed in on one floor: as it was
  const live = new Set();
  for (const [s, id] of st.figures) {                                  // from the break room to a desk (or back as somebody without a run): the same person walks on
    const was = figures.get(s), now1 = workers.get(id), w = was !== id && (!now1 || now1.phase === "in" && now - now1.t0 < 1.5) && workers.get(was);      // the run can show up a moment before we know whose it is
    if (w && w.phase === "away" && w.lg) { workers.delete(was); workers.set(id, w); w.edits = (st.byId[id] || w).edits; }
  }
  figures = st.figures;
  for (const a of [...st.data.agents, ...st.idle]) {
    live.add(a.id); let w = workers.get(a.id); const col = kind(a).color;
    if (!w) {
      // already there on the first load, or arriving finished or fired: no walk
      const seated = st.first || a.state === "done" || a.fired;
      w = { phase: a.state === "done" || a.fired ? "gone" : seated ? "seated" : "gone", t0: now, leave: false, edits: a.edits, from: col, to: col, mixT0: -1, flashT0: -1, fired: !!a.fired, box: false };
      if (a.fired) w.fire = { t0: now, calm: true, project: projectOf(a.id), end: now };
      workers.set(a.id, w);
      if (!a.fired && restsAway(a)) {                                // on a break or finished: seen there at once, or walks in
        w.phase = "away"; LIFE.enterLounge(a.id, w, now, st.first || calm);
      } else if (!seated) {
        if (calm) Object.assign(w, { phase: "fadein", t0: now });
        else { startIn(a.id, w, now); if (a.hired) { w.box = true; hook("hireStarted", a.id, w, now); } }
      }
    }
    if (col !== w.to) Object.assign(w, { from: screenColor(w, now), to: col, mixT0: now, flashT0: now });
    if (a.edits > w.edits && w.phase !== "away") launchPapers(a.id, a.edits - w.edits, now);
    w.edits = a.edits;
    if (a.fired || w.fired) { if (!w.fired || !w.fire) startFire(a.id, w, now, calm); continue; }   // fired: never resumes, never reports
    if (syncAway(a, w, now, calm)) continue;
    if (a.state === "done") {
      if (w.phase === "seated" || w.phase === "fadein") startOut(a.id, w, now);
      else if (w.phase === "in" || w.phase === "back" || w.phase === "path" || w.phase === "visit") w.leave = true;   // finishes the walk in, then turns round
      else if (w.phase === "report") w.resume = false;
    } else {
      w.leave = false; w.report = null;                    // resumed: never walk out
      if (w.phase === "report") {
        const rr = reportRoute(a.id);
        if (!calm && rr && now - w.t0 >= reportTimes(rr).h1 && walkBack(a.id, w, now)) { /* already past the hand-over: reverse in place */ }
        else w.resume = true;                              // hands the folder in, then walks back to the desk
      }
      else if (w.phase === "out" && w.d0 == null && now - w.t0 < DIP + RISE) Object.assign(w, { phase: "seated" });
      else if (w.phase === "out" && !calm) { const o = outState(a.id, w, now); startIn(a.id, w, now, o.s, o.alpha); }   // turn round where it stands
      else if (w.phase === "fadeout") Object.assign(w, { phase: "fadein", t0: now - FADE * (1 - clamp01((now - w.t0) / FADE)) });   // fade back from the current alpha
      else if (w.phase === "gone" || w.phase === "out") calm ? Object.assign(w, { phase: "fadein", t0: now }) : startIn(a.id, w, now);
    }
  }
  for (const id of workers.keys()) if (!live.has(id)) workers.delete(id);
}

// ---------- breaks: the walk out of and back into the office (life.js has the lounge) ----------
const restsAway = (a) => (a.state === "done" ? resting(a) : !!(a.break && a.break.state === "on"));
// true when this message is handled here: the worker is, or goes, or stays away
function syncAway(a, w, now, calm) {
  const want = restsAway(a), id = a.id;
  if (w.phase === "away") { want ? LIFE.stayInLounge(id, w, now) : LIFE.leaveLounge(id, w, now, a.state === "done" ? "gone" : "desk"); return true; }
  if (!want) { w.brk = false; return false; }
  w.brk = true; w.leave = false;
  if (w.phase === "seated" || w.phase === "fadein") startOut(id, w, now);
  else if (w.phase === "in" && !w.box && !calm) {                      // turns round on the way in
    const r = route(id), s0 = r && startAt(r, w), T = r && inTimes(r, w), t = now - w.t0, d = r && s0 + (t > T.walk0 ? distIn(r.total - s0, t - T.walk0) : 0);
    Object.assign(w, { phase: "out", t0: now, d0: r && d < r.total - 1 ? d : null });
  } else if (w.phase === "in" || w.phase === "back" || w.phase === "path" || w.phase === "visit") w.leave = true;
  else if (w.phase === "report") w.resume = a.state !== "done";          // hands its folder in first; finished: straight on to the lounge
  else if (w.phase === "gone") { w.brk = false; w.phase = "away"; LIFE.enterLounge(id, w, now, calm); }
  return true;
}

// Switching to reduced motion: walkers jump to where they are going, papers vanish, doors shut
export function calmDown() {
  for (const [id, w] of workers) {
    if (w.brk && (w.phase === "out" || w.leave)) { w.brk = false; w.phase = "away"; LIFE.enterLounge(id, w, 0, true); }
    else if (w.phase === "in" || w.phase === "back" || w.phase === "path" || w.phase === "visit") w.phase = w.leave ? "gone" : "seated";
    else if (w.phase === "fire") { w.phase = "gone"; if (w.fire) w.fire.calm = true; }
    else if (w.phase === "out") w.phase = "gone";
    else if (w.phase === "report") w.phase = w.resume ? "seated" : "gone";
    w.report = null; w.resume = false; w.box = false; w.path = null;
  }
  papers.length = 0; flights.length = 0;
  for (const fx of floorFx.values()) { fx.openSince = -1; fx.need = false; fx.drawers = []; }
}
