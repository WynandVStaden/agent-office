// Interactions on screen: where a link ends (an agent's desk or its lead's), new links from the
// server (each animates once), the fading link lines, and folders, papers and envelopes in flight.
import * as S from "./sprites.js";
import { st, ctx, still, workers, linkLog, flights, names, clamp01, easeOutCubic, clock, isLead } from "./state.js";
import { FLY, route, inTimes, startOut, startVisit, spot, reportRoute, leadDeskAt } from "./motion.js";
import { loungeAt, loungeWorkers } from "./life.js";

// How long each kind's line stays (it fades over 6 s), how long its label chip shows, the "Show
// links" window, and caps. Lines past MAX_GLOW at once are drawn without the cached glow.
export const LINE_T = { file: 6, message: 6, assign: 6, report: 6, fired: 6, hired: 6 }, CHIP_T = 2, KEEP_T = 60, MAX_FLIGHTS = 24, MAX_LINKLOG = 200, MAX_GLOW = 24;
// Fallbacks (legend and lines) when sprites.js has no LINK_COLOR: same hues, assign and report apart
export const LINK_COLOR = { assign: "#ff7a1a", report: "#2ee6b0", file: "#c8f560", message: "#6f8dff", fired: "#ff3d4f", hired: "#d65cff" };
const LINK_LABEL = { assign: "new task", report: "report", file: "file", message: "message", fired: "fired", hired: "hired" };
const ITEM_KIND = { folder: "assign", paper: "file", envelope: "message" };
let seenLinks = new Set();   // link ids already handled, so each animates once

export function linkColor(k) { const c = S.LINK_COLOR && S.LINK_COLOR[k]; return typeof c === "string" ? c : LINK_COLOR[k] || "#9fb4c8"; }
// The words on a link's chip: the file name for a file link, else the kind
export function linkLabel(l) {
  if (!l) return "";
  if (l.kind === "file" && l.file) return String(l.file);
  const w = S.LINK_LABEL && S.LINK_LABEL[l.kind];
  return typeof w === "string" ? w : LINK_LABEL[l.kind] || String(l.kind || "link");
}
// Flight time for a distance in CSS px: a little slower than before, so the eye can follow it
export function flyDur(dist) { return Math.max(FLY, Math.min(1.6, 0.55 + dist / 600)); }

