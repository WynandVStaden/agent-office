// Shared by the sprite modules: scale and snapping, DPR, the cubicle geometry (geo), the lead's
// virtual cubicle (cubeOf), text fitting, per-desk plate limits and the lead office door.
// Coordinates are CSS pixels; art is authored at 1x and drawn at a whole-number scale.
import { KIND } from "../kinds.js";
import * as P from "../pixels.js";

// Mutable state shared by the sprite modules: the last art scale, the DPR app.js set this frame,
// and the floor's desk edge (drawStatic, drawDecor and drawProps set it)
// movers: boxes of the people on their feet this frame (drawWorker adds them, setDpr starts a new
// frame), so drawPlate can step aside for them
export const M = { lastK: 1, dprSet: 0, deskEdge: 0, movers: [] };

export const FONT = 'ui-rounded, "SF Pro Rounded", "Segoe UI", system-ui, sans-serif';
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const TYPING = { edit: 1, run: 1, test: 1, git: 1 }, READING = { read: 1, web: 1 };
export const GLYPH_DARK = "#121a24";

// ------------------------------------------------------------------------------------------------
// Scale and snapping

// Integer CSS pixels per art pixel for a desk (cubicle) edge in CSS px. A cubicle is about 40 art px.
export function artScale(desk) {
  if (desk && Number.isInteger(desk.zoom) && desk.zoom >= 1) return (M.lastK = desk.zoom);   // Blender art
  const s = typeof desk === "number" ? desk : (desk && (desk.w || desk.desk)) || 40;
  return (M.lastK = Math.max(1, Math.round(s / 40)));
}
// Device pixel ratio: o.dpr if given, else the value app.js set with setDpr() this frame, else read
// from the context transform (getTransform allocates a DOMMatrix, so per sprite it adds up).
export function setDpr(dpr) { M.dprSet = dpr > 0 ? +dpr : 0; M.movers.length = 0; }
export const dprFromCtx = (ctx) => { const m = ctx.getTransform(); return Math.hypot(m.a, m.b) || 1; };
export const dprOf = (ctx, o) => (o && o.dpr > 0 ? o.dpr : M.dprSet || dprFromCtx(ctx));
// device pixels per art pixel (D), and the CSS size of one art pixel (u = D / dpr)
export function unit(ctx, k, o) { const d = dprOf(ctx, o), D = Math.max(1, Math.round(k * d)); return { d, D, u: D / d }; }
export const snap = (v, d) => Math.round(v * d) / d;
export const blit = (ctx, cv, x, y, d) => ctx.drawImage(cv, snap(x, d), snap(y, d), cv.width / d, cv.height / d);
export const floorScale = (floor) => { for (const s of floor.sections || []) for (const dk of s.desks || []) return artScale(dk); return M.lastK; };

// Where everything in one cubicle goes, in art px from the cubicle's snapped top-left corner.
// Down-facing desks (top row of a pod) have the worker near the aisle and the desk toward the middle
// partition, monitor seen from behind; up-facing desks are the mirror, monitor screen toward us.
// The worker sprite is 20x26 (pixels.js); wy is its top row. A down-facing worker shows head,
// shoulders and hands above the desk's far edge (the rest is behind the desk); an up-facing one sits
// below the desk with the head just under the screen.
// Desks of the lead (id "lead:...") use a virtual cubicle the size of the floor's desks, centred on
// the lead's seat, so the lead's desk and worker line up like everyone else's.
export const leadCubes = new WeakMap();
export const isLead = (desk, agent) => !!desk && ((agent && agent.role === "lead") || /^lead:/.test(String(desk.id || "")) || desk.lead === true);
export function cubeOf(desk, agent) {
  if (!isLead(desk, agent)) return desk;
  const E = M.deskEdge || Math.min(desk.w || 60, desk.h || 60);
  let c = leadCubes.get(desk);
  if (!c || c.E !== E || c.sx !== desk.seatX || c.sy !== desk.seatY) {
    c = { id: desk.id, x: Math.round(desk.seatX - E / 2), y: Math.round(desk.seatY - E * 0.3), w: E, h: E, seatX: desk.seatX, seatY: desk.seatY, facing: "down", E, sx: desk.seatX, sy: desk.seatY, lead: true };
    leadCubes.set(desk, c);
  }
  return c;
}
export function geo(desk, u, d) {
  const ox = snap(desk.x, d), oy = snap(desk.y, d), S = Math.floor(desk.w / u), V = Math.floor(desk.h / u);
  const cx = Math.round((desk.seatX - desk.x) / u), r0 = Math.round((desk.seatY - desk.y) / u);
  const down = desk.facing !== "up", dw = Math.min(S - 4, 32), dx = cx - (dw >> 1);
  const g = { ox, oy, S, V, cx, r0, down, dw, dx };
  if (down) {
    // the desk stands against the middle partition and is at most 15 rows deep; the worker sits at
    // its far edge (in big cubicles that leaves floor between the aisle and the worker's chair)
    g.front = V - 6;                                                 // desk top rows top..front-1, front face 3 rows
    g.top = Math.max(Math.max(-1, r0 - 12) + P.SIT_HANDS_ROW, g.front - 15);
    g.front = Math.max(g.front, g.top + 10);
    g.wy = g.top - P.SIT_HANDS_ROW;                                  // worker sprite top row: hands on the far edge
    g.mx = cx - 6; g.my = Math.max(g.top + 1, g.front - 10);         // monitor (back view) 12x11, toward the partition
    g.kx = cx - 5; g.ky = g.top + 1;                                 // keyboard under the hands
    g.chairY = g.wy + 5; g.chairIn = g.top - 9;
    g.mugX = cx + 8; g.mugY = g.top + 2;
    g.propY = g.front - 2;                                           // dept props stand on the near half (bottom anchored)
  } else {
    g.top = 3; g.front = clamp(r0 - 4, g.top + 6, g.top + 14);    // at most 14 rows deep
    g.mx = cx - 6; g.my = g.top - 5;                                 // monitor (front view) rises over the partition
    g.wy = Math.max(g.my + 9, g.front - 10);                         // head over the desk's front edge, below the screen
    g.kx = cx - 5; g.ky = g.front - 3;
    g.chairY = g.wy + 16; g.chairIn = g.chairY - 3;
    g.mugX = cx + 8; g.mugY = g.front - 5;
    g.propY = g.top + 7;                                             // props by the back edge (bottom anchored)
  }
  // free desk top beside the monitor: left zone and right zone (inclusive art columns)
  g.lz0 = dx + 1; g.lz1 = cx - 8; g.rz0 = cx + 7; g.rz1 = dx + dw - 2;
  return g;
}

