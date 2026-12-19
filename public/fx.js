// Fire and hire animations: cartoon slapstick, code-drawn pixel art snapped to the art grid.
// motion.js moves the workers (phase "fire": jump, flail, sprint out of the door; a hired newcomer
// walks in with w.box, unpacks, sits). This module draws everything on top of that:
//   FIRE  flames flickering on the head and shoulders, flailing arms and a "!" on the jump, a smoke
//         trail behind the runner, a smoke puff and an ash pile at the door that a broom sweeps away
//         after 2 s, the empty chair spinning, and a yellow "FIRED" sticky note that stays on the desk
//         for as long as the desk is there.
//   HIRE  the cardboard box in the newcomer's arms, put down on the desk, flaps open, a plant and a
//         photo frame pop out and land on the desk; the box stays a moment, then fades.
//   Reduced motion: no flames, smoke or spin; the note is static; a hired newcomer's box just sits on
//   the desk for a while.
//
// API (see .agents/BOARD.md):
//   drawFx(ctx, now, spots?, calm?, { fxFrames? })  overlays, after the y-sorted desks/workers, before the vignette.
//                                    spots: app.js's Map id -> spot (computed with motion.spot if missing)
//   deskFx(id, now)    { chair: false } while fx draws that desk's chair spinning (drawDesk then skips its own), else null
//   fxAnimating(now)   true while an fx is still changing (the reduced-motion loop keeps redrawing)
//   fireStarted(id, w, now), hireStarted(id, w, now)   hooks motion.js calls (optional)
// Times are seconds on the page clock, like motion.js. Never throws into the render loop.
import { st, still, workers, clamp01, easeOutCubic, easeInOutSine, clock } from "./state.js";
import * as M from "./motion.js";
import { loungeAt, loungeZoom, deskFor } from "./life.js";
import * as P from "./pixels.js";
import { artScale, unit, geo, cubeOf, snap } from "./sprites/base.js";
import * as WK from "./sprites/workers.js";
const lookOf = (a, id) => WK.lookOf(a, id);
// Blender sprites (art.js): loaded with a dynamic import so the page works without it; every use
// falls back to the code-drawn pixel art while art.js or its sheets are not there
let ART = null;
if (typeof document !== "undefined") import("./art.js").then((m) => { ART = m; }, () => {});
const artFn = (name) => (ART && typeof ART[name] === "function" ? ART[name] : null);
function drawArt(ctx, name, x, y, zoom, alpha) {                       // true if the Blender sprite was drawn
  const f = artFn("drawFurniture"); if (!f) return false;
  try { return !!f(ctx, name, x, y, Math.max(1, Math.round(zoom)), { alpha }); } catch (e) { return false; }
}

// ---------- timings (s) ----------
export const ASH_STAY = 2.0, ASH_SWEEP = 0.7, PUFF_T = 0.9, TRAIL_EVERY = 0.035, TRAIL_LIFE = 1.0;
// panic at the desk: "!!" bubble, a short canvas shake (not under reduced motion), the floor dims
// round the burning worker (a spotlight) until just after it bolts; flames flicker at FLAME_FPS
export const SHAKE_T = 0.3, SHAKE_PX = 5, DIM_IN = 0.25, DIM_OUT = 0.6, DIM_MAX = 0.62, FLAME_FPS = 12, BANG_AFTER = 0.35;
export const SPIN_T = 2.6, NOTE_IN = 0.25, BOX_STAY = 3.0, BOX_FADE = 0.5, CALM_BOX = 4.0;
const JUMP = () => M.FIRE_JUMP || 0.3, FLAIL = () => M.FIRE_FLAIL || 1.2;

const INK = (P.C && P.C.ink) || "#10141c";
const FLAME = ["#c8381f", "#f0701c", "#ffb627", "#fff0a0"];     // base to tip
const SMOKE = ["#4a4f58", "#6b717b", "#8c929b"];
const SOOT = ["#3a3d45", "#555962", "#747983"];                       // thick smoke of the runner (ink rimmed, reads on the dark floor)
const ASH = ["#3b3d42", "#5b5e64", "#7d8087"];
const BOX = { b: "#b98a55", B: "#8f6a3f", t: "#e3cf9a", f: "#c99a62", F: "#9e7646", in: "#3d2c1c" };
const FONT = 'ui-rounded, "SF Pro Rounded", "Segoe UI", system-ui, sans-serif';

let fxFrames = false;         // drawWorker draws the flail/run/carry frames itself (app passes at.fire / at.box)
const hires = new Map();      // id -> { unpackEnd, calmT0 } box timing after the unpack

// deterministic noise in [0, 1)
const rnd = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const box = (ctx, x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };

// ---------- hooks from motion.js ----------
export function fireStarted() { /* everything is read from w.fire */ }
export function hireStarted(id) { hires.set(id, { unpackEnd: -1, calmT0: -1 }); }

