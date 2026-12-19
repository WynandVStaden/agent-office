// Effects: lamp and monitor glows, flying papers, envelopes and folders (with glow and trail),
// link lines (glow, arrowhead, travelling dots) and their label chips, the vignette.
import * as P from "../pixels.js";
import { M, FONT, artScale, clamp, dprOf, fitText, snap } from "./base.js";
import { artZoom, screenAt } from "./interior.js";
import * as A from "../art.js";

// ------------------------------------------------------------------------------------------------
// Lights: warm lamp pools per section and a monitor pool under each desk, added with "lighter"

// glowFor(id) returns null, { color, alpha } or { from, to, k, alpha } (k 0..1 from 'from' to 'to'),
// optionally with flash (0..1). Glows are only built for those colours and crossfaded by alpha.
export function drawLights(ctx, office, glowFor, t, o) {
  if (!office || !office.floors) return;
  const d = dprOf(ctx, o);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const f of office.floors) {
    for (const s of f.sections || []) {
      const lp = s.lamp || { x: s.x + s.w / 2, y: s.y + s.h / 2 }, r = Math.max(s.w, s.h) * 0.62;
      const cv = P.glowSprite(P.C.lamp, r * d), rr = cv.width / d / 2;
      ctx.globalAlpha = artZoom() ? 0.22 : 0.16;
      ctx.drawImage(cv, snap(lp.x - rr, d), snap(lp.y - rr, d), rr * 2, rr * 2);
    }
    if (!glowFor) continue;
    for (const s of f.sections || []) for (const dk of s.desks || []) {
      const gl = glowFor(dk.id);
      if (!gl || !(gl.alpha > 0)) continue;
      const from = gl.from || gl.color, to = gl.to || gl.color || gl.from;
      if (!from || !to) continue;
      // the pool falls on the desk top in front of the screen (Blender desks: from the screen's point)
      const sc = artZoom() ? screenAt(dk) : null;
      const cx = sc ? sc.x : dk.x + dk.w / 2, cy = sc ? sc.y + (dk.facing === "up" ? 0.28 : 0.2) * dk.h : dk.facing === "up" ? dk.y + dk.h * 0.3 : dk.y + dk.h * 0.55;
      stampGlows(ctx, cx, cy, from, to, gl.k == null ? 1 : gl.k, dk.w * 0.6, gl.alpha, gl.flash || 0, d);
    }
  }
  ctx.restore();
}

// Additive glow at (x, y): the 'from' sprite at alpha*(1-k), the 'to' sprite at alpha*k, and a white
// sprite at flash*0.3 on top. Only base colours reach glowSprite, so its cache stays small and warm.
export function stampGlows(ctx, x, y, from, to, k, r, alpha, flash, d) {
  const one = (c, a) => {
    if (!(a > 0.004)) return;
    const cv = P.glowSprite(c, r * d), rr = cv.width / d / 2;
    ctx.globalAlpha = clamp(a, 0, 1);
    ctx.drawImage(cv, snap(x - rr, d), snap(y - rr, d), rr * 2, rr * 2);
  };
  ctx.save(); ctx.globalCompositeOperation = "lighter";
  k = clamp(k == null ? 1 : k, 0, 1);
  if (from === to || k >= 1) one(to, alpha);
  else if (k <= 0) one(from, alpha);
  else { one(from, alpha * (1 - k)); one(to, alpha * k); }
  if (flash > 0) one("#ffffff", flash * 0.3);
  ctx.restore();
}

// o.size (optional, e.g. 1.5): grow the item by baking it at a larger whole device-pixel scale, so it
// stays crisp (a fractional ctx.scale would smear the pixels). Flights use it to be easier to follow.
const sizeOf = (o) => (o && o.size > 0 ? o.size : 1);