export const painter = (ctx, ox, oy, u) => (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(ox + x * u, oy + y * u, w * u, h * u); };

// Fit text to a width: shrink from size to min, then ellipsis. Cached per (text, width, sizes).
export const fitCache = P.lru(1500);
export let measureCtx = null;
export const measurer = () => measureCtx || (measureCtx = document.createElement("canvas").getContext("2d"));
// minChars: never cut to fewer characters than this before the ellipsis (the width grows instead)
export function fitText(text, maxW, size, min, weight = 700, minChars = 0) {
  text = String(text || "");
  const key = text + "|" + Math.round(maxW) + "|" + size + "|" + min + "|" + weight + "|" + minChars;
  let r = fitCache.get(key);
  if (r) return r;
  const g = measurer();
  let fs = size;
  for (; fs >= min; fs--) { g.font = `${weight} ${fs}px ${FONT}`; if (g.measureText(text).width <= maxW) break; }
  fs = Math.max(fs, min); g.font = `${weight} ${fs}px ${FONT}`;
  let t = text;
  if (g.measureText(t).width > maxW) {
    const keep = Math.max(1, Math.min(minChars, text.length));
    while (t.length > keep && g.measureText(t + "…").width > maxW) t = t.slice(0, -1);
    if (t.length < text.length) t = t.trimEnd() + "…";          // kept whole (minChars): no ellipsis
  }
  r = { text: t, size: fs, width: g.measureText(t).width };
  fitCache.set(key, r);
  return r;
}

// Per-desk limits for name plates, worked out with the static layer (layout objects are rebuilt on
// every relayout, so a WeakMap keyed by desk never goes stale)
export const deskInfos = new WeakMap();
export const deskInfo = (dk) => { let i = deskInfos.get(dk); if (!i) deskInfos.set(dk, (i = {})); return i; };

// ------------------------------------------------------------------------------------------------
// The lead's office: a small glass-walled room by the door with one nicer desk (walnut, lamp)

// Where the lead office's doorway is (CSS px): a gap in its top glass wall, on the side toward the
// middle of the floor. A worker reporting walks to this point.
export function leadDoor(floor) {
  const L = floor && floor.lead;
  if (!L) return null;
  const left = L.x + L.w / 2 > floor.x + floor.w / 2;
  const k = M.deskEdge ? artScale(M.deskEdge) : floorScale(floor), gap = 14 * k;
  // layout gives the door in the front glass wall, on the walkway: use that one
  if (L.door && L.door.x != null && !(L.y + L.h >= floor.y + floor.h - 6)) return { x: Math.round(L.door.x), y: Math.round(L.door.y), side: "bottom" };
  return { x: Math.round(left ? L.x + 4 * k + gap / 2 : L.x + L.w - 4 * k - gap / 2), y: Math.round(L.y - 2 * k), side: left ? "left" : "right" };
}

export const kindOf = (a) => (a && KIND[a.kind] ? a.kind : "think");