// ---------- queries ----------
const fireOf = (id) => { const w = workers.get(id); return w && w.fired && w.fire ? w.fire : null; };
// The chair spins from the jump at an up-facing desk (the chair is in front of the worker), and from
// the moment the worker bolts at a down-facing one. There the chair stands behind the worker, but
// drawDesk's pushed-in empty chair would be drawn over a worker standing in the cubicle, so it is
// left out while they flail (and while a newcomer unpacks): the worker hides that spot anyway.
const isDown = (id) => { const L = st.office.byId[id]; return !L || L.desk.facing !== "up"; };
function spinT0(id, f) { return isDown(id) && f.runT0 != null ? f.runT0 : f.t0; }
export function deskFx(id, now = clock()) {
  if (still.matches) return null;
  const w = workers.get(id);
  if (w && w.box && !w.fired && isDown(id) && typeof M.spot === "function") {
    const at = M.spot(id, w, now);
    return at && at.unpack != null ? { chair: false } : null;
  }
  const f = fireOf(id);
  if (!f || f.calm || !f.wasSeated) return null;
  const L = st.office.byId[id];
  if (L && L.desk.anchor) return f.runT0 != null && now < f.runT0 + 0.3 ? { chair: false } : null;   // Blender chair: back once the worker has bolted
  const t = now - spinT0(id, f);
  return t < SPIN_T && (t >= 0 || isDown(id)) ? { chair: false } : null;
}
const fireBusyUntil = (f) => (f.calm ? f.t0 + NOTE_IN : Math.max((f.runT0 || f.t0) + SPIN_T, (f.doorT || f.end || f.t0) + ASH_STAY + ASH_SWEEP, f.end || 0));
export function fxAnimating(now = clock()) {
  for (const [id, w] of workers) {
    if (w.fired && w.fire && now < fireBusyUntil(w.fire)) return true;
    const h = hires.get(id);
    if (h && (w.box || (h.unpackEnd >= 0 && now < h.unpackEnd + BOX_STAY + BOX_FADE) || (h.calmT0 >= 0 && now < h.calmT0 + CALM_BOX + BOX_FADE))) return true;
  }
  return false;
}

// ---------- geometry ----------
// The worker sprite's top-left as drawWorker places it (CSS px), so overlays line up with the art
function spriteAt(ctx, desk, at) {
  desk = cubeOf(desk);
  const k = artScale(desk), { d, D, u } = unit(ctx, k), g = geo(desk, u, d);
  const rate = fxFrames && at.fire && at.fire.stage === "run" ? 12 : 8;   // workers.js run frames step on walkT*12
  const lift = at.pose === "walk" ? (Math.floor((at.walkT || 0) * rate) % 4) % 2 : 0;
  let off = g.wy - g.r0;
  if (at.pose !== "sit") { const f = Math.max(0, Math.min(1, Math.hypot(at.x - desk.seatX, at.y - desk.seatY) / Math.max(8, desk.h * 0.6))); off = Math.round(off + (-16 - off) * f); }
  const dip = at.pose === "sit" && (at.dip || 0) >= 0.5 ? 1 : 0;
  const X = g.ox + g.cx * u + Math.round((at.x - desk.seatX) / u) * u - 10 * u, Y = g.oy + g.r0 * u + (Math.round((at.y - desk.seatY) / u) + dip - lift + off) * u;
  return { X, Y, u, d, D, g };
}
const deskGeo = (ctx, desk) => spriteAt(ctx, desk, { x: desk.seatX, y: desk.seatY, pose: "sit" });
const grid = (v, u) => Math.round(v / u) * u;

