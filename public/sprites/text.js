// Text on canvas: the project plaque, section signs, the LEAD plate, name plates and speech bubbles,
// with their measurement caches.
import { DEPTS, STATE_COLOR } from "../kinds.js";
import * as P from "../pixels.js";
import { FONT, M, artScale, clamp, cubeOf, deskInfo, deskInfos, dprOf, fitText, geo, leadDoor, measurer, snap, unit } from "./base.js";

// Project name on a dark plate on the back wall: bold, 18px at least (up to 22px when the wall is
// tall enough). It may hang below the wall face onto the header band rather than shrink.
export function drawProjectPlaque(ctx, f, px, py, hAvail, d, u, windows) {
  const label = f.project || "Office";
  const fs0 = clamp(Math.floor(hAvail) - 10, 18, 22);
  // keep it clear of the first window, but never narrower than the layout's plate box
  const firstWin = windows.length ? Math.min(...windows.map((wi) => wi.x)) : f.x + f.w * 0.5;
  const padL = 12, padR = 12;
  const maxW = Math.max(120, firstWin - px - 14, f.plate ? f.plate.w : 0) - padL - padR;
  const t = fitText(label, maxW, fs0, 18, 700, 8);
  const ph = Math.round(t.size + 10), pw = Math.round(padL + t.width + padR);
  const y = snap(py + Math.max(0, (hAvail - ph) / 2), d), x = snap(px, d);
  ctx.fillStyle = P.C.ink; ctx.fillRect(x - 2, y - 2, pw + 4, ph + 4);
  ctx.fillStyle = P.C.plate; ctx.fillRect(x, y, pw, ph);
  ctx.fillStyle = P.C.wallHi; ctx.fillRect(x, y, pw, Math.max(1, 2 / d));
  ctx.font = `700 ${t.size}px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "left";
  ctx.fillStyle = P.C.text; ctx.fillText(t.text, x + padL, y + ph / 2 + 1);
}

// Split a label into two lines at the space that best balances them, at the largest size from max
// down to min where both lines fit; past min, each line keeps at least 6 characters before "…".
const wrapCache = P.lru(200);
export function wrap2(label, maxW, max, min) {
  const key = label + "|" + Math.round(maxW) + "|" + max + "|" + min;
  let r = wrapCache.get(key);
  if (r) return r;
  const g = measurer(), words = label.split(" ");
  const splits = [];
  for (let i = 1; i < words.length; i++) splits.push([words.slice(0, i).join(" "), words.slice(i).join(" ")]);
  if (!splits.length) { const h = Math.ceil(label.length / 2); splits.push([label.slice(0, h) + "-", label.slice(h)]); }
  for (let fs = max; fs >= min && !r; fs--) {
    g.font = `700 ${fs}px ${FONT}`;
    let best = null, bw = Infinity;
    for (const sp of splits) { const w = Math.max(g.measureText(sp[0]).width, g.measureText(sp[1]).width); if (w < bw) { bw = w; best = sp; } }
    if (bw <= maxW) r = { size: fs, lines: best.map((l) => ({ text: l, width: g.measureText(l).width })) };
  }
  if (!r) {
    g.font = `700 ${min}px ${FONT}`;
    let best = splits[0], bw = Infinity;
    for (const sp of splits) { const w = Math.max(g.measureText(sp[0]).width, g.measureText(sp[1]).width); if (w < bw) { bw = w; best = sp; } }
    r = { size: min, lines: best.map((l) => fitText(l, maxW, min, min, 700, 6)) };
  }
  wrapCache.set(key, r);
  return r;
}

// Hanging sign in the section's label band: one quiet slate plate for every section (the same family
// as the project plaque and the LEAD sign), light bold text (18px, down to 14px) and a small
// one-tone department icon. When one line does not fit it wraps to two lines in a taller plate; it
// is never cut to a stub (at least 6 characters before "…"). Returns the sign's box in CSS px.
const SIGN = { face: "#2b3645", hi: "#46566b", lo: "#1c2430", text: "#e6ebf1", icon: "#9fb0c2", rod: "#4f5d70" };
export function drawSign(ctx, s, d, u, right = s.x + s.w) {
  plateSides(s);
  const dept = DEPTS[s.dept] ? s.dept : "general", label = String(s.label || DEPTS[dept].label);
  const st = SIGN;
  const MAX = 18, padR = 9;
  let MIN = 18;   // readable in a headset: wrap to two lines at 18px before ever going smaller
  // icon: 7x7 at a whole number of device px per icon pixel, with a 1-icon-px margin
  const ip = Math.max(2, Math.min(Math.round(Math.max(1.5, u) * d), Math.floor((20 * d) / 9))) / d, iconW = 9 * ip;
  const room = Math.max(60, right - (s.x + 4) - 2);              // plaque width available
  let icon, padL, size, lines;
  const one = (pl) => fitText(label, room - pl - padR, MAX, MIN);
  for (const min of [18, 14]) {
    MIN = min; icon = true; padL = 6 + iconW + 7;
    let t = one(padL);
    if (t.text === label) { size = t.size; lines = [t]; }
    else {
      // too narrow: drop the icon first, then wrap to two lines
      t = one(9);
      if (t.text === label) { icon = false; padL = 9; size = t.size; lines = [t]; }
      else {
        let w = wrap2(label, room - padL - padR, MAX, MIN);
        if (w.lines.some((l) => l.text.endsWith("…"))) { icon = false; padL = 9; w = wrap2(label, room - padL - padR, MAX, MIN); }
        size = w.size; lines = w.lines;
      }
    }
    if (!lines.some((l) => l.text.endsWith("…"))) break;   // fits at 18px: done; else allow 14px
  }
  const lh = size + 4, line = Math.max(1, 2 / d);
  const ph = lines.length === 1 ? Math.max(Math.min(26, Math.round(size + 8)), Math.ceil(iconW + 4)) : Math.round(lines.length * lh + 6);
  const pw = Math.round(padL + Math.max(...lines.map((l) => l.width)) + padR);
  const x = snap(s.x + 4, d), y = snap(s.y + 2, d);
  // hangers: two short rods up to the ceiling track
  ctx.fillStyle = P.C.ink; for (const hx of [x + 8, x + pw - 10]) ctx.fillRect(snap(hx, d), snap(y - 6, d), 2 * line + 2 / d, 7);
  ctx.fillStyle = st.rod; for (const hx of [x + 8, x + pw - 10]) ctx.fillRect(snap(hx, d) + 1 / d, snap(y - 6, d), 2 * line, 6);
  // plate: ink outline, face, a light top and a dark bottom edge
  ctx.fillStyle = P.C.ink; ctx.fillRect(x - line, y - line, pw + 2 * line, ph + 2 * line);
  ctx.fillStyle = st.face; ctx.fillRect(x, y, pw, ph);
  ctx.fillStyle = st.hi; ctx.fillRect(x, y, pw, line);
  ctx.fillStyle = st.lo; ctx.fillRect(x, y + ph - line, pw, line);
  if (icon) {
    const ix = snap(x + 6, d), iy = snap(y + (ph - iconW) / 2, d);
    const cv = P.deptIcon(s.icon || DEPTS[dept].icon || dept, st.icon, Math.round(ip * d));
    ctx.drawImage(cv, ix + ip, iy + ip, cv.width / d, cv.height / d);
  }
  ctx.font = `700 ${size}px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillStyle = st.text;
  if (lines.length === 1) ctx.fillText(lines[0].text, x + padL, y + ph / 2 + 1);
  else lines.forEach((l, i) => ctx.fillText(l.text, x + padL, y + 3 + lh / 2 + i * lh + 1));
  signBoxes.set(s, { x: x - line, y: y - line, w: pw + 2 * line, h: ph + 2 * line });
  return { x: x - 2, y: y - 6, w: pw + 4, h: ph + 8 };
}
// A light edge round a section's sign, over the static layer: the pointer is on its room, or it is picked
const signBoxes = new WeakMap();
export const signBox = (s) => signBoxes.get(s) || s.sign || null;
export function drawSignEdge(ctx, s, pick, k = 1) {
  const b = signBox(s); if (!b) return;
  ctx.save(); ctx.globalAlpha = k; ctx.strokeStyle = pick ? "#ffffff" : "#b9cade"; ctx.lineWidth = 2; ctx.strokeRect(b.x, b.y, b.w, b.h); ctx.restore();
}