// Blender items (fly_paper, fly_folder, fly_envelope, fly_box) while the office uses the Blender art:
// the sprite's anchor at x, y, grown by o.size at a whole device-pixel scale, rotated and scaled
// like the pixel items. false when the art is not in use (the caller draws the pixel item).
function drawFly(ctx, name, x, y, angle, scale, o) {
  const z = artZoom(), f = A && typeof A.drawFurniture === "function" ? A.drawFurniture : null;
  if (!z || !f || !(A.state && A.state.furniture)) return false;
  const d = dprOf(ctx, o), Z = Math.max(1, Math.round(z * d * sizeOf(o))) / d;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  ctx.translate(snap(x, d), snap(y, d)); if (angle) ctx.rotate(angle); if (scale != null && scale !== 1) ctx.scale(scale, scale);
  let ok = false;
  try { ok = !!f(ctx, name, 0, 0, Z, { dpr: d, alpha: o && o.alpha }); } catch (e) { ok = false; }
  ctx.restore();
  return ok;
}
// Fire/hire props for fx.js, Blender art only: smoke puff (frame 0..2), ash pile, scorch mark and the
// cardboard box, each with its anchor (floor footprint centre) at x, y. o: { alpha, zoom, dpr }.
// zoom defaults to the office's. Return false when the art is not loaded or not in use (draw your own).
function fxSprite(ctx, name, x, y, o = {}) {
  const f = A && typeof A.drawFurniture === "function" ? A.drawFurniture : null;
  const z = o.zoom > 0 ? o.zoom : artZoom();
  if (!f || !z || !(A.state && A.state.furniture)) return false;
  try { return !!f(ctx, name, x, y, z, { alpha: o.alpha, dpr: o.dpr }); } catch (e) { return false; }
}
export const drawSmoke = (ctx, x, y, frame = 0, o) => fxSprite(ctx, "smoke_" + clamp(frame | 0, 0, 2), x, y, o);
export const drawAsh = (ctx, x, y, o) => fxSprite(ctx, "ash_pile", x, y, o);
export const drawScorch = (ctx, x, y, o) => fxSprite(ctx, "scorch", x, y, o);
export const drawBoxSprite = (ctx, x, y, o) => fxSprite(ctx, "fly_box", x, y, o);
// the ash pile's ember spots [[cx, cy, w, h], ...] CSS px from its anchor (for a live glow), or null
export function ashEmbers(o = {}) {
  const z = o.zoom > 0 ? o.zoom : artZoom(), f = A && typeof A.furnitureRect === "function" ? A.furnitureRect : null;
  if (!z || !f) return null;
  try { return f("ash_pile", "embers", z, o.dpr) || null; } catch (e) { return null; }
}

export function drawPaper(ctx, x, y, angle = 0, scale = 1, o) {
  if (drawFly(ctx, "fly_paper", x, y, angle, scale, o)) return;
  const d = dprOf(ctx, o), D = Math.max(1, Math.round(M.lastK * d * sizeOf(o))), cv = P.sprite("paper", D), w = cv.width / d, h = cv.height / d;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  ctx.translate(snap(x, d), snap(y, d)); ctx.rotate(angle || 0); if (scale !== 1) ctx.scale(scale, scale);
  ctx.drawImage(cv, -w / 2, -h / 2, w, h);
  ctx.restore();
}

// A small pixel item in flight or carried: the envelope of a direct message, the folder of work
// handed over (assign / report). Same conventions as drawPaper.
function drawItem(ctx, name, x, y, angle, scale, o) {
  const d = dprOf(ctx, o), D = Math.max(1, Math.round((M.deskEdge ? artScale(M.deskEdge) : M.lastK) * d * sizeOf(o))), cv = P.sprite(name, D), w = cv.width / d, h = cv.height / d;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  ctx.translate(snap(x, d), snap(y, d)); if (angle) ctx.rotate(angle); if (scale != null && scale !== 1) ctx.scale(scale, scale);
  ctx.drawImage(cv, angle || (scale != null && scale !== 1) ? -w / 2 : snap(-w / 2, d), angle || (scale != null && scale !== 1) ? -h / 2 : snap(-h / 2, d), w, h);
  ctx.restore();
}
export function drawEnvelope(ctx, x, y, angle = 0, scale = 1, o) { if (!drawFly(ctx, "fly_envelope", x, y, angle, scale, o)) drawItem(ctx, "envelope", x, y, angle, scale, o); }
export function drawFolder(ctx, x, y, angle = 0, scale = 1, o) { if (!drawFly(ctx, "fly_folder", x, y, angle, scale, o)) drawItem(ctx, "folder", x, y, angle, scale, o); }