// The floor drawing this lead's office: the one whose floor.lead it is, preferring `near` (the other
// end of a link), else any floor holding one of its agents (then it has no office there: its door)
export function leadFloor(id, near) {
  let hit = null;
  for (const f of st.office.floors) if (f.lead && f.lead.id === id) { if (f === near) return { f, office: true }; hit = hit || f; }
  if (hit) return { f: hit, office: true };
  if (near && st.data.agents.some((a) => a.lead === id && st.office.byId[a.id] && st.office.byId[a.id].floor === near)) return { f: near, office: false };
  for (const a of st.data.agents) if (a.lead === id && st.office.byId[a.id]) return { f: st.office.byId[a.id].floor, office: false };
  return null;
}
// Where a link ends on screen: an agent's desk top, or its lead's desk (or floor door), with the floor
export function endpoint(id, near) {
  if (isLead(id)) {
    const lf = leadFloor(id, near); if (!lf) return null;
    if (lf.office) { const p = leadDeskAt(lf.f.lead); return { x: p.x, y: p.y, floor: lf.f }; }
    return { x: lf.f.door.x, y: lf.f.door.y - 6 * st.sc, floor: lf.f };
  }
  const g = loungeAt(id, clock());                                          // on a break
  if (g) return { x: g.x, y: g.y - 20 * st.sc, floor: st.office.lounge };
  const L = st.office.byId[id]; if (!L || !L.floor) return null;
  return { x: L.desk.x + L.desk.w / 2, y: L.desk.y + L.desk.h * 0.45, floor: L.floor };
}
// Both ends of a link on screen. "user" (the person: fired/hired) has no desk: their end is the door
// of the other end's floor.
export function linkEnds(l) {
  if (l.from === "user" && l.kind === "message") return null;             // its envelope comes from the prompt bar (mail.js)
  let a = endpoint(l.from), b = endpoint(l.to, a && a.floor);
  if (!a && l.from === "user" && b && b.floor && b.floor.door) a = { x: b.floor.door.x, y: b.floor.door.y - 6 * st.sc, floor: b.floor };
  return a && b ? [a, b] : null;
}
// kind (optional): the link kind, for the flight's glow and trail colour
export function fly(item, from, to, t0, at, kind) {
  if (still.matches || flights.length >= MAX_FLIGHTS) return;
  const a = at || endpoint(from), b = a && endpoint(to, a.floor); if (!a || !b) return;
  const dur = flyDur(Math.hypot(b.x - a.x, b.y - a.y));
  flights.push({ item, from, to, t0, dur, at: at || null, kind: kind || ITEM_KIND[item] || "file" });
}
// New links from the server: each animates once; on the first load they only become feed rows
export function ingestLinks(now) {
  for (const l of Array.isArray(st.data.links) ? st.data.links : []) {
    if (!l || l.id == null || seenLinks.has(l.id)) continue;
    seenLinks.add(l.id);
    for (const id of [l.from, l.to]) if (!isLead(id) && st.byId[id]) names.set(id, st.byId[id].name);
    const e = { link: l, seenAt: now, lineT0: st.first ? -1e9 : now };
    linkLog.push(e);
    if (!st.first) animateLink(e, now);
  }
  if (linkLog.length > MAX_LINKLOG) linkLog.splice(0, linkLog.length - MAX_LINKLOG);
  if (seenLinks.size > 4 * MAX_LINKLOG) seenLinks = new Set([...linkLog.map((e) => e.link.id), ...(st.data.links || []).map((l) => l && l.id)]);
}
export function animateLink(e, now) {
  const l = e.link; if (still.matches) return;              // reduced motion: the line and the feed row only
  if (l.kind === "assign") {
    // the folder lands on the desk as the new worker sits down
    const w = workers.get(l.to), r = route(l.to), a = endpoint(l.from), b = a && endpoint(l.to, a.floor);
    const dur = a && b ? flyDur(Math.hypot(b.x - a.x, b.y - a.y)) : FLY;
    const t0 = w && r && w.phase === "in" ? Math.max(now, w.t0 + inTimes(r, w).end - dur) : now;
    e.lineT0 = t0; fly("folder", l.from, l.to, t0, null, "assign");
  } else if (l.kind === "file") { if (!startVisit(l.from, l.to, now)) fly("paper", l.from, l.to, now, null, "file"); }   // walks over with it now and then
  else if (l.kind === "message") fly("envelope", l.from, l.to, now, null, "message");
  else if (l.kind === "report") {
    const w = workers.get(l.from);
    if (w && ((w.phase === "out" && now - w.t0 < 0.05) || (w.phase === "in" && w.leave) || ((w.phase === "back" || w.phase === "visit" || w.phase === "path") && w.leave))) {
      w.report = l;                                          // walks to the lead office before leaving
      if (w.phase === "out") startOut(l.from, w, w.t0);
    } else {
      const at = w && spot(l.from, w, now);
      fly("folder", l.from, l.to, now, at && !at.inSeat ? { x: at.x, y: at.y - 4 * st.sc, floor: (st.office.byId[l.from] || {}).floor } : null, "report");
    }
  }
}
// Fading line age 0..1 for a logged link, or -1 when it is not shown now
export function lineAge(e, now) {
  let k = (now - e.lineT0) / (LINE_T[e.link.kind] || 2);
  if (!(k >= 0 && k < 1)) k = -1;
  if (st.showLinks) {
    const age = (Date.now() - st.offset - (e.link.t || 0)) / 1000 / KEEP_T;
    if (age >= 0 && age < 1 && (k < 0 || age < k)) k = age;
  }
  return k;
}
// Label chips waiting to be drawn this frame (drawLinks collects them; drawLinkChips draws them
// after the vignette when app.js calls it, else drawLinks draws them itself)
const chips = [];
let chipsLater = false;
function chipAlpha(e, now) {
  const c = now - e.lineT0;
  if (!(c >= 0 && c < CHIP_T)) return 0;
  return still.matches ? 1 : Math.min(1, c / 0.2, (CHIP_T - c) / 0.4);
}
export function drawLinks(now, calm) {
  chips.length = 0;
  const shown = [];
  for (const e of linkLog) { const k = lineAge(e, now); if (k >= 0) shown.push([e, k]); }
  const cheapUpTo = shown.length - MAX_GLOW;                    // the oldest ones lose the glow
  shown.forEach(([e, k], i) => {
    const ends = linkEnds(e.link); if (!ends) return;
    const [a, b] = ends, color = linkColor(e.link.kind);
    const o = { still: calm || still.matches, cross: a.floor !== b.floor, color, t: now, cheap: i < cheapUpTo };
    let mid = null;
    if (typeof S.drawLink === "function") mid = S.drawLink(ctx, a.x, a.y, b.x, b.y, e.link.kind, k, o);
    else {                                                   // plain fallback: a dashed line
      ctx.save(); ctx.globalAlpha = 0.85 * (1 - k); ctx.strokeStyle = color; ctx.lineWidth = Math.max(2, 2 * st.sc);
      ctx.setLineDash([4 * st.sc, 3 * st.sc]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore();
    }
    const ca = chipAlpha(e, now);
    if (ca > 0) {
      const m = mid && Number.isFinite(mid.x) ? mid : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      chips.push({ e, now, x: m.x, y: m.y - 6 * st.sc, text: linkLabel(e.link), color, alpha: ca });
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  });
  if (!chipsLater) drawChips();
}
// Draw this frame's link label chips. app.js may call it after the vignette and labels so the chips
// are never dimmed; once it has been called, drawLinks stops drawing them itself.
export function drawLinkChips() { chipsLater = true; drawChips(); }
// The people on screen as boxes (head to feet, or to the desk when seated), leads included
function peopleBoxes(now) {
  const out = [], z0 = st.office.zoom || st.sc || 1, calm = still.matches;
  const add = (x, y, desk, a, o) => {
    let b = null; try { b = typeof S.workerBox === "function" ? S.workerBox(ctx, x, y, desk, a, now, o) : null; } catch (e) { /* estimate */ }
    const z = (b && b.z) || z0, hx = b && b.head ? b.head.x : x, top = b && b.top != null ? b.top : y - 40 * z;
    out.push({ x: hx - 17 * z, y: top - 2 * z, w: 34 * z, h: Math.max(26 * z, y - top) });
  };
  for (const [id, w] of workers) {
    const L = st.office.byId[id];
    if (L && L.floor && w.fired) out.push({ x: L.desk.x + L.desk.w * 0.2, y: L.desk.y + L.desk.h * 0.3, w: L.desk.w * 0.6, h: L.desk.h * 0.4 });   // its FIRED note
    const at = L && spot(id, w, now); if (!at || at.alpha < 0.3) continue;
    add(at.x, at.y, L.desk, st.byId[id] || { id }, { pose: at.pose, facing: at.facing, walkT: at.walkT, dip: at.dip, still: calm, empty: !at.inSeat, fire: at.fire, box: at.box, carry: at.carry });
  }
  for (const p of loungeWorkers(now)) out.push({ x: p.x - 17 * z0, y: p.top - 2 * z0, w: 34 * z0, h: p.y - p.top });
  for (const f of st.office.floors) out.push({ x: f.x, y: f.y, w: Math.min(f.w, 200), h: f.head || 40 });   // the project's name sign
  for (const f of st.office.floors) if (f.lead && f.lead.seatX != null) out.push({ x: f.lead.seatX - 17 * z0, y: f.lead.seatY - 42 * z0, w: 34 * z0, h: 42 * z0 });
  return out;
}
function drawChips() {
  if (!chips.length || typeof S.drawLinkChip !== "function") { chips.length = 0; return; }
  const size = document.body && document.body.classList.contains("big") ? 22 : 18;
  // keep chips off name plates, section signs, people and each other: the nearest free spot round the
  // curve's middle. A chip keeps its spot until something moves into it, so it does not jitter.
  const taken = [...(Array.isArray(st.labelBoxes) ? st.labelBoxes : []), ...peopleBoxes(chips[0].now)];
  const d = Math.max(1, ctx.getTransform().a), W = ctx.canvas.width / d, H = ctx.canvas.height / d;
  const hits = (b) => { let n = 0; for (const o of taken) if (b.x < o.x + o.w && o.x < b.x + b.w && b.y < o.y + o.h && o.y < b.y + b.h) n++; return n; };
  for (const c of chips) {
    const w = Math.min(260, c.text.length * size * 0.6 + 34), h = size + 12, step = h + 4;
    let best = null;
    const spots = [[0, 0]];
    for (let j = -5; j <= 5; j++) for (let i = -3; i <= 3; i++) if (i || j) spots.push([i * w * 0.4, j * step * 0.6]);
    spots.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]));
    if (c.e.chipAt) spots.unshift(c.e.chipAt);
    for (const [dx, dy] of spots) {
      const b = { x: c.x + dx - w / 2, y: c.y + dy - h / 2, w, h }, n = hits(b) + (b.x < 2 || b.y < 2 || b.x + w > W - 2 || b.y + h > H - 2 ? 2 : 0);
      if (!best || n < best.n) best = { n, dx, dy, b };
      if (!n) break;
    }
    c.e.chipAt = [best.dx, best.dy];
    taken.push(best.b);
    S.drawLinkChip(ctx, c.x + best.dx, c.y + best.dy, c.text, c.color, c.alpha, { size });
  }
  chips.length = 0;
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
}
// o (optional): { size } grows the item (whole device pixels, see sprites/effects.js)
export function drawItem(item, x, y, angle, scale, o) {
  x = Math.round(x / st.sc) * st.sc; y = Math.round(y / st.sc) * st.sc;
  const f = item === "folder" ? S.drawFolder : item === "envelope" ? S.drawEnvelope : null;
  if (typeof f === "function") f(ctx, x, y, angle, scale, o); else S.drawPaper(ctx, x, y, angle, scale, o);
}
const FLIGHT_SIZE = 1.6;
export function drawFlights(now) {
  for (const fl of flights) {
    const k = (now - fl.t0) / fl.dur; if (k < 0 || k >= 1) continue;
    const a = fl.at || endpoint(fl.from), b0 = a && endpoint(fl.to, a.floor); if (!a || !b0) continue;
    let b = b0, alpha = 1;
    if (a.floor && b0.floor && a.floor !== b0.floor) {         // another floor: fly to this floor's edge and fade
      const f = a.floor, m = 6 * st.sc;
      b = { x: Math.max(f.x + m, Math.min(f.x + f.w - m, b0.x)), y: Math.max(f.y + m, Math.min(f.y + f.h - m, b0.y)) };
      alpha = 1 - clamp01((k - 0.55) / 0.45);
    }
    const top = a.floor ? a.floor.y + 8 : -1e9;
    const mx = (a.x + b.x) / 2, my = Math.max(top, (a.y + b.y) / 2 - Math.max(24, 0.35 * Math.hypot(b.x - a.x, b.y - a.y)));
    const at = (kk) => { const e = easeOutCubic(clamp01(kk)), u = 1 - e; return [u * u * a.x + 2 * u * e * mx + e * e * b.x, u * u * a.y + 2 * u * e * my + e * e * b.y]; };
    const e = easeOutCubic(k), [x, y] = at(k);
    // glow under the item and a short dotted trail behind it, in its link colour
    if (typeof S.drawFlightFx === "function") {
      const trail = [];
      for (let i = 1; i <= 5; i++) { const kk = k - i * 0.035; if (kk <= 0) break; const p = at(kk); trail.push([p[0], p[1], 1 - i / 6]); }
      S.drawFlightFx(ctx, x, y, trail, linkColor(fl.kind), alpha);
    }
    // paper spins (1.25 turns, as an edit's paper); a folder or envelope only tilts along its path
    const ang = fl.item === "paper" ? e * 1.25 * Math.PI * 2 : Math.sin(k * Math.PI) * (b.x >= a.x ? 0.35 : -0.35);
    ctx.globalAlpha = alpha; drawItem(fl.item, x, y, ang, 1 - 0.1 * e, { size: FLIGHT_SIZE }); ctx.globalAlpha = 1;
  }
}
// Folders carried by reporting workers, and the hop from their hand onto the lead's desk
export function drawCarried(spots) {
  for (const [id, at] of spots) {
    if (at.carry && S.WORKER_CARRY_FRAMES === true && typeof S.blenderReady === "function" && S.blenderReady()) continue;   // the worker's own frames hold the folder
    if (at.carry) drawItem("folder", at.x + (at.facing === "left" ? -5 : 5) * st.sc, at.y + 1 * st.sc, 0, 0.85);
    else if (at.hand != null) {
      const rr = reportRoute(id); if (!rr) continue;
      const k = easeOutCubic(clamp01(at.hand)), x0 = at.x, y0 = at.y - 2 * st.sc, x1 = rr.desk.x, y1 = rr.desk.y;
      const x = x0 + (x1 - x0) * k, y = y0 + (y1 - y0) * k - Math.sin(Math.PI * k) * 12 * st.sc;
      drawItem("folder", x, y, (1 - k) * 0.3, 0.85);
    }
  }
}