// Free room beside each desk of a section for its name plate (CSS px), kept in deskInfo(desk):
// left/right are 0 where a neighbouring desk is, else up to the section edge (and 6 px into the
// gap), and on the right never over the furniture column. drawPlate shifts a plate that is wider
// than its desk into that room instead of over the neighbour's plate. Worked out with the static
// layer (drawSign runs once per section there).
function plateSides(s) {
  const desks = s.desks || [];
  for (const dk of desks) {
    let ln = false, rn = false;
    for (const o of desks) {
      if (o === dk || Math.abs(o.y - dk.y) >= 2) continue;
      if (Math.abs(o.x + o.w - dk.x) < 2) ln = true;
      if (Math.abs(dk.x + dk.w - o.x) < 2) rn = true;
    }
    let right = rn ? 0 : Math.max(0, s.x + s.w + 6 - (dk.x + dk.w));
    const pr = (s.props || []).find((p) => p.y < dk.y + dk.h + 40 && p.y + p.h > dk.y - 10 && p.x >= dk.x + dk.w);
    if (pr) right = Math.max(0, Math.min(right, pr.x - (dk.x + dk.w) - 2));
    const i = deskInfo(dk); i.left = ln ? 0 : Math.max(0, dk.x - s.x + 6); i.right = right;
  }
}