// Under a flying item: a soft additive glow in its link colour and a short trail of pixel dots
// (trail = [[x, y, a], ...], newest first, a = 0..1). alpha scales both.
export function drawFlightFx(ctx, x, y, trail, color, alpha = 1, o) {
  if (!(alpha > 0.02) || !color) return;
  const d = dprOf(ctx, o), u = Math.max(1, Math.round(artPx() * d)) / d;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const cv = P.glowSprite(color, 11 * u * d), rr = cv.width / d / 2;
  ctx.globalAlpha = clamp(alpha * 0.9, 0, 1);
  ctx.drawImage(cv, snap(x - rr, d), snap(y - rr, d), rr * 2, rr * 2);
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = color;
  for (const [tx, ty, a] of trail || []) {
    if (!(a > 0.02)) continue;
    const s = Math.max(1 / d, snap(2 * u * (0.5 + a / 2), d));
    ctx.globalAlpha = clamp(alpha * a * 0.8, 0, 1);
    ctx.fillRect(snap(tx - s / 2, d), snap(ty - s / 2, d), s, s);
  }
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------
// Link lines: who handed what to whom, drawn bright enough to read in a headset

// One colour per kind, chosen apart from the monitor (KIND) colours: think slate, read cyan, edit
// yellow, run lavender, test green, git salmon, web pink, report white. assign (lead -> agent) vivid
// orange; report (agent -> lead) mint; file (A's file picked up by B) lime; message (A -> B)
// periwinkle; fired red; hired orchid. linkfx.js passes these as o.color, and the legend uses them.
export const LINK_COLOR = { assign: "#ff7a1a", report: "#2ee6b0", file: "#c8f560", message: "#6f8dff", fired: "#ff3d4f", hired: "#d65cff" };
// Chip words when there is no file name
export const LINK_LABEL = { assign: "new task", report: "report", file: "file", message: "message", fired: "fired", hired: "hired" };
const INK = "#080c13";
const artPx = () => (M.deskEdge ? artScale(M.deskEdge) : M.lastK);
const lineCache = P.lru(40), chipCache = P.lru(48);

// The curve: a quadratic from A to B bowing upward by 18% of the length (at most 120 px)
function curveOf(ax, ay, bx, by) {
  const dist = Math.hypot(bx - ax, by - ay);
  let nx = -(by - ay) / dist, ny = (bx - ax) / dist;
  if (ny > 0 || (ny === 0 && nx > 0)) { nx = -nx; ny = -ny; }
  const bow = Math.min(120, dist * 0.18);
  return { dist, cx: (ax + bx) / 2 + nx * bow, cy: (ay + by) / 2 + ny * bow };
}
function pointsOf(ax, ay, cx, cy, bx, by, n) {
  const pts = new Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const t = i / n, v = 1 - t;
    pts[i] = [v * v * ax + 2 * v * t * cx + t * t * bx, v * v * ay + 2 * v * t * cy + t * t * by];
  }
  return pts;
}
// Midpoint of a link's curve (where linkfx.js puts the label chip)
export function linkMid(ax, ay, bx, by) {
  const dist = Math.hypot(bx - ax, by - ay); if (dist < 1) return { x: ax, y: ay };
  const { cx, cy } = curveOf(ax, ay, bx, by);
  return { x: 0.25 * ax + 0.5 * cx + 0.25 * bx, y: 0.25 * ay + 0.5 * cy + 0.25 * by };
}
// to another floor the line thins out over its last third (it leaves this floor)
const dropped = (i, n, cross) => cross && i > n * 0.66 && (i * 7) % 10 < ((i - n * 0.66) / (n * 0.34)) * 10;