// ---------- art ----------
// The burning worker's figure in CSS px: head centre (hx, hy), head top, head width hw, figure height
// H, and p = CSS px per flame pixel (the art's pixel size). The Blender character's head point when
// workers.js has it loaded (workerBox), else the 20x26 pixel-art sprite as drawWorker places it.
function figure(ctx, id, desk, at, now) {
  if (typeof WK.workerBox === "function") {
    try {
      const a = st.byId[id] || { id }, b = WK.workerBox(ctx, at.x, at.y, desk, a, now, { pose: at.pose, facing: at.facing, walkT: at.walkT, dip: at.dip, fire: at.fire, empty: !at.inSeat, fxFrames: fxFrames });
      if (b && b.head && b.z >= 1) { const z = b.z; return { hx: b.head.x, hy: b.head.y, top: b.top != null ? b.top : b.head.y - 10 * z, hw: 18 * z, H: 46 * z, p: z, cx: b.head.x, cy: b.head.y + 16 * z, blender: true }; }
    } catch (e) { /* pixel art below */ }
  }
  const S = spriteAt(ctx, desk, at), u = S.u;
  return { hx: S.X + 10 * u, hy: S.Y + 4 * u, top: S.Y, hw: 10 * u, H: 26 * u, p: u, cx: S.X + 10 * u, cy: S.Y + 13 * u, S };
}
// Flames: four tongues about head high rising off the head, two smaller ones off the shoulders,
// built as a pixel grid (red rim, orange, yellow, pale core), outlined in ink so they read on any
// floor, re-rolled FLAME_FPS times a second; tips lean away from the way the runner is going.
// Under them an additive orange glow, over them sparks. power 0..1 grows them on the jump.
const TONGUE = [[-0.4, 0.46, 0.9], [-0.13, 0.56, 1.4], [0.15, 0.54, 1.2], [0.42, 0.44, 0.85]];   // x (head widths), width, height
const SHOULDER = [[-0.66, 0.42, 0.7], [0.66, 0.42, 0.7]];
const FLAME_C = [FLAME[0], FLAME[1], FLAME[2], FLAME[3]];
function flameGrid(n, f, lean, power) {                                  // n = head width in flame px
  const below = Math.ceil(n * 1.05), W = Math.ceil(n * 2.8) + 4, H = Math.ceil(n * 2.0) + below + 4, ox = W >> 1, base = H - 2 - below, g = new Int8Array(W * H).fill(-1);
  const put = (x, y, v) => { if (x >= 0 && y >= 0 && x < W && y < H && v > g[y * W + x]) g[y * W + x] = v; };
  const tongue = (cx, w, h, bump, i) => {
    const hh = Math.max(2, Math.round(h * n * power * (0.72 + rnd(i, f) * 0.5))), hw = Math.max(1, (w * n) / 2);
    const sway = (rnd(i + 17, f) * 2 - 1) * 1.2 - lean * 2;
    for (let j = 0; j < hh; j++) {
      const q = j / hh, half = hw * (1 - Math.pow(q, 1.5)) + 0.35, c = cx * n + sway * q * q;
      for (let x = Math.floor(c - half); x <= Math.ceil(c + half); x++) {
        const dx = Math.abs(x + 0.5 - c) / half; if (dx > 1.05) continue;
        const heat = Math.max(dx, q * 1.05);
        put(ox + x, base - j - bump, heat < 0.32 ? 3 : heat < 0.58 ? 2 : heat < 0.82 ? 1 : 0);
      }
    }
  };
  TONGUE.forEach(([cx, w, h], i) => tongue(cx, w, h, 0, i));
  SHOULDER.forEach(([cx, w, h], i) => tongue(cx, w, h, -Math.round(n * 0.95), i + 9));
  return { g, W, H, ox, base };
}
function drawFlames(ctx, F, t, power, lean = 0) {
  const p = F.p, n = Math.max(6, Math.round((F.hw / p) * (F.blender || F.H < 60 ? 1.35 : 1))), f = Math.floor(t * FLAME_FPS), d = dprOf(ctx);   // a bit bigger when the figure is small (whole office in view)
  // glow first, additive, so the flames and the worker light up the floor round them
  const R = Math.max(34, F.H * 1.5), gx = F.hx, gy = F.top + F.hw * 0.2, a0 = ctx.globalAlpha;
  ctx.save(); ctx.globalCompositeOperation = "lighter";
  const gr = ctx.createRadialGradient(gx, gy, 0, gx, gy, R), ga = (0.38 + 0.12 * rnd(3, f)) * power;
  gr.addColorStop(0, `rgba(255,150,50,${ga})`); gr.addColorStop(0.45, `rgba(255,90,20,${ga * 0.45})`); gr.addColorStop(1, "rgba(255,60,10,0)");
  ctx.fillStyle = gr; ctx.fillRect(gx - R, gy - R, 2 * R, 2 * R); ctx.restore(); ctx.globalAlpha = a0;
  const { g, W, H, ox, base } = flameGrid(n, f, lean, power);
  const X0 = Math.round((F.hx - ox * p) * d) / d, Y0 = Math.round((F.top + n * 0.4 * p - base * p) * d) / d;   // base sinks into the hair
  ctx.fillStyle = INK;                                                    // ink rim: every empty cell next to flame
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (g[y * W + x] >= 0) continue;
    if ((x > 0 && g[y * W + x - 1] >= 0) || (x < W - 1 && g[y * W + x + 1] >= 0) || (y > 0 && g[(y - 1) * W + x] >= 0) || (y < H - 1 && g[(y + 1) * W + x] >= 0)) ctx.fillRect(X0 + x * p, Y0 + y * p, p, p);
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = g[y * W + x]; if (v >= 0) { ctx.fillStyle = FLAME_C[v]; ctx.fillRect(X0 + x * p, Y0 + y * p, p, p); } }
  // sparks: 2x2 flame px, rising and drifting, fading
  const sp = Math.max(2, Math.round(n / 5)) * p;
  for (let s = 0; s < 8; s++) {
    const ph = t * 1.3 + s / 8, k = ph % 1, cyc = Math.floor(ph), sx = (rnd(s, cyc) * 2.4 - 1.2) * n * p, drift = Math.sin((t + s) * 5) * p * 2;
    ctx.globalAlpha = a0 * (1 - k) * power;
    ctx.fillStyle = INK; ctx.fillRect(F.hx + sx + drift - p, F.top - (n * 0.9 + k * n * 2.2) * p - p, sp + 2 * p, sp + 2 * p);
    ctx.fillStyle = k < 0.45 ? FLAME[3] : FLAME[2]; ctx.fillRect(F.hx + sx + drift, F.top - (n * 0.9 + k * n * 2.2) * p, sp, sp);
  }
  ctx.globalAlpha = a0;
}
const dprOf = (ctx) => { const m = ctx.getTransform(); return Math.hypot(m.a, m.b) || 1; };
// "!!" in a white speech bubble over the flames, big enough to read across the room (>= 22 CSS px)
function drawBang(ctx, F, t) {
  const fs = Math.max(22, Math.min(40, Math.round(F.H * 0.55))), pad = Math.round(fs * 0.28), d = dprOf(ctx);
  ctx.font = `900 ${fs}px ${FONT}`;
  const tw = Math.ceil(ctx.measureText("!!").width), w = tw + 2 * pad, h = fs + pad;
  const hop = Math.round(Math.abs(Math.sin(t * 11)) * fs * 0.15);
  const x = Math.round((F.hx + F.hw * 1.05) * d) / d, y = Math.round((F.top - F.hw * 0.8 - h - hop) * d) / d;   // beside the flames, under the plate above
  const r = Math.min(8, h / 3);
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
  ctx.moveTo(x + w * 0.22, y + h - 1); ctx.lineTo(x + w * 0.08 - pad * 0.4, y + h + pad * 1.1); ctx.lineTo(x + w * 0.46, y + h - 1);   // tail toward the head
  ctx.fillStyle = "#ffffff"; ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.stroke(); ctx.fill();
  ctx.fillStyle = "#e0262f"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("!!", x + w / 2, y + h / 2 + 1);
}
function puff(ctx, x, y, u, r, alpha, shade, pal = SMOKE) {               // a chunky pixel cloud, radius r art px, ink rimmed
  if (alpha <= 0) return;
  const a0 = ctx.globalAlpha; ctx.globalAlpha = a0 * Math.min(1, alpha);
  const rr = Math.max(1, Math.round(r));
  for (let j = -rr - 1; j <= rr + 1; j++) {                              // rim
    const half = Math.round(Math.sqrt(Math.max(0, (rr + 1) * (rr + 1) - j * j)));
    if (pal === SOOT) box(ctx, x - half * u, y + j * u, (2 * half + 1) * u, u, INK);
  }
  for (let j = -rr; j <= rr; j++) {
    const half = Math.round(Math.sqrt(Math.max(0, rr * rr - j * j)));
    box(ctx, x - half * u, y + j * u, (2 * half + 1) * u, u, j < -rr / 3 ? pal[Math.min(2, shade + 1)] : pal[shade]);
  }
  ctx.globalAlpha = a0;
}
// Flailing arms: raised sleeves with hands, flapping
function drawArms(ctx, S, look, t) {
  const pal = P.workerPalette(look), { X, Y, u } = S, up = Math.floor(t / 0.11) % 2;
  const arm = (x, top, tilt) => {
    for (let j = 0; j < 5; j++) box(ctx, X + (x + Math.round(tilt * j / 4) - 1) * u, Y + (top + j) * u, 3 * u, u, INK);
    for (let j = 0; j < 5; j++) box(ctx, X + (x + Math.round(tilt * j / 4)) * u, Y + (top + j) * u, u, u, j < 1 ? pal.s : pal.r);
  };
  arm(1 - up, 5 + up * 3, 2);
  arm(18 + up - 1, 8 - up * 3, -2);
}
function drawBoxArt(ctx, x, y, u, open) {                                 // cardboard box 10x7 art px, (x, y) top-left
  const A = (ax, ay, w, h, c) => box(ctx, x + ax * u, y + ay * u, w * u, h * u, c);
  if (open > 0) {                                                       // flaps fold out
    const o = Math.round(open * 2), l = Math.round(open * 3);
    A(-1 - o, 1 - l, 2 + o, l + 1, INK); A(-o, 1 - l, 1 + o, l, BOX.F);
    A(9, 1 - l, 2 + o, l + 1, INK); A(9, 1 - l, 1 + o, l, BOX.F);
  }
  A(0, 0, 10, 7, INK); A(1, 1, 8, 5, BOX.b); A(1, 4, 8, 2, BOX.B);
  if (open > 0) A(1, 1, 8, 2, BOX.in); else { A(1, 1, 8, 1, BOX.f); A(4, 0, 2, 2, BOX.t); }   // dark inside / tape
  A(4, 3, 2, 1, BOX.t);
}
// Where the box sits on a desk (art px from the cubicle origin): the free zone beside the monitor
function boxSpot(g) {
  const mid = Math.round((g.top + g.front) / 2), right = g.rz1 - g.rz0 + 1 >= 6;
  return { x: right ? Math.min(g.rz0, g.dx + g.dw - 10) : Math.max(g.dx, g.lz0 - 4), y: mid - 5 };
}