// "LEAD" nameplate just above the office's top glass wall (real text, 18px bold, the
// section signs' style), so a worker handing in a report at the glass door, or the lead at the desk, never covers it
export function drawLeadPlate(ctx, f, d, u) {
  const L = f.lead, door = leadDoor(f), label = "LEAD", fs = 18;
  const g = measurer(); g.font = `700 ${fs}px ${FONT}`;
  const tw = g.measureText(label).width, pw = Math.round(tw + 30), ph = 24;
  let cx = L.x + L.w / 2;
  if (door && door.side !== "bottom") { const half = pw / 2 + 4; if (Math.abs(cx - door.x) < half + 7 * u) cx = door.side === "left" ? door.x + 7 * u + half : door.x - 7 * u - half; }
  cx = clamp(cx, L.x + pw / 2 + 2, Math.max(L.x + pw / 2 + 2, L.x + L.w - pw / 2 - 2));   // on the office's own wall
  // bottom of the ink border one px above the glass; never above the floor's header band
  const y = snap(Math.max(f.y != null ? f.y + 2 : -Infinity, L.y - (L.desk && L.desk.anchor && L.wallH ? L.wallH + 2 : ph + 3)), d), x = snap(cx - pw / 2, d);
  // bottom-row name plates of the desks above stay clear of it
  for (const s of f.sections || []) for (const dk of s.desks || []) {
    if (dk.facing === "up" && dk.x < x + pw + 2 && dk.x + dk.w > x - 2 && dk.y + dk.h <= y + 2) deskInfo(dk).leadSign = y - 2;
  }
  ctx.fillStyle = P.C.ink; ctx.fillRect(x - 2, y - 2, pw + 4, ph + 4);
  ctx.fillStyle = SIGN.face; ctx.fillRect(x, y, pw, ph);
  ctx.fillStyle = SIGN.hi; ctx.fillRect(x, y, pw, Math.max(1, 2 / d));
  const ic = P.deptIcon("lead", SIGN.icon, Math.max(1, Math.round(2 * d * Math.min(1, u / 2))));
  ctx.drawImage(ic, x + 6, snap(y + ph / 2 - ic.height / d / 2, d), ic.width / d, ic.height / d);
  ctx.font = `700 ${fs}px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillStyle = SIGN.text;
  ctx.fillText(label, x + 8 + ic.width / d + 4, y + ph / 2 + 1);
}

// ------------------------------------------------------------------------------------------------
// Name plate, drawn after the workers. Pre-rendered per (name, width, size, state, selection, dpr).
// Bold text, at least 18px when the art is drawn at 2x or more and 14px at 1x (readable streamed to
// a headset). When a name does not fit the plate room (o.maxW from app.js, else the desk) it is cut,
// but never to fewer than 5 characters before "…": the plate grows instead. o.plateH (optional, the
// layout's plate height) caps the size, never below the minimum.

const plateCache = P.lru(400);
let chairH = 0;
// The plate itself: { cv, w, h }
function plate(agent, maxW, fs, fsMin, o, d) {
  const state = agent.state, edge = o.selected ? "#ffffff" : o.hover ? "#cfe7e2" : state === "done" ? STATE_COLOR.done : state === "quiet" ? STATE_COLOR.quiet : P.C.wallHi;
  const key = (agent.name || "agent") + "|" + Math.round(maxW) + "|" + fs + "|" + edge + "|" + state + "|" + d, was = plateCache.get(key); if (was) return was;
  const t = fitText(agent.name || "agent", maxW - 8, fs, fsMin, 700, 5);
  const w = Math.ceil(t.width + 8), h = t.size + 6, b = Math.max(2, Math.round(d * 1.5)) / d;
  const cv = document.createElement("canvas"); cv.width = Math.ceil(w * d); cv.height = Math.ceil(h * d);
  const g = cv.getContext("2d"); g.scale(d, d);
  g.fillStyle = P.C.ink; g.fillRect(0, 0, w, h);
  g.fillStyle = P.rgba(P.C.plate, 0.92); g.fillRect(b, b, w - 2 * b, h - 2 * b);
  g.fillStyle = edge; g.fillRect(0, h - b, w, b);                                  // state edge along the bottom
  if (o.selected || o.hover) { g.fillRect(0, 0, w, b); g.fillRect(0, 0, b, h); g.fillRect(w - b, 0, b, h); }
  g.font = `700 ${t.size}px ${FONT}`; g.textBaseline = "middle"; g.textAlign = "center";
  g.fillStyle = state === "done" ? P.C.muted : P.C.text; g.fillText(t.text, w / 2, h / 2 + 0.5);
  return plateCache.set(key, { cv, w, h });
}

// Name tags of people away from a desk (the lounge): under the feet, or a line or two lower when a
// neighbour's tag or somebody's body is there; no tag when there is no room at all, unless it is picked or
// under the pointer. people: [{ agent, x, y, top, selected, hover }], in CSS px. o.passing: people on their
// way past, in the same shape; a tag fades out while one of them walks over it.
export function drawTags(ctx, people, zoom = 1, o = {}) {
  const d = dprOf(ctx, o), fs = zoom >= 2 ? 18 : 15, taken = people.map((p) => ({ of: p, x: p.x - 11 * zoom, y: p.top + 8 * zoom, w: 22 * zoom, h: p.y - p.top - 6 * zoom }));
  const rank = (p) => (p.selected || p.hover ? 0 : 1);
  for (const p of [...people].sort((a, b) => rank(a) - rank(b) || a.x - b.x)) {
    const pl = plate(p.agent, 120 * zoom, fs, 15, p, d), cw = ctx.canvas.width / d, x = clamp(p.x - pl.w / 2, 2, cw - pl.w - 2);
    const clear = (b) => !taken.some((t) => t.of !== p && t.x < b.x + b.w && b.x < t.x + t.w && t.y < b.y + b.h && b.y < t.y + t.h);
    const at = [0, 1, 2].map((i) => ({ x, y: p.y + 5 * zoom + i * (pl.h + 2), w: pl.w, h: pl.h })), b = at.find(clear) || (rank(p) ? null : at[0]);
    if (!b) continue;
    taken.push(b);
    const over = Math.max(0, ...(o.passing || []).map((q) => Math.min(q.x + 13 * zoom - b.x, b.x + b.w - q.x + 13 * zoom, q.y - b.y, b.y + b.h - q.top)));
    ctx.globalAlpha = clamp(1 - over / 6, 0, 1);
    if (over < 6) ctx.drawImage(pl.cv, snap(b.x, d), snap(b.y, d), pl.cv.width / d, pl.cv.height / d);
    ctx.globalAlpha = 1;
  }
}
export function drawPlate(ctx, desk, agent, o = {}) {
  if (!agent) return;
  desk = cubeOf(desk, agent);
  const d = dprOf(ctx, o), big = artScale(desk) >= 2, fsMin = big ? 18 : 14;
  let fs = big ? clamp(Math.round(desk.w * 0.22), 18, 22) : clamp(Math.round(desk.w * 0.3), 14, 16);
  if (o.plateH > 0) fs = Math.max(fsMin, Math.min(fs, Math.floor(o.plateH) - 6));
  const info = deskInfos.get(desk) || {}, sides = info.left != null && info.right != null;
  const maxW = Math.max(24, o.maxW > desk.w - 2 ? o.maxW : desk.w - 2, sides ? desk.w - 2 + info.left + info.right : 0);
  const pl = plate(agent, maxW, fs, fsMin, o, d);
  let top = o.top != null ? o.top : -Infinity;                   // o.top: highest the plate may reach (below the section sign)
  if (info.top != null) top = Math.max(top, info.top);
  let cy;
  if (desk.facing === "up") {
    // up-facing (bottom row): below the chair, never over the worker or the seat. If the aisle
    // below has no room (the next pod's plates hang into it), sit on the desk just above the
    // worker's head instead.
    const k = artScale(desk), { u } = unit(ctx, k, o), g = geo(desk, u, d);
    const below = g.oy + (g.chairY + (chairH || (chairH = P.spriteSize("chairBack").h)) + 1) * u + 1;    // under the chair (outlined) and feet
    let floorY;
    if (o.bottom != null) floorY = o.bottom;                     // o.bottom: lowest the plate may reach
    else if (info.hard != null) floorY = Math.min(info.hard - 2, info.next - pl.h * 0.8 - 2);
    else floorY = desk.y + desk.h + Math.max(14, Math.round(desk.w * 0.42)) - pl.h * 0.8 - 2;   // aisle as layout.js sizes it
    if (info.leadSign != null) floorY = Math.min(floorY, info.leadSign - 1);   // never over the LEAD sign below
    // when the aisle is a few px short, rise over the chair's legs (below the worker's feet at
    // r0 + 10) rather than jump onto the desk and cover the monitor
    const feet = g.oy + (g.r0 + 11) * u;
    if (below + pl.h <= floorY) cy = below + pl.h / 2;
    else if (feet + pl.h <= floorY) cy = floorY - pl.h / 2;
    else cy = g.oy + (g.r0 - 8) * u - 1 - pl.h / 2;              // on the desk, its bottom at the worker's head
  } else {
    // above the head: at the cubicle's top edge, or lower when the worker sits lower (big cubicles)
    const k = artScale(desk), { u } = unit(ctx, k, o), g = geo(desk, u, d);
    cy = Math.max(desk.y - pl.h * 0.55, g.oy + g.wy * u - pl.h / 2 - 1, top + pl.h / 2);
  }
  // Blender cubicles: facing us, on the desk's front edge; with their back to us, from the chair's
  // foot (14 art px above the cubicle's end, where the back of the chair stops) down into the aisle
  if (desk.anchor && desk.zoom >= 1) cy = desk.facing === "up" ? desk.y + desk.h - 14 * desk.zoom + pl.h / 2 : desk.y + desk.h - pl.h / 2 - 1;
  if (desk.lead) {
    // the lead: in front of the desk, inside the glass office (the LEAD sign is above its top wall)
    const k = artScale(desk), { u } = unit(ctx, k, o), g = geo(desk, u, d);
    cy = g.oy + (g.front + 3) * u + 2 + pl.h / 2;
  }
  // centred on the desk; a plate wider than its desk moves into the free room beside it (row ends)
  // rather than over a neighbour's plate, or is centred on the room when it is wider than all of it
  let px = desk.x + desk.w / 2 - pl.w / 2;
  if (sides && pl.w > desk.w - 2) {
    const lo = desk.x + 1 - info.left, hi = desk.x + desk.w - 1 + info.right - pl.w;
    px = hi >= lo ? clamp(px, lo, hi) : (lo + hi) / 2;
  }
  // someone walking past (or on fire) is never covered: the plate fades out while they overlap it
  let over = 0;
  for (const b of M.movers) over = Math.max(over, Math.min(b.x + b.w - px, px + pl.w - b.x, b.y + b.h - (cy - pl.h / 2), cy + pl.h / 2 - b.y));
  const al = ctx.globalAlpha, show = clamp(1 - over / 6, 0, 1);
  if (show > 0) {
    ctx.globalAlpha = al * show;
    ctx.drawImage(pl.cv, snap(px, d), snap(cy - pl.h / 2, d), pl.cv.width / d, pl.cv.height / d);
    ctx.globalAlpha = al;
  }
  return { x: px, y: cy - pl.h / 2, w: pl.w, h: pl.h };
}

// Speech bubble above (x, y), tail pointing at the point; wraps to three lines at most
// Wrapped lines and their widest width, cached per (text, maxW, size)
const bubbleCache = P.lru(200);
function bubbleLines(text, maxW, fs) {
  const key = text + "|" + maxW + "|" + fs;
  let r = bubbleCache.get(key);
  if (r) return r;
  const g = measurer();
  g.font = `700 ${fs}px ${FONT}`;
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" "), lines = [];
  let line = "";
  for (const wd of words) { const next = line ? line + " " + wd : wd; if (g.measureText(next).width <= maxW || !line) line = next; else { lines.push(line); line = wd; } }
  if (line) lines.push(line);
  if (lines.length > 3) { lines.length = 3; lines[2] += "…"; }
  for (let i = 0; i < lines.length; i++) if (g.measureText(lines[i]).width > maxW) lines[i] = fitText(lines[i], maxW, fs, fs).text;
  r = { lines, tw: Math.max(24, ...lines.map((l) => g.measureText(l).width)) };
  return bubbleCache.set(key, r);
}

export function drawBubble(ctx, x, y, text, color, o) {
  const fs = 14, lh = fs + 5, maxW = 250, padX = 10, padY = 7, d = dprOf(ctx, o);
  ctx.save();
  ctx.font = `700 ${fs}px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  const { lines, tw } = bubbleLines(String(text || ""), maxW, fs);
  const bw = Math.ceil(tw + padX * 2), bh = lines.length * lh + padY * 2 - 5, tail = 8;
  const below = y - bh - tail < 2, cw = ctx.canvas ? (ctx.canvas.clientWidth || ctx.canvas.width / d) : 1e9;
  const bx = snap(clamp(x - bw / 2, 4, Math.max(4, cw - bw - 4)), d), by = snap(below ? y + tail : y - tail - bh, d);
  const edge = color || "#cfe7e2", b = 2;
  // pixel box: ink outline with notched corners, coloured 2px border, dark fill
  ctx.fillStyle = P.C.ink; ctx.fillRect(bx - b, by, bw + 2 * b, bh); ctx.fillRect(bx, by - b, bw, bh + 2 * b);
  ctx.fillStyle = edge; ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = "#0d141d"; ctx.fillRect(bx + b, by + b, bw - 2 * b, bh - 2 * b);
  const tx = snap(clamp(x, bx + 10, bx + bw - 10), d);
  for (let i = 0; i < 4; i++) {
    const w = 8 - i * 2, yy = below ? by - (i + 1) * 2 : by + bh + i * 2;
    ctx.fillStyle = P.C.ink; ctx.fillRect(tx - w / 2 - b, yy, w + 2 * b, 2);
    ctx.fillStyle = edge; ctx.fillRect(tx - w / 2, yy, w, 2);
  }
  ctx.fillStyle = P.C.text;
  lines.forEach((l, i) => ctx.fillText(l, bx + padX, by + padY + lh / 2 - 2 + i * lh));
  ctx.restore();
}