// The static part of a line, baked once per geometry: a soft glow, the 2-art-px body with an ink
// edge, and the arrowhead at B. Blitted each frame with the fade as globalAlpha.
function lineSprite(ax, ay, bx, by, color, u, d, cross) {
  const key = [ax, ay, bx, by].map((v) => Math.round(v * d)).join(",") + "|" + color + "|" + u + "|" + d + "|" + (cross ? 1 : 0);
  let sp = lineCache.get(key);
  if (sp) return sp;
  const { dist, cx, cy } = curveOf(ax, ay, bx, by), n = clamp(Math.round(dist / (u * 0.75)), 8, 1600);
  const pts = pointsOf(ax, ay, cx, cy, bx, by, n), pad = 8 * u;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  x0 = Math.floor((x0 - pad) * d) / d; y0 = Math.floor((y0 - pad) * d) / d;
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.ceil((x1 + pad - x0) * d)); cv.height = Math.max(1, Math.ceil((y1 + pad - y0) * d));
  const g = cv.getContext("2d");
  g.scale(d, d); g.translate(-x0, -y0);
  // glow: two wide translucent strokes (baked here, never per frame)
  const last = cross ? Math.round(n * 0.7) : n;
  g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = color;
  for (const [w, a] of [[9 * u, 0.09], [5 * u, 0.16]]) {
    g.globalAlpha = a; g.lineWidth = w; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i <= last; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.stroke();
  }
  g.globalAlpha = 1;
  // body: overlapping pixel squares (2 art px), ink first so the colour gets a 1 device px edge
  const T = Math.max(2 / d, 2 * u), e = 1 / d;
  // arrowhead at B: a chevron along the end tangent, 5 art px arms
  const head = [];
  if (!cross) {
    const [px, py] = pts[Math.max(0, n - 4)], hl = Math.hypot(bx - px, by - py) || 1, dx = (bx - px) / hl, dy = (by - py) / hl;
    for (const s of [-1, 1]) {
      const a = s * 2.5, vx = dx * Math.cos(a) - dy * Math.sin(a), vy = dx * Math.sin(a) + dy * Math.cos(a);
      for (let i = 0; i <= 5; i++) head.push([bx + vx * i * u, by + vy * i * u]);
    }
  }
  for (const pass of [0, 1]) {
    g.fillStyle = pass ? color : INK;
    const s = pass ? T : T + 2 * e, hs = pass ? T + u : T + u + 2 * e;
    for (let i = 1; i < n; i++) {
      if (dropped(i, n, cross)) continue;
      g.fillRect(snap(pts[i][0] - s / 2, d), snap(pts[i][1] - s / 2, d), s, s);
    }
    for (const [hx, hy] of head) g.fillRect(snap(hx - hs / 2, d), snap(hy - hs / 2, d), hs, hs);
  }
  sp = { cv, x: x0, y: y0, w: cv.width / d, h: cv.height / d, pts, n, dist };
  lineCache.set(key, sp);
  return sp;
}

// drawLink(ctx, ax, ay, bx, by, kind, k, o): a bright curve from A to B, bowing upward, with a soft
// glow (cached sprite), an arrowhead at B and pixel dots travelling A -> B along it. k (age, 0..1)
// fades it: full for the first quarter, then eases out. o.color overrides the kind's colour;
// o.alpha scales it; o.t is the clock in seconds (else performance.now()); o.still: dots stand
// still; o.cross: B is on another floor (no head, the line thins out); o.cheap: no glow and no
// cache (many lines at once). Returns the curve's midpoint { x, y } (for a label chip), or null.
export function drawLink(ctx, ax, ay, bx, by, kind, k = 0, o = {}) {
  const color = o.color || LINK_COLOR[kind] || LINK_COLOR.file;
  k = clamp(k, 0, 1);
  const f = k < 0.25 ? 1 : 1 - (k - 0.25) / 0.75, fade = f * f * (3 - 2 * f);
  const alpha = clamp((o.alpha == null ? 1 : o.alpha) * fade, 0, 1);
  if (alpha < 0.02) return null;
  const dist = Math.hypot(bx - ax, by - ay); if (dist < 4) return null;
  const d = dprOf(ctx, o), u = Math.max(1, Math.round(artPx() * d)) / d;
  let pts, n;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (!o.cheap) {
    const sp = lineSprite(ax, ay, bx, by, color, u, d, !!o.cross);
    ctx.drawImage(sp.cv, snap(sp.x, d), snap(sp.y, d), sp.w, sp.h);
    pts = sp.pts; n = sp.n;
  } else {
    const c = curveOf(ax, ay, bx, by);
    n = clamp(Math.round(dist / (u * 3)), 6, 200); pts = pointsOf(ax, ay, c.cx, c.cy, bx, by, n);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const pass of [0, 1]) {
      ctx.strokeStyle = pass ? color : INK; ctx.lineWidth = pass ? 2 * u : 2 * u + 2 / d;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(c.cx, c.cy, o.cross ? pts[Math.round(n * 0.66)][0] : bx, o.cross ? pts[Math.round(n * 0.66)][1] : by); ctx.stroke();
    }
  }
  // travelling dots: 3 art px, a lighter tint, every 16 art px, 40 art px per second toward B
  const gap = 16 * u, len = dist * 1.06, end = o.cross ? 0.66 : 0.96;
  const t = o.t != null ? o.t : performance.now() / 1000, phase = o.still ? gap / 2 : (t * 40 * u) % gap;
  const s = 3 * u, tint = P.light(color, 0.55);
  for (const pass of [0, 1]) {
    ctx.fillStyle = pass ? tint : INK;
    const z = pass ? s : s + 2 / d;
    for (let p = phase; p < len * end; p += gap) {
      const q = p / len; if (q < 0.04) continue;
      const [x, y] = pts[Math.min(n, Math.round(q * n))];
      ctx.fillRect(snap(x - z / 2, d), snap(y - z / 2, d), z, z);
    }
  }
  ctx.restore();
  return pts[Math.round(n / 2)] ? { x: pts[Math.round(n / 2)][0], y: pts[Math.round(n / 2)][1] } : null;
}