// On a Blender desk: a small tilted sticky note on the monitor, above the name plate, with a curled
// corner and a strip of tape, so it never reads as a second name plate. It drops on with a wobble.
function stickyNote(ctx, desk, k) {
  const z = desk.zoom, fs = Math.round(8 + 4 * z), a0 = ctx.globalAlpha, p = deskPoint(desk, "screenCenter", desk.facing === "up" ? -44.8 : -21.4);
  ctx.save(); ctx.globalAlpha = a0 * k;
  ctx.translate(p.x, p.y - 3 * z - (1 - k) * 12 * z); ctx.rotate(-0.16 - (1 - k) * 0.5);
  ctx.font = `900 ${fs}px ${FONT}`;
  const w = Math.ceil(ctx.measureText("FIRED").width) + 8, h = fs + 10, c = 6, e = 1.5;
  const shape = (o, dy = 0) => { ctx.beginPath(); ctx.moveTo(-w / 2 - o, -h / 2 - o + dy); ctx.lineTo(w / 2 + o, -h / 2 - o + dy); ctx.lineTo(w / 2 + o, h / 2 - c + dy); ctx.lineTo(w / 2 - c, h / 2 + o + dy); ctx.lineTo(-w / 2 - o, h / 2 + o + dy); ctx.closePath(); ctx.fill(); };
  ctx.fillStyle = "rgba(0,0,0,0.4)"; shape(e, 3);
  ctx.fillStyle = INK; shape(e); ctx.fillStyle = "#ffe066"; shape(0);
  ctx.fillStyle = "#c99a1e"; ctx.beginPath(); ctx.moveTo(w / 2, h / 2 - c); ctx.lineTo(w / 2 - c, h / 2 - c); ctx.lineTo(w / 2 - c, h / 2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(240,240,230,0.85)"; ctx.fillRect(-7, -h / 2 - 4, 14, 6);      // tape
  ctx.fillStyle = "#b3161f"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("FIRED", 0, 1.5);
  ctx.restore(); ctx.globalAlpha = a0;
}
// A point of the Blender desk in CSS px (art px from its anchor, else the given height over it)
function deskPoint(desk, name, dy, dx = 0) {
  const f = artFn("furniturePoint"), z = desk.zoom;
  let p = null; try { p = f && f(desk.facing === "up" ? "desk_up" : "desk_down", name, z); } catch (e) { /* default */ }
  return Array.isArray(p) ? { x: desk.anchor.x + p[0], y: desk.anchor.y + p[1] } : { x: desk.anchor.x + dx * z, y: desk.anchor.y + dy * z };
}
function drawNote(ctx, desk, k) {
  if (k <= 0) return;
  if (desk.zoom >= 1 && desk.anchor) return stickyNote(ctx, desk, k);
  const { g, u, d } = deskGeo(ctx, desk);
  ctx.font = `800 18px ${FONT}`;
  const tw = Math.ceil(ctx.measureText("FIRED").width), w = Math.ceil((tw + 12) / u) * u, h = Math.ceil(24 / u) * u;
  const cx = g.ox + g.cx * u, cy = g.oy + Math.round((g.top + g.front) / 2) * u;
  const x = snap(cx - w / 2, d), y = snap(cy - h / 2 - (1 - k) * 12, d);
  const a0 = ctx.globalAlpha; ctx.globalAlpha = a0 * k;
  box(ctx, x + u, y + 2 * u, w, h, "rgba(0,0,0,0.35)");                   // shadow
  box(ctx, x - 1, y - 1, w + 2, h + 2, INK);
  box(ctx, x, y, w, h, "#ffe066"); box(ctx, x, y, w, 2 * u, "#f2c93a");     // glue strip
  box(ctx, x + w - 2 * u, y + h - 2 * u, 2 * u, 2 * u, "#d9b02c");            // curled corner
  ctx.fillStyle = "#3a2508"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("FIRED", Math.round(x + w / 2), Math.round(y + h / 2 + u));
  ctx.globalAlpha = a0;
}
function drawSpinChair(ctx, desk, t) {
  const { g, u, d, D } = deskGeo(ctx, desk);
  const ang = 4.5 * 0.8 * (1 - Math.exp(-t / 0.8)) * Math.PI * 2;      // ~3.5 turns, fast then slowing
  const c = Math.cos(ang), name = g.down ? "chairFront" : "chairBack", cv = P.sprite(name, D, c < 0);
  const wArt = Math.round(cv.width / D), ww = Math.max(2, Math.round(Math.abs(c) * wArt)), x = g.ox + (g.cx - Math.floor(ww / 2)) * u;
  const wob = t < 1.2 && Math.floor(t * 12) % 2 ? u : 0;                  // a little rattle at first
  if (g.down) {
    const y = g.oy + g.chairY * u + wob, rows = Math.max(1, Math.min(12, g.top - g.chairY));   // only what shows above the desk
    ctx.drawImage(cv, 0, 0, cv.width, rows * D, x, y, ww * u, rows * u);
  } else ctx.drawImage(cv, 0, 0, cv.width, cv.height, x, g.oy + g.chairY * u + wob, ww * u, cv.height / d);
}

// ---------- fire ----------
// Panic stages from w.fire: t0 (fired), runT0 (bolts), so the dimming and the shake need no spot
const panicK = (f, now) => {                                             // 0..1: how dark the rest of the floor is
  if (!f || f.calm || !f.path || f.runT0 == null) return 0;
  const t = now - f.t0, r = now - f.runT0;
  if (t < 0) return 0;
  return clamp01(t / DIM_IN) * (r < 0 ? 1 : 1 - clamp01(r / DIM_OUT));
};
// Spotlight: one dark overlay over the whole canvas with a soft hole round the panicking worker(s)
// (the strongest one wins), drawn under the flames so they stay bright
function drawSpotlight(ctx, list) {
  let best = null; for (const s of list) if (!best || s.k > best.k) best = s;
  if (!best || best.k <= 0.01) return;
  const { F, k } = best, r0 = Math.max(40, F.H * 1.15), r1 = r0 * 1.9, x = F.cx, y = F.cy;
  const g = ctx.createRadialGradient(x, y, r0 * 0.55, x, y, r1);
  g.addColorStop(0, "rgba(4,6,12,0)"); g.addColorStop(0.4, `rgba(4,6,12,${DIM_MAX * k * 0.5})`); g.addColorStop(1, `rgba(4,6,12,${DIM_MAX * k})`);
  const m = ctx.getTransform(), d = Math.hypot(m.a, m.b) || 1, W = ctx.canvas.width / d, H = ctx.canvas.height / d;
  ctx.save(); ctx.fillStyle = g; ctx.fillRect(-m.e / d - 50, -m.f / d - 50, W + 100, H + 100); ctx.restore();
}
// Canvas shake: for SHAKE_T after a firing the frame drawn so far is shifted a few px, jittering
// (drawn onto itself; never under reduced motion). Done inside the canvas, not with a CSS transform,
// so the page's layers never change (a transform toggling on a big canvas can flash on some GPUs).
function shake(ctx, now, calm) {
  if (calm || still.matches || !ctx || !ctx.canvas) return;
  let amp = 0;
  for (const w of workers.values()) {
    const f = w.fired && w.fire; if (!f || f.calm || !f.path) continue;
    const t = now - f.t0; if (t >= 0 && t < SHAKE_T) amp = Math.max(amp, SHAKE_PX * (1 - t / SHAKE_T));
  }
  if (amp < 0.5) return;
  const m = ctx.getTransform(), d = Math.hypot(m.a, m.b) || 1, ph = Math.floor(now * 40);
  const x = Math.round((rnd(ph, 1) * 2 - 1) * amp * d), y = Math.round((rnd(ph, 2) * 2 - 1) * amp * 0.6 * d);
  if (!x && !y) return;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; ctx.imageSmoothingEnabled = false;
  ctx.drawImage(ctx.canvas, x, y);
  ctx.restore();
}

function drawFire(ctx, id, w, at, now, calm, F) {
  const f = w.fire, L = st.office.byId[id] || null, t = now - f.t0;
  if (L) {                                                               // the desk is still there: chair and note
    const ts = now - spinT0(id, f);
    if (!calm && !f.calm && f.wasSeated && ts >= 0 && ts < SPIN_T && !L.desk.anchor) drawSpinChair(ctx, L.desk, ts);
    drawNote(ctx, L.desk, f.calm || calm ? 1 : easeOutCubic(clamp01((t - JUMP() - FLAIL() - (L.desk.anchor ? 0.3 : 0.05)) / NOTE_IN)));
  }
  if (calm || f.calm || !f.path) return;
  const desk = f.lounge ? deskFor(id) : L ? L.desk : null, u = unit(ctx, artScale(desk ? cubeOf(desk) : st.office.desk || 40)).u;
  const zoom = Math.max(1, Math.round((f.lounge ? loungeZoom() : st.office.zoom) || artScale(desk ? cubeOf(desk) : st.office.desk || 40)));
  const figH = F ? F.H : 26 * u, sp = F ? F.p : u;                        // figure height, smoke pixel
  // thick dark smoke trail: one puff per TRAIL_EVERY of running, each where the runner was then, at
  // shoulder height, growing and rising as it ages
  if (typeof M.fireTrail === "function" && f.runT0 != null) {
    const n0 = Math.max(0, Math.ceil((now - TRAIL_LIFE - f.runT0) / TRAIL_EVERY)), n1 = Math.floor((Math.min(now, f.end) - f.runT0) / TRAIL_EVERY);
    for (let n = n0; n <= n1; n++) {
      const ti = f.runT0 + n * TRAIL_EVERY, age = (now - ti) / TRAIL_LIFE; if (age < 0 || age >= 1) continue;
      const p = M.fireTrail(w, now, now - ti); if (!p) continue;
      if (at && F && Math.abs(p.x - at.x) < figH * 0.35 && p.y - at.y > -figH * 0.2 && p.y - at.y < figH * 1.1 && at.facing === "up") continue;   // running up: never smoke over its back
      const out = f.doorT != null && ti > f.doorT + 0.15 ? 0.35 : 1;      // thinner once outside
      const r = (figH / sp) * (0.13 + age * 0.22);
      puff(ctx, grid(p.x + (rnd(n, 7) * 2 - 1) * figH * 0.15, sp), grid(p.y - figH * (0.75 + age * 0.55), sp), sp, r, 0.85 * (1 - age * age) * out, n % 2, SOOT);
    }
  }
  // the runner: smoke rising off it while it flails, its flames, flapping arms and the "!!"
  if (at && at.fire && desk && at.alpha > 0 && F) {
    const stage = at.fire.stage, a0 = ctx.globalAlpha;
    ctx.globalAlpha = a0 * at.alpha;
    if (stage !== "run") for (let i = 0; i < 6; i++) {                     // a smoke column off the head
      const k = (now * 0.9 + i / 6) % 1;
      puff(ctx, grid(F.hx + Math.sin((now + i) * 3) * F.hw * 0.3, sp), grid(F.top - F.hw * (1.4 + k * 2.6), sp), sp, (F.hw / sp) * (0.22 + k * 0.3), 0.7 * (1 - k) * clamp01(t / 0.3), i % 2, SOOT);
    }
    if (stage === "flail" && !fxFrames && F.S) drawArms(ctx, F.S, lookOf(st.byId[id] || { id }, id), t);
    const lean = stage === "run" ? (at.facing === "left" ? -1 : at.facing === "right" ? 1 : 0) : 0;
    drawFlames(ctx, F, now, stage === "jump" ? Math.max(0.45, at.fire.k) : 1, lean);
    if (stage !== "run" || now - f.runT0 < BANG_AFTER) drawBang(ctx, F, t);
    ctx.globalAlpha = a0;
  }
  // at the door: scorch + a big smoke puff, then an ash pile that a broom sweeps away
  if (f.door && f.doorT != null && now >= f.doorT) {
    const tp = now - f.doorT, ta = tp - ASH_STAY, dx = grid(f.door.x, u), dy = grid(f.door.y - 1 * u, u);
    if (ta < ASH_SWEEP) {
      const sweep = ta > 0 ? easeInOutSine(clamp01(ta / ASH_SWEEP)) : 0, ax = dx + Math.round(sweep * 14) * u, a0 = ctx.globalAlpha;
      const A = (x, y, ww, h, c) => box(ctx, ax + x * u, dy + y * u, ww * u, h * u, c);
      const fadeIn = clamp01(tp / 0.25);
      if (!drawArt(ctx, "scorch", dx, dy, zoom, 0.9 * fadeIn * (1 - sweep))) {
        ctx.globalAlpha = a0 * 0.5 * fadeIn * (1 - sweep); box(ctx, dx - 11 * u, dy - 2 * u, 22 * u, 5 * u, "#0b0c0f"); box(ctx, dx - 8 * u, dy - 3 * u, 16 * u, 7 * u, "#0b0c0f"); ctx.globalAlpha = a0;
      }
      ctx.globalAlpha = a0 * (1 - sweep) * fadeIn;
      if (!drawArt(ctx, "ash_pile", ax, dy, zoom, (1 - sweep) * fadeIn)) {
        A(-9, 0, 19, 3, INK); A(-8, -2, 17, 3, ASH[0]); A(-6, -4, 13, 2, ASH[1]); A(-3, -5, 7, 1, ASH[2]); A(-4, 0, 3, 1, ASH[1]); A(3, -2, 3, 1, ASH[2]); A(-11, 2, 3, 1, ASH[0]); A(9, 2, 3, 1, ASH[1]);
      }
      if (tp < 1.6 && Math.floor(now * 6) % 2) { A(-1, -3, 2, 1, FLAME[1]); A(4, -1, 1, 1, FLAME[2]); }   // last embers
      ctx.globalAlpha = a0;
      if (ta > -0.3) {                                                   // the broom slides in from the left and sweeps
        const bk = ta < 0 ? easeOutCubic(clamp01((ta + 0.3) / 0.3)) : 1, out = ta > ASH_SWEEP * 0.6 ? clamp01((ta - ASH_SWEEP * 0.6) / (ASH_SWEEP * 0.4)) : 0;
        const bx = ax - (9 + Math.round((1 - bk) * 12)) * u, B = (x, y, ww, h, c) => box(ctx, bx + x * u, dy + y * u, ww * u, h * u, c);
        ctx.globalAlpha = a0 * (1 - out);
        for (let j = 0; j < 14; j++) B(-1 - Math.round(j * 0.7), -4 - j, 2, 1, j % 3 ? "#8a5a32" : "#6e4626");   // handle
        B(-4, -4, 9, 6, INK); B(-3, -3, 7, 4, "#e0b84a"); B(-3, -3, 7, 1, "#b8892e"); B(-2, 0, 1, 1, "#b8892e"); B(1, 0, 1, 1, "#b8892e");   // bristles
        ctx.globalAlpha = a0;
      }
    }
    if (tp < PUFF_T) {
      const k = tp / PUFF_T;
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + 0.4, rr = (3 + k * 14) * u, px = grid(dx + Math.cos(ang) * rr, u), py = grid(dy - 6 * u + Math.sin(ang) * rr * 0.6 - k * 10 * u, u);
        if (!drawArt(ctx, "smoke_" + Math.min(2, Math.floor(k * 3 + (i % 2) * 0.5)), px, py, zoom, 0.95 * (1 - k))) puff(ctx, px, py, u, 2.5 + k * 3.5, 0.9 * (1 - k), i % 2, SOOT);
      }
    }
  }
}

// ---------- hire ----------
// The box on a Blender desk: it lands on the desk's free corner, a plant and a mug hop out onto the
// other corner, then the box fades. false when the Blender box is not loaded (pixel art then).
function artHire(ctx, id, h, desk, at, now, calm) {
  const U = M.UNPACK || 1.3, z = desk.zoom, up = desk.facing === "up";
  if (!calm && at && at.unpack != null) { h.unpackEnd = now + (1 - clamp01(at.unpack)) * U; hires.set(id, h); }
  const t0 = calm ? h.calmT0 : h.unpackEnd; if (t0 < 0) return true;
  const stay = calm ? CALM_BOX : BOX_STAY, tail = now - t0, fade = tail > stay ? 1 - clamp01((tail - stay) / BOX_FADE) : 1;
  if (fade <= 0) { if (!calm) hires.delete(id); return true; }
  const T = calm ? U : clamp01(1 + tail / U) * U, R = deskPoint(desk, "slotR", up ? -20.9 : -14.4, 22.4), Lp = deskPoint(desk, "slotL", up ? -20.9 : -14.4, -22.4);
  const drop = easeOutCubic(clamp01(T / 0.25));
  if (!drawArt(ctx, "fly_box", R.x, R.y - (1 - drop) * 14 * z, z, fade)) return false;
  for (const [name, at0, dx] of [["prop_plant", 0.15, -5], ["prop_mug", 0.45, 7]]) {
    const e = clamp01((T - 0.25 - at0) / 0.45); if (e <= 0) continue;
    drawArt(ctx, name, R.x + (Lp.x + dx * z - R.x) * e, R.y - 6 * z + (Lp.y - R.y + 6 * z) * e - Math.sin(e * Math.PI) * 22 * z, z, fade);
  }
  return true;
}
const ITEMS = [["succulent", 0.18, 1], ["photo", 0.5, 2]];   // name, delay after the flaps open, landing slot
function drawHire(ctx, id, w, at, now, calm) {
  const L = st.office.byId[id]; if (!L) return;
  const h = hires.get(id) || { unpackEnd: -1, calmT0: -1 };
  if (L.desk.anchor && L.desk.zoom >= 1 && !(at && at.box)) { if (artHire(ctx, id, h, L.desk, at, now, calm)) return; }
  const { g, u, d, D } = deskGeo(ctx, L.desk), bs = boxSpot(g), restX = g.ox + bs.x * u, restY = g.oy + bs.y * u;
  if (calm) {                                                            // reduced motion: a static box on the desk for a while
    if (h.calmT0 < 0) return;
    const t = now - h.calmT0, a = t < CALM_BOX ? 1 : 1 - clamp01((t - CALM_BOX) / BOX_FADE);
    if (a > 0) { const a0 = ctx.globalAlpha; ctx.globalAlpha = a0 * a; drawBoxArt(ctx, snap(restX, d), snap(restY, d), u, 1); ctx.globalAlpha = a0; }
    return;
  }
  if (at && at.box && fxFrames) return;                                   // the carry frame has the box
  if (at && at.box) {                                      // in the newcomer's arms
    const S = spriteAt(ctx, L.desk, at), side = at.facing === "left" || at.facing === "right";
    const bx = S.X + (side ? (at.facing === "left" ? 0 : 10) : 5) * u, by = S.Y + (at.facing === "up" ? 6 : 12) * u;
    const a0 = ctx.globalAlpha; ctx.globalAlpha = a0 * (at.alpha == null ? 1 : at.alpha);
    drawBoxArt(ctx, grid(bx, u), grid(by, u), u, 0);
    ctx.globalAlpha = a0;
    return;
  }
  let k;                                                                 // unpack progress 0..1, then resting
  if (at && at.unpack != null) { k = clamp01(at.unpack); h.unpackEnd = now + (1 - k) * (M.UNPACK || 1.3); hires.set(id, h); }
  else if (h.unpackEnd >= 0) k = 1;
  else return;
  const tail = now - h.unpackEnd, fade = tail > BOX_STAY ? 1 - clamp01((tail - BOX_STAY) / BOX_FADE) : 1;
  if (fade <= 0) { hires.delete(id); return; }
  const T = k * (M.UNPACK || 1.3);
  // put down: the first 0.25 s the box drops from the hands onto the desk
  const drop = clamp01(T / 0.25), by = restY - Math.round((1 - easeOutCubic(drop)) * 5) * u;
  const open = clamp01((T - 0.25) / 0.2), a0 = ctx.globalAlpha;
  ctx.globalAlpha = a0 * fade;
  drawBoxArt(ctx, grid(restX, u), grid(by, u) + (drop >= 1 && T < 0.35 ? u : 0), u, open);   // a 1 px squash as it lands
  for (const [name, at0, dir] of ITEMS) {                                 // two things pop out and land beside the box
    const e = clamp01((T - 0.25 - at0) / 0.45); if (T - 0.25 - at0 < 0) continue;
    const cv = P.sprite(name, D), sw = Math.round(cv.width / D), sh = Math.round(cv.height / D);
    // land in the free desk zone left of the monitor (slot 1 then slot 2), else just left of the box; never off the desk
    // (no room for the second: it ends up propped against the front of the box)
    const zw = g.lz1 - g.lz0 + 1, lean = dir === 2 && zw < 12, want = dir === 1 ? (zw >= 6 ? g.lz0 : bs.x - 7) : lean ? bs.x + 2 : g.lz0 + 7;
    const lx = Math.max(g.dx, Math.min(g.dx + g.dw - sw, want)), x1 = g.ox + lx * u;
    const x0 = restX + (5 - sw / 2) * u, y0 = restY - sh * u + u, y1 = restY + (lean ? 8 - sh : dir === 2 ? 6 - sh : 7 - sh) * u;
    const x = x0 + (x1 - x0) * e, y = y0 + (y1 - y0) * e - Math.sin(e * Math.PI) * 9 * u;
    ctx.drawImage(cv, grid(x, u), grid(y, u), cv.width / d, cv.height / d);
    if (e >= 1 && T - 0.7 - at0 < 0.15) {                                 // sparkle where it lands
      box(ctx, grid(x, u) - u, grid(y, u) - 2 * u, u, u, "#fff0a0"); box(ctx, grid(x, u) + sw * u, grid(y, u) - 2 * u, u, u, "#fff0a0");
    }
  }
  ctx.globalAlpha = a0;
}