// A label chip centred on x with its bottom at y: dark rounded plate, kind-coloured border and
// swatch, bold text at least 18 px (cached per text, colour, size and DPR). alpha fades it.
export function drawLinkChip(ctx, x, y, text, color, alpha = 1, o = {}) {
  if (!(alpha > 0.02) || !text) return;
  const d = dprOf(ctx, o), fs = Math.max(18, Math.round(o.size || 18)), maxW = o.maxW || 260;
  const key = text + "|" + color + "|" + fs + "|" + maxW + "|" + d;
  let cv = chipCache.get(key);
  if (!cv) {
    const ft = fitText(text, maxW, fs, fs, 800), pw = 9, ph = 5, sw = 10, gap = 7;
    const w = Math.ceil(pw * 2 + sw + gap + ft.width), h = Math.ceil(fs + ph * 2 + 2);
    cv = document.createElement("canvas"); cv.width = Math.ceil(w * d); cv.height = Math.ceil(h * d);
    const g = cv.getContext("2d"); g.scale(d, d);
    const r = 6;
    g.beginPath();
    g.moveTo(r + 1, 1); g.arcTo(w - 1, 1, w - 1, h - 1, r); g.arcTo(w - 1, h - 1, 1, h - 1, r); g.arcTo(1, h - 1, 1, 1, r); g.arcTo(1, 1, w - 1, 1, r); g.closePath();
    g.fillStyle = "rgba(10,14,22,0.92)"; g.fill();
    g.lineWidth = 2; g.strokeStyle = color; g.stroke();
    g.fillStyle = color; g.fillRect(pw, Math.round((h - sw) / 2), sw, sw);
    g.font = `800 ${ft.size}px ${FONT}`; g.textBaseline = "middle"; g.fillStyle = "#f4f1e8";
    g.fillText(ft.text, pw + sw + gap, h / 2 + 1);
    cv.cssW = w; cv.cssH = h;
    chipCache.set(key, cv);
  }
  const W = ctx.canvas.width / d, w = cv.cssW, h = cv.cssH;
  const left = clamp(x - w / 2, 2, Math.max(2, W - w - 2)), top = Math.max(2, y - h);
  ctx.save(); ctx.globalAlpha = clamp(alpha, 0, 1); ctx.globalCompositeOperation = "source-over";
  ctx.drawImage(cv, snap(left, d), snap(top, d), w, h);
  ctx.restore();
}

export function drawVignette(ctx, w, h, o) {
  const d = dprOf(ctx, o), cv = P.vignette(w * d, h * d);
  // half strength over the Blender office: the corners hold desks too, and must read in a headset
  const a = ctx.globalAlpha; if (artZoom()) ctx.globalAlpha = a * 0.45;
  ctx.drawImage(cv, 0, 0, w, h);
  ctx.globalAlpha = a;
}