// ---------- entry point ----------
// o.fxFrames: true when app.js passes { fire: at.fire, box: at.box } to drawWorker, so workers.js
// draws the flail/run/carry frames; fx then skips its own flapping arms and the box in the arms
export function drawFx(ctx, now = clock(), spots = null, calm = still.matches, o = {}) {
  if (typeof spots === "boolean") { calm = spots; spots = null; }        // drawFx(ctx, now, calm) also works
  fxFrames = !!(o && o.fxFrames) && WK.WORKER_FX_FRAMES === true;
  try { shake(ctx, now, calm); } catch (e) { /* never break the frame */ }
  const jobs = [], dim = [];
  for (const [id, w] of workers) {
    try {
      const fire = w.fired && w.fire, a = st.byId[id];
      // a hired newcomer fading in (reduced motion) gets a static box
      if (calm && a && a.hired && w.phase === "fadein" && !hires.has(id)) hires.set(id, { unpackEnd: -1, calmT0: now });
      if (!fire && !w.box && !hires.has(id)) continue;
      const at = fire && fire.lounge ? loungeAt(id, now) : spots && spots.has(id) ? spots.get(id) : typeof M.spot === "function" ? M.spot(id, w, now) : null;
      const L = fire && fire.lounge ? { desk: deskFor(id) } : st.office.byId[id];
      let F = null;
      if (fire && !calm && at && at.fire && L) { F = figure(ctx, id, L.desk, at, now); const k = panicK(w.fire, now); if (k > 0) dim.push({ F, k }); }
      jobs.push({ id, w, at, fire, F });
    } catch (e) { /* an effect must never break the frame */ }
  }
  if (dim.length && !calm) { try { drawSpotlight(ctx, dim); } catch (e) { /* skip */ } }
  for (const { id, w, at, fire, F } of jobs) {
    ctx.save(); ctx.imageSmoothingEnabled = false;
    try { fire ? drawFire(ctx, id, w, at, now, calm, F) : drawHire(ctx, id, w, at, now, calm); }
    catch (e) { /* an effect must never break the frame */ }
    finally { ctx.restore(); }
  }
  for (const id of hires.keys()) if (!workers.has(id)) hires.delete(id);
}
