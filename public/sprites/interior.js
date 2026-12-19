// The static office: floors, walls, windows, decor, cubicles and desks, section furniture, the lead's
// glass office, doors and the cabinet. drawStatic and drawLeadOffice draw into the cached static layer;
// drawDecor, drawProp, drawDesk, drawLeadDesk, drawDoor and drawCabinet draw the live parts each frame.
import { KIND, DEPTS, STATE_COLOR } from "../kinds.js";
import * as P from "../pixels.js";
import { FONT, GLYPH_DARK, M, READING, TYPING, artScale, blit, clamp, cubeOf, deskInfo, dprFromCtx, dprOf, fitText, floorScale, geo, isLead, kindOf, leadDoor, painter, snap, unit } from "./base.js";
import { drawProjectPlaque, drawSign, drawLeadPlate } from "./text.js";
import { stampGlows } from "./effects.js";
import { drawLoungeStatic } from "./lounge.js";
import * as A from "../art.js";
export { leadDoor } from "./base.js";

// ------------------------------------------------------------------------------------------------
// Static layer: everything that only changes with the layout

export function drawStatic(ctx, office) {
  // the static layer may be drawn while the screen's DPR changes: read it from this context
  const keep = M.dprSet; M.dprSet = dprFromCtx(ctx);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // void
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = P.C.void; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.restore();
  if (office && office.floors) {
    if (office.desk) M.deskEdge = office.desk;
    const k = artScale(office.desk || 40), z = officeZoom(office);
    // Blender furniture when art.js has it and the desks are big enough for it (else the pixel art)
    ART_ON = z >= 1 && furnReady(); ART_Z = ART_ON ? z : 0;
    lastStatic = { ctx, office };
    for (const f of office.floors) {
      if (ART_ON) { try { drawFloorArt(ctx, f, z, k); continue; } catch (e) { console.warn("interior: Blender floor failed, pixel art instead", e); ART_ON = false; ART_Z = 0; } }
      drawFloorStatic(ctx, f, k);
    }
    if (office.lounge) drawLoungeStatic(ctx, office.lounge);
  }
  ctx.restore();
  M.dprSet = keep;
}

function drawFloorStatic(ctx, f, k) {
  const { d, D, u } = unit(ctx, k);
  const x = snap(f.x, d), y = snap(f.y, d), w = snap(f.x + f.w, d) - x, h = snap(f.y + f.h, d) - y;
  const secTop = f.sections && f.sections.length ? Math.min(...f.sections.map((s) => s.y)) : f.y + 40;
  const band = Math.max(8 * u, secTop - f.y);
  let faceB = y + clamp(Math.round(band * 0.6 / u), 8, Math.max(8, Math.floor(band / u) - 3)) * u;
  if (f.windows && f.windows.length) faceB = Math.max(faceB, snap(Math.max(...f.windows.map((wi) => wi.y + wi.h)), d) + 2 * u);
  const wt = 3 * u, cap = 2 * u;

  // floor tiles
  ctx.save();
  ctx.beginPath(); ctx.rect(x, faceB, w, y + h - faceB); ctx.clip();
  const blk = P.floorBlock(D), bw = blk.width / d;
  for (let ty = y; ty < y + h; ty += bw) for (let tx = x; tx < x + w; tx += bw) ctx.drawImage(blk, tx, ty, bw, bw);
  ctx.restore();

  // section floors: a material per department (section.floor), edged by a dark threshold strip
  for (const sec of f.sections || []) {
    const mat = sec.floor || P.FLOOR_OF[sec.dept] || "carpet";
    const sx = snap(sec.x, d), sy = snap(sec.y, d), sw = snap(sec.x + sec.w, d) - sx, sh = snap(sec.y + sec.h, d) - sy;
    ctx.save();
    ctx.beginPath(); ctx.rect(sx, sy, sw, sh); ctx.clip();
    const mb = P.materialBlock(mat, D), mw = mb.width / d;
    for (let ty = sy; ty < sy + sh; ty += mw) for (let tx = sx; tx < sx + sw; tx += mw) ctx.drawImage(mb, tx, ty, mw, mw);
    ctx.restore();
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(sx, sy, sw, u); ctx.fillRect(sx, sy + sh - u, sw, u); ctx.fillRect(sx, sy, u, sh); ctx.fillRect(sx + sw - u, sy, u, sh);
    ctx.fillStyle = "rgba(255,255,255,0.035)"; ctx.fillRect(sx + u, sy + u, sw - 2 * u, u);
  }

  // walls: back wall face with windows, side walls and the near wall with the door gap
  const A = painter(ctx, x, y, u);
  ctx.fillStyle = P.C.wallFace; ctx.fillRect(x, y, w, faceB - y);
  ctx.fillStyle = P.mix(P.C.wallFace, P.C.ink, 0.25);
  for (let px = x + 24 * u; px < x + w - wt; px += 24 * u) ctx.fillRect(px, y + cap, u, faceB - y - cap);   // panel seams
  ctx.fillStyle = P.C.base; ctx.fillRect(x, faceB - u, w, u);                                                 // baseboard
  ctx.fillStyle = P.C.wallCap; ctx.fillRect(x, y, w, cap);
  ctx.fillStyle = P.C.wallHi; ctx.fillRect(x, y, w, u);
  const windows = f.windows && f.windows.length ? f.windows : defaultWindows(f, x, y, w, faceB, u);
  windows.forEach((wi, i) => drawWindow(ctx, wi, d, u, P.hash((f.project || "") + i)));
  // side walls
  for (const sx of [x, x + w - wt]) {
    ctx.fillStyle = P.C.ink; ctx.fillRect(sx, y, wt, h);
    ctx.fillStyle = P.C.wallCap; ctx.fillRect(sx + u, y, u, h);
    ctx.fillStyle = P.C.wallHi; ctx.fillRect(sx + (sx === x ? 2 * u : 0), y, u, h);
  }
  // near wall (bottom) with the door gap and jambs
  const door = f.door || { x: x + w / 2, y: y + h }, gx0 = snap(door.x, d) - 12 * u, gx1 = gx0 + 24 * u, by = y + h - wt;
  const nearWall = (a, b) => { if (b <= a) return; ctx.fillStyle = P.C.ink; ctx.fillRect(a, by, b - a, wt); ctx.fillStyle = P.C.wallCap; ctx.fillRect(a, by + u, b - a, u); ctx.fillStyle = P.C.wallHi; ctx.fillRect(a, by + u, b - a, Math.min(u, wt)); };
  nearWall(x, gx0); nearWall(gx1, x + w);
  // door mat inside the doorway, jambs either side
  const DA = painter(ctx, gx0, by, u);
  DA(3, -6, 18, 5, P.C.ink); DA(4, -5, 16, 3, "#4a2f25"); DA(5, -4, 14, 1, "#6b4434");
  for (const jx of [-2, 24]) { DA(jx, -3, 2, 6, P.C.ink); DA(jx + (jx < 0 ? 1 : 0), -2, 1, 5, P.C.wallHi); }

  // decor in the free floor space (plants sway: drawDecor draws them live)
  for (const it of f.decor || []) drawDecorItem(ctx, it, d, D, u);

  // department furniture (bookshelves, racks, boards...) in each section's free space
  for (const sec of f.sections || []) for (const pr of sec.props || []) drawPropArt(ctx, pr, d, D, u, 0, false);

  // cubicles: top-row desks, then the middle partitions and side walls, then bottom-row desks
  for (const s of f.sections || []) drawPods(ctx, s, d, D, u);

  // cabinet body (closed); drawCabinet draws the drawer over it
  if (f.cabinet) blit(ctx, P.sprite("cabinet", D), f.cabinet.x - 6 * u, f.cabinet.y - 9 * u, d);

  // ambient night tint over the whole floor (spec d.2)
  ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = P.rgba(P.C.night, 0.18); ctx.fillRect(x, y, w, h); ctx.restore();

  // project plaque on the back wall, section signs (text after the tint so it stays bright)
  drawProjectPlaque(ctx, f, x + wt + 4 * u, y + cap + u, faceB - y - cap - 3 * u, d, u, windows);
  drawSigns(ctx, f, d, u);
}

// Section signs (a sign may run into the free gap on its right) and the name plate limits
function drawSigns(ctx, f, d, u) {
  for (const s of f.sections || []) {
    // a sign may run past its section into the free gap on the right (never onto the next sign)
    let lim = f.x + f.w - 8;
    for (const o of f.sections) if (o !== s && o.x >= s.x + s.w - 1 && o.y < s.y + 24 && o.y + 24 > s.y) lim = Math.min(lim, o.x - 6);
    const L = f.lead;                                             // nor onto the lead office and its LEAD sign
    if (L && L.x >= s.x + s.w - 1 && L.y - (L.wallH || 0) - 32 < s.y + 30 && L.y + L.h > s.y) lim = Math.min(lim, L.x - 6);
    const box = drawSign(ctx, s, d, u, Math.max(s.x + s.w, lim));
    // name plates of desks under the sign stay below it
    for (const dk of s.desks || []) if (dk.x < box.x + box.w && dk.x + dk.w > box.x) deskInfo(dk).top = box.y + box.h + 2;
  }
  plateLimits(f);
}

// Below an up-facing (bottom row) desk: the next desk down in the same column (its plate hangs up
// to 0.8 of a plate into the aisle), the next section's sign, or the near wall
function plateLimits(f) {
  const all = [];
  for (const s of f.sections || []) for (const dk of s.desks || []) all.push(dk);
  for (const dk of all) {
    if (dk.facing !== "up") continue;
    const yb = dk.y + dk.h, ov = (a) => a.x < dk.x + dk.w - 1 && a.x + a.w > dk.x + 1;
    let next = Infinity, hard = f.y + f.h - 8;
    for (const o of all) if (o !== dk && o.y >= yb - 1 && ov(o)) next = Math.min(next, o.y);
    for (const s of f.sections || []) if (s.y >= yb - 1 && ov(s)) hard = Math.min(hard, s.y);
    const i = deskInfo(dk); i.next = next; i.hard = hard;
  }
}

function defaultWindows(f, x, y, w, faceB, u) {
  const out = [], ww = 18 * u, wh = Math.max(4 * u, faceB - y - 6 * u), gap = Math.round(ww * 1.9);
  for (let wx = x + Math.max(w * 0.34, 60); wx + ww < x + w - Math.max(w * 0.14, 50); wx += gap) out.push({ x: wx, y: y + 3 * u, w: ww, h: wh });
  return out;
}

function drawWindow(ctx, wi, d, u, seed) {
  const x = snap(wi.x, d), y = snap(wi.y, d), w = Math.max(6, Math.round(wi.w / u)), h = Math.max(4, Math.round(wi.h / u));
  const A = painter(ctx, x, y, u);
  A(0, 0, w, h, P.C.ink);
  A(1, 1, w - 2, h - 2, P.C.wallHi);
  const gx = 2, gy = 2, gw = w - 4, gh = h - 4;
  if (gw < 1 || gh < 1) return;
  // night sky in three flat bands, lighter toward the horizon
  const b1 = Math.ceil(gh / 3), b2 = Math.ceil(gh * 2 / 3);
  A(gx, gy, gw, gh, "#142445"); A(gx, gy, gw, b2, "#101d3a"); A(gx, gy, gw, b1, "#0d1730");
  // a few stars
  for (let i = 0; i < 3; i++) { const hs = P.hash(seed + ":" + i); A(gx + (hs % gw), gy + ((hs >>> 8) % Math.max(1, b2 - 1)), 1, 1, i ? "#5d6f8f" : "#9fb0cc"); }
  // distant skyline with a few warm windows
  for (let bx = 0; bx < gw;) {
    const hs = P.hash(seed + "b" + bx), bw = 2 + (hs % 4), bh = Math.min(gh - 1, 1 + ((hs >>> 4) % Math.max(1, Math.ceil(gh * 0.4))));
    A(gx + bx, gy + gh - bh, Math.min(bw, gw - bx), bh, "#0a101c");
    if (bh > 2 && (hs >>> 9) % 3 === 0) A(gx + bx + 1, gy + gh - bh + 1, 1, 1, "#8a7553");
    bx += bw;
  }
  // mullion and sill
  A(gx + (gw >> 1), gy, 1, gh, P.C.wallHi);
  A(0, h, w, 1, P.C.ink); A(1, h - 1, w - 2, 1, P.mix(P.C.wallHi, "#ffffff", 0.12));
}

function drawDecorItem(ctx, it, d, D, u) {
  const name = it.type === "water" ? "water" : it.type === "printer" ? "printer" : it.type === "sofa" ? "sofa" : null;
  if (!name) return;
  const cv = P.sprite(name, D), sw = cv.width / d, sh = cv.height / d;
  blit(ctx, P.sprite("shadow", D), it.x - 6 * u, it.y + sh / 2 - 2 * u, d);
  blit(ctx, cv, it.x - sw / 2, it.y - sh / 2, d);
}

// Animated decor, drawn live each frame (app.js calls it after drawLights): plants sway between two
// frames on a 3s period, offset per plant; a bubble rises in the water cooler bottle now and then.
// still (reduced motion): plants hold their first frame, no bubbles.
export function drawDecor(ctx, office, t = 0, still = false) {
  if (!office || !office.floors || !office.desk) return;
  M.deskEdge = office.desk;
  if (artLive()) { drawDecorArt(ctx, office, t, still); return; }
  const k = artScale(office.desk), { d, D, u } = unit(ctx, k);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  for (const f of office.floors) for (const it of f.decor || []) {
    const ph = (P.hash(it.x + "," + it.y) % 1000) / 1000;
    if (it.type === "plant") {
      const fr = still ? 0 : Math.floor((t || 0) / 1.5 + ph * 2) % 2;
      const cv = P.sprite("plantN" + fr, D), sw = cv.width / d, sh = cv.height / d;
      blit(ctx, P.sprite("shadow", D), it.x - 6 * u, it.y + sh / 2 - 2 * u, d);
      blit(ctx, cv, it.x - sw / 2, it.y - sh / 2, d);
    } else if (it.type === "water" && !still) {
      const cv = P.sprite("water", D), ox = snap(it.x - cv.width / d / 2, d), oy = snap(it.y - cv.height / d / 2, d);
      const p = ((t || 0) + ph * 4) % 4;                       // one bubble every 4s, rising for 1.2s
      if (p < 1.2) {
        const by = 5 - Math.floor(p / 1.2 * 5), bx = 3 + (Math.floor(p * 3) % 2);
        ctx.fillStyle = "rgba(232,246,255,0.85)"; ctx.fillRect(ox + bx * u, oy + by * u, u, u);
      }
    }
  }
  ctx.restore();
}

function drawPods(ctx, s, d, D, u) {
  const c = s.color || (DEPTS[s.dept] || DEPTS.general).color, desks = s.desks || [];
  const tops = desks.filter((dk) => dk.facing !== "up"), bottoms = desks.filter((dk) => dk.facing === "up");
  for (const dk of tops) drawDeskStatic(ctx, dk, d, D, u, s.dept);
  // middle partition along the bottom of each top-row cubicle, dept stripe on its top edge
  for (const dk of tops) {
    const x0 = snap(dk.x, d), x1 = snap(dk.x + dk.w, d), yb = snap(dk.y + dk.h, d);
    const row = (r, n, col) => { ctx.fillStyle = col; ctx.fillRect(x0, yb + r * u, x1 - x0, n * u); };
    row(-3, 1, P.C.ink); row(-2, 1, P.C.partHi); row(-1, 1, P.C.partTop); row(0, 2, P.C.partFace); row(2, 1, P.C.ink);
  }
  // side walls on every column boundary of a pod, from the middle partition toward both aisles
  const seen = new Set();
  for (const dk of tops) {
    const below = bottoms.find((b) => b.x === dk.x && Math.abs(b.y - (dk.y + dk.h)) < 2);
    const hasRight = tops.some((t) => t.y === dk.y && Math.abs(t.x - (dk.x + dk.w)) < 2);
    for (const bx of hasRight ? [dk.x] : [dk.x, dk.x + dk.w]) {
      const key = Math.round(bx) + "|" + Math.round(dk.y);
      if (seen.has(key)) continue; seen.add(key);
      const V = Math.floor(dk.h / u), L = Math.round(V * 0.55), yb = snap(dk.y + dk.h, d);
      const rightBelow = below || bottoms.some((b) => Math.abs(b.y - (dk.y + dk.h)) < 2 && (Math.abs(b.x - bx) < 2 || Math.abs(b.x + b.w - bx) < 2));
      const down = rightBelow ? L : 3;
      const A = painter(ctx, snap(bx, d), yb, u);
      A(-2, -L, 4, L + down + 1, P.C.ink);
      A(-1, -L + 1, 2, L + down - 3, P.C.partTop);
      A(-1, -L + 1, 1, L + down - 3, P.C.partHi);
      A(-1, down - 2, 2, 2, P.C.partFace);
    }
  }
  for (const dk of bottoms) drawDeskStatic(ctx, dk, d, D, u, s.dept);
}

// Department desk props: one in the free desk top left of the monitor, one right of it when there is
// room (else a mug goes there on some desks, drawn live by drawDesk with its steam)
const DESK_SET = {
  research: ["rbooks", "succulent"], frontend: ["tablet", "photo"], backend: ["monitor2"], data: ["chart", "succulent"],
  qa: ["clipboard"], security: ["padlock", "books"], review: ["printouts"], docs: ["notebook", "tea"], ops: ["box"],
  general: ["photo"], lead: ["lamp", "photo"],
};
const MUG_ALWAYS = { general: 1, backend: 1, lead: 1 };
const propCache = new WeakMap();
export function deskProps(desk, dept, g) {
  let r = propCache.get(desk);
  if (r && r.S === g.S && r.dept === dept) return r;
  const set = DESK_SET[dept] || DESK_SET.general, items = [], ph = P.hash(desk.id || "");
  const zones = [[g.lz0, g.lz1], [g.rz0, g.rz1]];
  const place = (name, z) => {
    const sz = P.spriteSize(name), cw = sz.w - 2, [z0, z1] = z;
    if (cw > z1 - z0 + 1) return null;
    const it = { name, x: z0 - 1 + ((z1 - z0 + 1 - cw) >> 1), y: g.propY - sz.h + 1 };
    items.push(it);
    return it;
  };
  const nm = (n) => (n === "monitor2" ? (g.down ? "monitor2B" : "monitor2F") : n);
  place(nm(set[0]), zones[0]);
  let right = set[1] ? place(nm(set[1]), zones[1]) : null, mug = null, steam = null;
  if (right && right.name === "tea") steam = { x: right.x + 2, y: right.y - 5 };
  if (!right && (MUG_ALWAYS[dept] || ph % 3 === 0) && g.rz1 - g.rz0 + 1 >= 5) {
    mug = { x: g.rz0 - 1 + ((g.rz1 - g.rz0 + 1 - 5) >> 1), y: g.down ? g.top + 2 : g.front - 5 };
    steam = { x: mug.x + 2, y: mug.y - 6 };
  }
  r = { S: g.S, dept, items, mug, steam };
  propCache.set(desk, r);
  return r;
}

const WOOD = { top: P.C.deskTop, front: P.C.deskFront, hi: P.C.deskHi };
const WALNUT = { top: "#4a3022", front: "#2e1d14", hi: "#654332" };
export function drawDeskStatic(ctx, desk, d, D, u, dept, wood = WOOD) {
  const g = geo(desk, u, d), A = painter(ctx, g.ox, g.oy, u);
  const { dx, dw, top, front } = g;
  // desk: outline, top, lip highlight, a little wood grain, front face
  A(dx - 1, top - 1, dw + 2, front - top + 4, P.C.ink);
  A(dx, top, dw, front - top, wood.top);
  A(dx, top, dw, 1, wood.hi); A(dx, top, 1, front - top, wood.hi);
  const grain = P.mix(wood.top, wood.front, 0.45), hs = P.hash(desk.id || "");
  for (let i = 0; i < 2; i++) { const gy = top + 2 + ((hs >>> (i * 5)) % Math.max(1, front - top - 3)), gx = dx + 2 + ((hs >>> (i * 7 + 3)) % Math.max(1, dw - 12)); A(gx, gy, 8 + (i * 3), 1, grain); }
  A(dx, front - 1, dw, 1, wood.hi);
  A(dx, front, dw, 3, wood.front);
  A(dx + dw - 1, front, 1, 3, P.mix(wood.front, P.C.ink, 0.35));
  // keyboard and mouse
  A(g.kx - 1, g.ky - 1, 12, 4, P.C.ink); A(g.kx, g.ky, 10, 2, "#2a3340"); A(g.kx, g.ky, 10, 1, "#3a4555");
  A(g.kx + 12, g.ky, 2, 2, P.C.ink); A(g.kx + 12, g.ky, 1, 1, "#5b6676");
  // department props on the desk top
  for (const it of deskProps(desk, dept, g).items) blit(ctx, P.sprite(it.name, D), g.ox + it.x * u, g.oy + it.y * u, d);
  // monitor bezel, screen off
  blit(ctx, P.sprite(g.down ? "monitorBack" : "monitorFront", D), g.ox + g.mx * u, g.oy + g.my * u, d);
}

// ------------------------------------------------------------------------------------------------
// Section furniture (section.props: { type, x, y, w, h } in CSS px). Drawn into the static layer;
// drawProp adds the live bits (server LEDs). Everything is drawn in art px fitted to the box.

const BOOK = ["#6b4a5a", "#4a5f7a", "#7a6a45", "#4f6b55", "#7a4a3a", "#5a5470", "#8a7a5a", "#3f5a5a"];
const CARD = ["#b9798f", "#c9ad6c", "#6fa9a5", "#aab1ba", "#8e7cb8"];
function drawPropArt(ctx, pr, d, D, u, t, live) {
  const x = snap(pr.x, d), y = snap(pr.y, d), W = Math.max(6, Math.floor(pr.w / u)), H = Math.max(6, Math.floor(pr.h / u));
  const A = painter(ctx, x, y, u), hs = P.hash(pr.type + ":" + Math.round(pr.x) + "," + Math.round(pr.y)), ink = P.C.ink;
  const rnd = (i) => P.hash(hs + ":" + i);
  const shadow = () => { if (!live) { ctx.fillStyle = "rgba(0,0,0,0.28)"; ctx.fillRect(x + u, y + H * u, (W - 1) * u, u); } };
  switch (pr.type) {
    case "bookshelf": case "shelving": {
      if (live) return;
      const metal = pr.type === "shelving", frame = metal ? "#5b6573" : "#4a3626", cap = metal ? "#76818f" : "#5e4632", back = metal ? "#1b2129" : "#2a1f17";
      shadow(); A(0, 0, W, H, ink); A(1, 1, W - 2, H - 2, frame); A(1, 1, W - 2, 1, cap); A(2, 2, W - 4, H - 4, back);
      if (metal) { A(1, 1, 1, H - 2, cap); A(W - 2, 1, 1, H - 2, "#3f4853"); }
      let i = 0;
      for (let sy = 2; sy + 5 <= H - 2; sy += 6) {
        A(2, sy + 5, W - 4, 1, cap);
        for (let bx = 3; bx < W - 3;) {
          const r = rnd(i++);
          if (metal) {
            const bw = Math.min(W - 3 - bx, 4 + (r % 3)), bh = 3 + ((r >>> 3) % 2);
            if (bw >= 3 && (r >>> 6) % 5) { const col = (r >>> 9) % 2 ? "#8a6a45" : "#7a5c3a"; A(bx, sy + 5 - bh, bw, bh, col); A(bx, sy + 5 - bh, bw, 1, P.mix(col, "#f4f1e8", 0.15)); A(bx + (bw >> 1), sy + 5 - bh, 1, bh, "#c9b48a"); if ((r >>> 12) % 3 === 0) A(bx + 1, sy + 6 - bh + 1, 1, 1, "#d8d0bc"); }
            bx += Math.max(2, bw) + 1;
          } else {
            const bw = 1 + ((r >>> 2) % 2), bh = 3 + ((r >>> 4) % 3);
            if ((r >>> 7) % 9 === 0) { bx += 2; continue; }
            const col = BOOK[(r >>> 9) % BOOK.length];
            A(bx, sy + 5 - bh, Math.min(bw, W - 3 - bx), bh, col);
            A(bx, sy + 5 - bh, 1, 1, P.mix(col, "#f4f1e8", 0.25));
            bx += bw;
          }
        }
      }
      return;
    }
    case "moodboard": {
      if (live) return;
      const bh = H - 3;
      shadow(); A(2, bh, 1, 3, ink); A(W - 3, bh, 1, 3, ink);
      A(0, 0, W, bh, ink); A(1, 1, W - 2, bh - 2, "#4a3626"); A(2, 2, W - 4, bh - 4, "#6f5538");
      for (let i = 0; i < (W * bh) / 10; i++) { const r = rnd("c" + i); A(2 + (r % Math.max(1, W - 4)), 2 + ((r >>> 8) % Math.max(1, bh - 4)), 1, 1, "#62492f"); }
      let i = 0;
      for (let cy = 3; cy + 3 <= bh - 2; cy += 5) for (let cx = 3; cx + 4 <= W - 2; cx += 6) {
        const r = rnd("k" + i++); if (r % 5 === 0) continue;
        const col = CARD[(r >>> 3) % CARD.length], ox = (r >>> 6) % 2;
        A(cx + ox, cy, 4, 3, col); A(cx + ox, cy + 2, 4, 1, P.mix(col, ink, 0.25)); A(cx + ox + 1, cy, 1, 1, "#d9534f");
      }
      return;
    }
    case "rack": {
      const n = Math.max(1, Math.floor((W + 1) / 11)), rw = Math.floor((W - (n - 1)) / n);
      for (let k = 0; k < n; k++) {
        const ox = k * (rw + 1), B = painter(ctx, x + ox * u, y, u);
        if (!live) {
          if (k === 0) shadow();
          B(0, 0, rw, H, ink); B(1, 1, rw - 2, H - 2, "#1b2028"); B(1, 1, rw - 2, 1, "#2c3440");
          for (let sy = 2; sy + 2 < H - 1; sy += 3) { B(2, sy, rw - 4, 2, "#232a34"); B(2, sy + 2, rw - 4, 1, "#151a21"); for (let vx = 3; vx < rw - 5; vx += 2) B(vx, sy, 1, 1, "#2f3844"); B(rw - 4, sy, 1, 1, "#2a4a36"); }
        } else {
          let j = 0;
          for (let sy = 2; sy + 2 < H - 1; sy += 3) {
            const r = rnd(k * 31 + j++), per = 0.4 + (r % 7) / 5, on = Math.floor((t || 0) / per + (r % 10)) % 3 !== 0;
            if (on) B(rw - 4, sy, 1, 1, (r >>> 5) % 6 === 0 ? "#e0b050" : "#5fd38a");
            if ((r >>> 9) % 3 === 0 && Math.floor((t || 0) * 3 + r) % 2) B(rw - 5, sy + 1, 1, 1, "#5fb8ff");
          }
        }
      }
      return;
    }
    case "chartboard": case "whiteboard": {
      if (live) return;
      const bh = H - 3;
      shadow(); A(2, bh, 1, 3, ink); A(W - 3, bh, 1, 3, ink); A(1, bh + 2, W - 2, 1, ink);
      A(0, 0, W, bh, ink); A(1, 1, W - 2, bh - 2, "#5b6573"); A(2, 2, W - 4, bh - 4, "#8f99a4"); A(2, 2, W - 4, 1, "#a3acb6");
      A(2, bh - 2, W - 4, 1, "#6f7984");                                        // marker tray
      if (pr.type === "chartboard") {
        const bx0 = 4, by1 = bh - 4, top = 4, hgt = Math.max(2, by1 - top);
        A(bx0 - 1, top, 1, hgt + 1, "#4a5360"); A(bx0 - 1, by1, W - 8, 1, "#4a5360");
        let i = 0;
        for (let bx = bx0 + 1; bx + 2 < W - 4; bx += 3) { const r = rnd("b" + i++), bhh = 1 + (r % Math.max(1, hgt - 1)); A(bx, by1 - bhh, 2, bhh, i % 3 ? "#2f8a82" : "#3f6fa8"); }
        let py = top + 2;
        for (let lx = bx0 + 1; lx < W - 5; lx++) { const r = rnd("l" + lx); py = clamp(py + ((r % 3) - 1), top, by1 - 2); A(lx, py, 1, 1, "#c0603c"); }
      } else {
        let i = 0;
        for (let ly = 4; ly + 2 <= bh - 3; ly += 3) {
          const r = rnd("w" + i++), len = Math.max(3, Math.min(W - 12, 5 + (r % Math.max(1, W - 14))));
          A(4, ly, 2, 2, "#5b6573"); if (r % 4) { A(4, ly + 1, 1, 1, "#3f8f4f"); A(5, ly, 1, 1, "#3f8f4f"); } else { A(4, ly, 1, 1, "#b0483f"); A(5, ly + 1, 1, 1, "#b0483f"); }
          A(8, ly + 1, len, 1, i % 2 ? "#3e5f8f" : "#4a5360");
        }
      }
      return;
    }
    case "locker": {
      if (live) return;
      const n = Math.max(2, Math.floor(W / 7)), dw = Math.floor(W / n);
      shadow(); A(0, 0, n * dw, H, ink);
      for (let k = 0; k < n; k++) {
        const ox = k * dw;
        A(ox + 1, 1, dw - 1, H - 2, "#3e4a5a"); A(ox + 1, 1, dw - 1, 1, "#4f5d70"); A(ox + dw - 1, 1, 1, H - 2, "#2f3946");
        for (let v = 0; v < 3; v++) A(ox + 2, 3 + v * 2, dw - 4, 1, "#2a333f");
        A(ox + dw - 3, Math.floor(H / 2), 1, 2, "#97a4b4");
        if (rnd(k) % 3 === 0) { A(ox + dw - 4, Math.floor(H / 2) + 2, 2, 2, "#d6a64a"); A(ox + dw - 4, Math.floor(H / 2) + 1, 1, 1, "#9aa5b1"); }
      }
      return;
    }
    case "longtable": {
      if (live) return;
      const tw = W - 2, th = Math.max(4, H - 10), ty = Math.floor((H - th) / 2) - 1;
      const chairs = Math.max(1, Math.floor((tw - 2) / 9));
      for (let k = 0; k < chairs; k++) {
        const cx = 1 + Math.floor((k + 0.5) * (tw / chairs)) - 3;
        A(cx, ty - 4, 7, 4, ink); A(cx + 1, ty - 3, 5, 2, "#3e4b5e"); A(cx + 1, ty - 3, 5, 1, "#4d5c72");
        A(cx, ty + th + 3, 7, 4, ink); A(cx + 1, ty + th + 4, 5, 2, "#2d3644");
      }
      A(0, ty - 1, W, th + 5, ink); A(1, ty, tw, th, P.C.deskTop); A(1, ty, tw, 1, P.C.deskHi); A(1, ty + th, tw, 3, P.C.deskFront);
      let i = 0;
      for (let px = 3; px + 4 < W - 2; px += 6) {
        const r = rnd("p" + i++);
        if (r % 3 === 0) { A(px, ty + 1, 5, 3, "#1b2028"); A(px + 1, ty + 1, 3, 2, "#3a5060"); }
        else { A(px, ty + 1 + (r >>> 4) % 2, 3, 3, P.C.paperShade); A(px, ty + 1 + (r >>> 4) % 2, 3, 2, P.C.paper); if (r % 4 === 1) A(px + 1, ty + 2, 1, 1, "#c04a45"); }
      }
      return;
    }
    case "plant": {
      if (live) return;
      const cv = P.sprite("plantN0", D), sw = cv.width / d, sh = cv.height / d, n = W >= 30 ? 2 : 1;
      for (let k = 0; k < n; k++) {
        const cx = x + ((k + 0.5) * W * u) / n, by = y + H * u;
        blit(ctx, P.sprite("shadow", D), cx - 6 * u, by - 3 * u, d);
        blit(ctx, cv, cx - sw / 2, by - sh, d);
      }
      return;
    }
    default:
      return;
  }
}

// Live bits of a section prop (blinking server LEDs); everything else is in the static layer
export function drawProp(ctx, prop, t = 0, o) {
  if (prop && artLive()) { drawPropLive(ctx, prop, t, o); return; }
  if (!prop || prop.type !== "rack" || (o && o.still)) return;
  const k = M.deskEdge ? artScale(M.deskEdge) : M.lastK, { d, D, u } = unit(ctx, k, o);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  drawPropArt(ctx, prop, d, D, u, t, true);
  ctx.restore();
}
// All section props of an office (convenience for app.js)
export function drawProps(ctx, office, t = 0, o) {
  if (!office || !office.floors) return;
  if (office.desk) M.deskEdge = office.desk;
  for (const f of office.floors) for (const s of f.sections || []) for (const pr of s.props || []) drawProp(ctx, pr, t, o);
}

function drawLeadOfficeArt(ctx, f, d, D, u) {
  const L = f.lead, x = snap(L.x, d), y = snap(L.y, d), Wd = Math.floor(L.w / u), Hd = Math.floor(L.h / u);
  const A = painter(ctx, x, y, u);
  const nearWall = L.y + L.h >= f.y + f.h - 6;
  // floor: a warm rug with a border
  A(0, 0, Wd, Hd, "#1d1a1f");
  A(3, 3, Wd - 6, Hd - 6 - (nearWall ? 1 : 0), "#3a2f36"); A(4, 4, Wd - 8, Hd - 8 - (nearWall ? 1 : 0), "#2b2329");
  for (let ry = 6; ry < Hd - 6; ry += 4) A(5, ry, Wd - 10, 1, "#2f262d");
  // desk (virtual cubicle around the seat, the same one drawWorker uses)
  const cube = cubeOf(L, { role: "lead" });
  drawDeskStatic(ctx, cube, d, D, u, "lead", WALNUT);
  // a plant in the corner away from the door
  const door = leadDoor(f), plantLeft = door && door.side === "right";
  const pc = P.sprite("plantN0", D), pw = pc.width / d, ph = pc.height / d;
  const px = plantLeft ? x + 3 * u : x + Wd * u - 3 * u - pw, py = door && door.side === "bottom" ? y + Hd * u - 4 * u - ph : y + 9 * u;
  if (Hd * u > ph + 8 * u) { blit(ctx, P.sprite("shadow", D), px + pw / 2 - 6 * u, py + ph - 3 * u, d); blit(ctx, pc, px, py, d); }
  // glass walls: top, left, right (and bottom unless it is the floor's near wall); doorway in the top
  const glass = (gx, gy, gw, gh, horiz) => {
    A(gx, gy, gw, gh, P.C.ink);
    if (horiz) { A(gx, gy, gw, 1, "#9cc0d4"); A(gx, gy + 1, gw, gh - 2, "#3d5b6e"); }
    else { A(gx, gy, 1, gh, "#9cc0d4"); A(gx + 1, gy, gw - 2, gh, "#3d5b6e"); }
  };
  const gap = 14, bottom = door && door.side === "bottom";
  const gx0 = bottom ? clamp(Math.round((door.x - x) / u - gap / 2), 4, Wd - 4 - gap) : door && door.side === "left" ? 4 : Wd - 4 - gap;
  const wy = bottom ? Hd - 3 : 0;                                       // the wall that holds the doorway
  if (bottom) glass(0, 0, Wd, 3, true);
  else { glass(0, 0, gx0, 3, true); glass(gx0 + gap, 0, Wd - gx0 - gap, 3, true); }
  glass(0, 0, 3, Hd, false); glass(Wd - 3, 0, 3, Hd, false);
  if (bottom) { glass(0, wy, gx0, 3, true); glass(gx0 + gap, wy, Wd - gx0 - gap, 3, true); }
  else if (!nearWall) glass(0, Hd - 3, Wd, 3, true);
  // mullions
  for (let mx = 12; mx < Wd - 4; mx += 16) {
    if (bottom || mx < gx0 - 1 || mx > gx0 + gap) A(mx, 0, 2, 3, "#5b6f80");
    if (bottom && (mx < gx0 - 1 || mx > gx0 + gap)) A(mx, wy, 2, 3, "#5b6f80");
  }
  for (let my = 12; my < Hd - 4; my += 16) { A(0, my, 3, 2, "#5b6f80"); A(Wd - 3, my, 3, 2, "#5b6f80"); }
  // door posts
  A(gx0 - 1, wy - 1, 2, 5, "#5b6f80"); A(gx0 + gap - 1, wy - 1, 2, 5, "#5b6f80");
}

// The lead's office for one floor (floor.lead): rug, walnut desk with lamp and monitor, glass walls
// with a doorway (leadDoor), and the "LEAD" sign. Static: draw it into the static layer after
// drawStatic (drawStatic leaves it out), not every frame. It carries the same night tint.
export function drawLeadOffice(ctx, floor, o) {
  if (!floor || !floor.lead) return;
  const keep = M.dprSet; if (!(o && o.dpr)) M.dprSet = dprFromCtx(ctx);
  const k = M.deskEdge ? artScale(M.deskEdge) : floorScale(floor), { d, D, u } = unit(ctx, k, o);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  let art = false;
  if (artLive()) { try { drawLeadRoomArt(ctx, floor, ART_Z, d); art = true; } catch (e) { console.warn("interior: Blender lead office failed", e); } }
  if (!art) drawLeadOfficeArt(ctx, floor, d, D, u);
  const L = floor.lead;
  ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = P.rgba(P.C.night, art ? 0.1 : 0.18);
  ctx.fillRect(snap(L.x, d) - 2 * u, snap(L.y, d) - 2 * u, L.w + 4 * u, L.h + 4 * u); ctx.restore();
  drawLeadPlate(ctx, floor, d, u);
  ctx.restore();
  M.dprSet = keep;
}
// The live parts of the lead's desk (lit monitor, mug and steam), drawn after the lead worker
export function drawLeadDesk(ctx, floor, agent, t, o = {}) {
  if (!floor || !floor.lead) return;
  if (artLive() && drawLeadDeskArt(ctx, floor, agent, t, o)) return;
  drawDesk(ctx, floor.lead, { ...(agent || {}), id: (agent && agent.id) || floor.lead.id, role: "lead", dept: "general" }, t, o);
}

// ------------------------------------------------------------------------------------------------
// Desk: the live parts of one cubicle (screen, chair, mug and steam, done check)

export function drawDesk(ctx, desk, agent, t, o = {}) {
  if (desk && !isLead(desk, agent) && artLive() && drawDeskArt(ctx, desk, agent, t, o)) return;
  desk = cubeOf(desk, agent);
  const k = artScale(desk), { d, D, u } = unit(ctx, k, o), g = geo(desk, u, d);
  const X = (ax) => g.ox + ax * u, Y = (ay) => g.oy + ay * u;
  const still = !!o.still, empty = !!o.empty || !agent, ph = P.hash(desk.id || "");
  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // chair: when someone sits in it, drawWorker draws it (behind a down-facing worker, over an
  // up-facing one), so the draw order in app.js does not matter; pushed in when the seat is empty
  if (o.chair === false) { /* fx.js draws it (spinning) or hides it while a worker stands here */ }
  else if (g.down) {
    if (empty) {
      const cv = P.sprite("chairFront", D), cy = g.chairIn, rows = clamp(g.top - cy, 1, 12);
      ctx.drawImage(cv, 0, 0, cv.width, rows * D, X(g.cx - 7), Y(cy), cv.width / d, rows * u);
    }
  } else blit(ctx, P.sprite("chairBack", D), X(g.cx - 7), Y(empty ? g.chairIn : g.chairY), d);

  // a mug on some desks (always for some departments), steam over a mug or tea while someone is in
  const dept = isLead(desk, agent) ? "lead" : agent && DEPTS[agent.dept] ? agent.dept : "general", dp = deskProps(desk, dept, g);
  if (dp.mug) blit(ctx, P.sprite("mug", D), X(dp.mug.x), Y(dp.mug.y), d);
  if (dp.steam && agent && !still && agent.state === "working") blit(ctx, P.sprite("steam" + (Math.floor(t * 4 + (ph % 7)) % 3), D), X(dp.steam.x), Y(dp.steam.y), d);

  if (agent) {
    const kind = kindOf(agent), state = agent.state, working = state === "working", done = state === "done", quiet = state === "quiet";
    const flash = clamp(o.flash || 0, 0, 1);
    // base colours only (so glyph and glow sprites stay cached); the crossfade is done with alpha
    const base = (c) => (quiet ? P.mix(P.C.screenOff, c, 0.35) : c);
    let from = base(KIND[kind].color), to = from, mk = 1;
    if (o.mix && o.mix.from && o.mix.to) { from = base(o.mix.from); to = base(o.mix.to); mk = clamp(o.mix.k == null ? 1 : o.mix.k, 0, 1); }
    if (mk >= 1 || from === to) { from = to; mk = 1; }
    const col = done ? P.mix(STATE_COLOR.done, P.C.screenOff, 0.55) : P.mix(from, to, mk);   // flat fills only
    const white = (x, y, w, h, a) => { if (a > 0) { ctx.globalAlpha = a; ctx.fillStyle = "#ffffff"; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1; } };
    if (!g.down) {
      // screen faces us: fill, glyph, scrolling lines, scanline, cursor
      const sx = g.mx + 2, sy = g.my + 2, A = painter(ctx, g.ox, g.oy, u);
      A(sx, sy, 8, 5, col);
      white(X(sx), Y(sy), 8 * u, 5 * u, flash * 0.3);
      if (!done) {
        blit(ctx, P.glyph(kind, GLYPH_DARK, D), X(sx), Y(sy), d);
        const dark = P.mix(col, GLYPH_DARK, 0.7);
        if (working && (TYPING[kind] || READING[kind])) {
          const per = READING[kind] ? 0.6 : 0.15, off = still ? 0 : Math.floor(t / per);
          for (let r = 0; r < 4; r++) { const n = r + off, hl = P.hash(desk.id + ":" + n) ; if (n % 2 === 0) A(sx + 5, sy + r, 1 + (hl % 3), 1, dark); }
        }
        if (working && (still || Math.floor(t / 0.53) % 2 === 0)) A(sx + 6, sy + 4, 2, 1, dark);
        ctx.fillStyle = "rgba(0,0,0,0.16)"; ctx.fillRect(X(sx), Y(sy + 3), 8 * u, u);
        stampGlows(ctx, X(sx + 4), Y(sy + 2.5), from, to, mk, 10 * Math.max(1, k * 0.8), quiet ? 0.25 : 0.6, flash, d);
      }
    } else if (!done) {
      // screen faces the worker: its glyph is lit on the back panel, light leaks over the top edge.
      // Crossfade: the 'from' glyph, then the 'to' glyph at alpha k over it (exact for opaque pixels)
      const gx = X(g.mx + 3), gy = Y(g.my + 2);
      if (mk < 1) blit(ctx, P.glyph(kind, from, D), gx, gy, d);
      ctx.globalAlpha = mk; blit(ctx, P.glyph(kind, to, D), gx, gy, d);
      if (flash > 0) { ctx.globalAlpha = flash * 0.3; blit(ctx, P.glyph(kind, "#ffffff", D), gx, gy, d); }
      ctx.globalAlpha = 0.55; ctx.fillStyle = col; ctx.fillRect(X(g.mx + 2), Y(g.my), 8 * u, u); ctx.globalAlpha = 1;
      white(X(g.mx + 2), Y(g.my), 8 * u, u, flash * 0.3);
      stampGlows(ctx, X(g.mx + 6), Y(g.my - 1), from, to, mk, 10 * Math.max(1, k * 0.8), quiet ? 0.2 : 0.45, flash, d);
    }
    if (done) blit(ctx, P.sprite("check", D), X(g.chkX), Y(g.chkY), d);
  }
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------
// Door, cabinet, paper, bubble, vignette

export function drawDoor(ctx, floor, open, o) {
  if (floor && artLive() && drawDoorArt(ctx, floor, open, o)) return;
  const k = floorScale(floor), { d, D, u } = unit(ctx, k, o), door = floor.door || { x: floor.x + floor.w / 2, y: floor.y + floor.h };
  const f = clamp(Math.round(clamp(open || 0, 0, 1) * 2), 0, 2);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  blit(ctx, P.sprite("door" + f, D), snap(door.x, d) - 12 * u, snap(door.y, d) - 8 * u, d);
  ctx.restore();
}

export function drawCabinet(ctx, floor, open, stack, o) {
  if (!floor || !floor.cabinet) return;
  if (artLive() && drawCabinetArt(ctx, floor, open, stack, o)) return;
  const k = floorScale(floor), { d, D, u } = unit(ctx, k, o), x = floor.cabinet.x - 6 * u, y = floor.cabinet.y - 9 * u;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  blit(ctx, P.sprite((open || 0) >= 0.5 ? "cabinetOpen" : "cabinet", D), x, y, d);
  const n = Math.min(6, stack | 0);
  if (n > 0) {
    const A = painter(ctx, snap(x, d), snap(y, d), u);
    A(2, -n - 1, 8, n + 1, P.C.ink);
    for (let i = 0; i < n; i++) A(3, -n + i, 6, 1, i % 2 ? P.C.paperShade : P.C.paper);
    // the count, on a dark plate beside the cabinet
    const label = String(stack), t = fitText(label, 60, 14, 14), pw = Math.ceil(t.width + 10), ph = 20;
    const px = snap(x - pw - 4, d), py = snap(y - n * u - 4, d);
    ctx.fillStyle = P.C.ink; ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = P.C.plate; ctx.fillRect(px, py, pw, ph);
    ctx.font = `700 14px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "center"; ctx.fillStyle = P.C.text;
    ctx.fillText(label, px + pw / 2, py + ph / 2 + 0.5);
  }
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------
// Blender furniture (art.js, public/art/furniture.json). The office is drawn from the rendered
// sprites at a whole-number zoom (officeZoom: CSS px per 1x art px); everything that changes stays
// in code: monitor fills, glyphs and glows painted into each desk's detected screen rect, the lamp
// glow, LEDs, plant sway, the LEAD text on the lead's door. Whether the office uses this art is
// decided when the static layer is drawn (drawStatic), so the static layer and the live parts never
// mix styles; until art.js has the sheets, or when desks are too small for them, it is the pixel art.

export const ART_DESK = 84;                  // a Blender cubicle's pitch at 1x (cub_shell footprint: 1.5 units x 56 px)
const VOID = "#080c13";
let ART_ON = false, ART_Z = 0, lastStatic = null;

const af = (n) => (A && typeof A[n] === "function" ? A[n] : null);
const furnReady = () => !!(A && A.state && A.state.furniture && af("drawFurniture"));
const artLive = () => ART_ON && ART_Z >= 1 && furnReady();

// Whole-number zoom for the Blender art. An office laid out by layout.js says it: office.zoom (the
// cubicle sprite's zoom with opts.art, 0 for the old square desks: pixel art). A desk: desk.zoom.
// Anything else (a number, or an office/desk without zoom): from the desk edge, one step per 84 px.
// 0: no Blender art (too small, or the old layout).
export function officeZoom(o) {
  if (o && typeof o === "object" && typeof o.zoom === "number" && isFinite(o.zoom) && (o.floors || o.zoom >= 1)) return Math.max(0, Math.floor(o.zoom));
  let E = 0;
  if (typeof o === "number") E = o;
  else if (o && typeof o === "object") {
    if (typeof o.desk === "number") E = o.desk;
    else if (o.desk && o.desk.w) E = o.desk.w;
    else if (isLead(o)) E = M.deskEdge;
    else E = o.w || 0;
  }
  if (!(E > 0)) E = M.deskEdge || 0;
  return E > 0 ? Math.max(0, Math.floor((E + 10) / ART_DESK)) : 0;
}
// true while the office (static layer and live parts) is drawn with the Blender furniture
export const officeArt = () => artLive();
// the zoom the Blender office is drawn at, 0 when it is the pixel art
export const artZoom = () => (artLive() ? ART_Z : 0);
// where a worker sits at a desk: the desks are placed so their seat point is the layout's seat
export const seatAt = (desk) => (desk ? { x: desk.seatX, y: desk.seatY } : null);

// art.js wrappers that never throw into the frame
function fdraw(ctx, name, x, y, z, o) { const f = af("drawFurniture"); try { return !!(f && f(ctx, name, x, y, z, o)); } catch (e) { return false; } }
function ftile(ctx, name, x, y, w, h, z, o) { const f = af("drawTiled"); try { return !!(f && f(ctx, name, x, y, w, h, z, o)); } catch (e) { return false; } }
const fmeta = (n) => { const f = af("furnitureMeta"); try { return f ? f(n) : null; } catch (e) { return null; } };
const fpt = (name, key, z, d, i) => { const f = af("furniturePoint"); try { return (f && f(name, key, z, i, d)) || null; } catch (e) { return null; } };
const frect = (name, key, z, d) => { const f = af("furnitureRect"); try { return (f && f(name, key, z, d)) || null; } catch (e) { return null; } };
// CSS px per art px actually drawn (= z unless the DPR is fractional)
const zcss = (z, d) => { const f = af("cssScale"); return f ? f(z, d) : Math.max(1, Math.round(z * d)) / d; };
const metaW = (n, dflt) => { const m = fmeta(n); return m ? m.w : dflt; };

// When art.js finishes after the static layer was drawn with the pixel art: draw that layer again
// (app.js keeps blitting the same canvas) and ask app.js for a frame
if (af("onArtLoad")) A.onArtLoad(() => {
  if (!lastStatic || ART_ON || !furnReady()) return;
  const { ctx, office } = lastStatic;
  if (!ctx || !office || !office.floors || officeZoom(office) < 1 || !(ctx.canvas && ctx.canvas.width > 0)) return;
  try {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = VOID; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.restore();
    drawStatic(ctx, office);
    for (const f of office.floors) if (f.lead) { ctx.save(); drawLeadOffice(ctx, f); ctx.restore(); }
  } catch (e) { console.warn("interior: static redraw failed", e); }
  import("../app.js").then((m) => { if (typeof m.markDirty === "function") m.markDirty(); }, () => {});
});

// The back wall's floor line: the bottom of the floor's header band
function wallLine(f, zc, d) {
  const head = f.head > 0 ? f.head : f.sections && f.sections.length ? Math.min(...f.sections.map((s) => s.y)) - f.y : 50;
  return snap(f.y + Math.max(12, head - 4 * zc), d);
}

// Desk props by department: [prop, ...]; up desks put the first at the back left, the second at the
// right; down desks at the front left and the right (some desks mirror it)
const ART_PROPS = {
  research: ["books", "plant"], frontend: ["tablet", "mug"], backend: ["monitor2", "mug"], data: ["chart", "plant"],
  qa: ["clipboard", "mug"], security: ["padlock", "books"], review: ["redpen", "clipboard"], docs: ["notebook_tea", "books"],
  ops: ["box_small", "mug"], general: ["mug", "plant"],
};
function propsOf(desk, dept, up) {
  const set = ART_PROPS[dept] || ART_PROPS.general, alt = P.hash(String(desk.id || "")) % 2;
  const slots = up ? (alt ? ["slotBR", "slotL"] : ["slotBL", "slotR"]) : alt ? ["slotFR", "slotL"] : ["slotFL", "slotR"];
  return set.map((n, i) => ({ name: n === "monitor2" ? (up ? "prop_monitor2_up" : "prop_monitor2_down") : "prop_" + n, slot: slots[i] }));
}
const LEAD_PROPS = [{ name: "prop_books", slot: "slotFL" }, { name: "prop_mug", slot: "slotFR" }];

// group origin of a cubicle: its desk's seat point on the layout's seat
function deskO(desk, z, d) {
  const up = desk.facing === "up", name = up ? "desk_up" : "desk_down";
  if (desk.anchor && isFinite(desk.anchor.x) && isFinite(desk.anchor.y)) return { x: snap(desk.anchor.x, d), y: snap(desk.anchor.y, d), up, name };
  const p = fpt(name, "seat", z, d) || [0, up ? 9.7 * z : -7.9 * z];
  return { x: snap(desk.seatX - p[0], d), y: snap(desk.seatY - p[1], d), up, name };
}
function drawPropsOn(ctx, base, O, list, z, d) {
  for (const it of list) {
    const p = fpt(base, it.slot, z, d);
    if (p) fdraw(ctx, it.name, O.x + p[0], O.y + p[1], z, { dpr: d });
  }
}
// steam over a mug or tea on a desk while someone is working there
function drawSteamOn(ctx, base, O, list, z, d, t, seed) {
  const Ds = Math.max(1, Math.round(z * d));
  for (const it of list) {
    if (it.name !== "prop_mug" && it.name !== "prop_notebook_tea") continue;
    const p = fpt(base, it.slot, z, d), s = fpt(it.name, "steam", z, d);
    if (!p || !s) continue;
    const cv = P.sprite("steam" + (Math.floor(t * 4 + (seed % 7)) % 3), Ds);
    blit(ctx, cv, O.x + p[0] + s[0] - cv.width / d / 2, O.y + p[1] + s[1] - cv.height / d, d);
  }
}

// ---- static layer -------------------------------------------------------------------------------

const FLOOR_ART = { wood: "floor_wood", carpet: "floor_carpet", tile: "floor_tile", concrete: "floor_concrete" };
const DECOR_ART = { water: "water_cooler", printer: "printer", sofa: "sofa", plant: "plant_0" };

function drawFloorArt(ctx, f, z, k) {
  const { d, u } = unit(ctx, k), zc = zcss(z, d), o = { dpr: d };
  const x = snap(f.x, d), y = snap(f.y, d), w = snap(f.x + f.w, d) - x, h = snap(f.y + f.h, d) - y;
  const wl = wallLine(f, zc, d), tileO = { dpr: d, ox: x, oy: y };
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  // the band above the wall, then the corridor floor (a little darker, so sections stand out)
  ctx.fillStyle = "#121923"; ctx.fillRect(x, y, w, wl - y);
  ftile(ctx, "floor_tile", x, wl - 2 * zc, w, y + h - wl + 2 * zc, z, tileO);
  ctx.fillStyle = "rgba(6,9,14,0.3)"; ctx.fillRect(x, wl, w, y + h - wl);
  // section floors: the department's material, edged by a dark threshold
  for (const sec of f.sections || []) {
    const mat = FLOOR_ART[sec.floor] || FLOOR_ART[P.FLOOR_OF[sec.dept]] || "floor_carpet";
    const sx = snap(sec.x, d), sy = snap(sec.y, d), sw = snap(sec.x + sec.w, d) - sx, sh = snap(sec.y + sec.h, d) - sy;
    ftile(ctx, mat, sx, sy, sw, sh, z, tileO);
    const t = Math.max(1 / d, snap(zc, d));
    ctx.fillStyle = "#0a0e15";
    ctx.fillRect(sx, sy, sw, t); ctx.fillRect(sx, sy + sh - t, sw, t); ctx.fillRect(sx, sy, t, sh); ctx.fillRect(sx + sw - t, sy, t, sh);
    ctx.fillStyle = "rgba(255,255,255,0.05)"; ctx.fillRect(sx + t, sy + t, sw - 2 * t, t);
  }
  // back wall: wall tiles with windows where the layout put them (never the end tiles)
  const TW = metaW("wall", 56) * zc, n = Math.ceil(w / TW), wins = [];
  const lay = f.windows && f.windows.length ? f.windows : null;
  let prev = false;
  for (let i = 0; i < n; i++) {
    const cx = x + (i + 0.5) * TW;
    let win = false;
    if (!prev && i > 0 && i < n - 1) win = lay ? lay.some((wi) => cx >= wi.x - 4 && cx <= wi.x + wi.w + 4) : i % 3 === 1 && cx > x + w * 0.34 && cx < x + w * 0.86;
    fdraw(ctx, win ? "wall_window" : "wall", cx, wl, z, o);
    if (win) { const r = frect("wall_window", "sky", z, d); wins.push(r ? { x: cx + r[0], y: wl + r[1], w: r[2], h: r[3] } : { x: cx - 21 * zc, y: wl - 49 * zc, w: 42 * zc, h: 25 * zc }); }
    prev = win;
  }
  // side walls (tiles down each edge) and the posts at the back corners
  const SW = metaW("wall_side", 12) * zc / 2, SH = 36 * zc, sm = fmeta("wall_side"), say = (sm ? sm.anchor[1] : 80) * zc;
  for (let ty = y; ty < y + h; ty += SH) { fdraw(ctx, "wall_side", x + SW, ty + say, z, o); fdraw(ctx, "wall_side", x + w - SW, ty + say, z, o); }
  const PW = metaW("wall_post", 14) * zc / 2;
  fdraw(ctx, "wall_post", x + PW, wl, z, o); fdraw(ctx, "wall_post", x + w - PW, wl, z, o);
  // near wall (a low strip) with the door gap; the door itself is drawDoor's
  const door = f.door || { x: x + w / 2, y: y + h }, gw = metaW("door_closed", 56) * zc, gx0 = snap(door.x - gw / 2, d), gx1 = gx0 + gw, wt = 3 * zc, by = y + h - wt;
  const nearWall = (a, b) => { if (b <= a) return; ctx.fillStyle = P.C.ink; ctx.fillRect(a, by, b - a, wt); ctx.fillStyle = P.C.wallCap; ctx.fillRect(a, by + zc, b - a, zc); ctx.fillStyle = P.C.wallHi; ctx.fillRect(a, by + zc, b - a, Math.min(zc, wt)); };
  nearWall(x, gx0); nearWall(gx1, x + w);
  // decor that does not move (plants sway: drawDecor; the printer LED: drawDecor)
  for (const it of f.decor || []) if (it.type !== "plant" && DECOR_ART[it.type]) { const a = decorAt(it, zc, d); fdraw(ctx, DECOR_ART[it.type], a.x, a.y, z, o); }
  // section furniture (plants and LEDs are drawProp's)
  for (const sec of f.sections || []) for (const pr of sec.props || []) for (const pc of propPieces(pr, z, d)) {
    if (pc.live) continue;
    // the review table's near chairs reach 33 art px below its origin: keep them on the section's floor
    const up = pc.names === REVIEW ? Math.max(0, snap(pc.y + 35 * zc - sec.y - sec.h, d)) : 0;
    for (const nm of pc.names) fdraw(ctx, nm, pc.x, pc.y - up, z, o);
  }
  // cubicles, back rows first: shell and pinboard for every desk, the desk and its props for
  // up-facing desks (a down-facing desk is in front of its worker: drawDesk draws it after them)
  for (const sec of f.sections || []) {
    const desks = (sec.desks || []).slice().sort((a, b) => a.y - b.y || a.x - b.x);
    for (const dk of desks) {
      const O = deskO(dk, z, d);
      fdraw(ctx, "cub_shell", O.x, O.y, z, o); fdraw(ctx, "pinboard", O.x, O.y, z, o);
      if (dk.empty) { drawEmptyDesk(ctx, O, z, d); continue; }
      if (O.up) { fdraw(ctx, "desk_up", O.x, O.y, z, o); drawPropsOn(ctx, "desk_up", O, propsOf(dk, sec.dept, true), z, d); }
    }
  }
  ctx.restore();
  // project plaque on the back wall, section signs and plates
  drawProjectPlaque(ctx, f, x + 2 * SW + 6, y + 4, Math.max(28, wl - y - 12 * zc), d, u, wins);
  drawSigns(ctx, f, d, u);
}

// The desk of a section with nobody in it yet: chair pushed in, monitor off, a "Hire" note on it
const HIRE_NOTE = { w: 44, h: 23 };
function drawEmptyDesk(ctx, O, z, d) {
  const o = { dpr: d }, zc = zcss(z, d), c = fpt(O.name, "screenCenter", z, d) || [0, -21 * zc], { w, h } = HIRE_NOTE, k = Math.max(1, zc * 0.5);
  for (const n of O.up ? ["desk_up", "chair_up"] : ["chair_down", "desk_down"]) fdraw(ctx, n, O.x, O.y, z, o);
  ctx.save(); ctx.translate(snap(O.x + c[0], d), snap(O.y + c[1], d)); ctx.rotate(-0.05); ctx.scale(k, k);
  ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.fillRect(-w / 2 + 1, -h / 2 + 2, w, h);
  ctx.fillStyle = "#ecdfb4"; ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.fillStyle = "#d9c78f"; ctx.fillRect(-w / 2, h / 2 - 2, w, 2);
  ctx.fillStyle = "rgba(255,255,255,0.55)"; ctx.fillRect(-8, -h / 2 - 3, 16, 6);                    // tape
  ctx.font = `700 15px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#3a3122"; ctx.fillText("Hire", 0, 1.5);
  ctx.restore();
}

// A quiet outline on a section's room or a lounge room: "hover" (faint) or "pick" (clear). Draw it after
// the static layer and before people. o.k (0..1) fades it in.
export function drawRoomHighlight(ctx, box, mode = "hover", o = {}) {
  if (!box) return;
  const d = dprOf(ctx, o), k = clamp(o.k == null ? 1 : o.k, 0, 1), pick = mode === "pick", t = pick ? 2 : 1;
  const x = snap(box.x, d), y = snap(box.y, d), w = snap(box.w, d), h = snap(box.h, d), n = Math.min(18, w / 4, h / 4);
  ctx.save();
  ctx.globalAlpha = k * (pick ? 0.07 : 0.045); ctx.fillStyle = "#cfe0f2"; ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = k * (pick ? 0.55 : 0.4); ctx.strokeStyle = "#b9cade"; ctx.lineWidth = t; ctx.strokeRect(x + t / 2, y + t / 2, w - t, h - t);
  if (pick) {                                                                                          // brighter corners
    ctx.globalAlpha = k; ctx.fillStyle = "#e6eef7";
    for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]])
      { ctx.fillRect(Math.min(cx, cx + sx * n), Math.min(cy, cy + sy * 3), n, 3); ctx.fillRect(Math.min(cx, cx + sx * 3), Math.min(cy, cy + sy * n), 3, n); }
  }
  ctx.restore();
}

// a decor item's anchor: its footprint centre near the bottom of its free square
function decorAt(it, zc, d) {
  if (it.anchor && isFinite(it.anchor.x)) return { x: snap(it.anchor.x, d), y: snap(it.anchor.y, d) };
  const m = fmeta(DECOR_ART[it.type] || "plant_0"), fd = m && m.footprint ? m.footprint.px[1] : 14;
  return { x: snap(it.x, d), y: snap(it.y + (it.size || 0) / 2 - (fd / 2 + 2) * zc, d) };
}

// What stands in a section's furniture box: the department's piece when it fits the column (with a
// little slack), else a narrower one, else a plant. pieces: [{ names, x, y, live, leds }]
const PROP_ART = {
  bookshelf: ["bookshelf"], shelving: ["shelving_boxes", "locker"], moodboard: ["moodboard", "chartboard"], rack: ["server_rack"],
  chartboard: ["chartboard"], locker: ["locker"], whiteboard: ["whiteboard", "chartboard"], longtable: ["review", "whiteboard", "chartboard"], plant: [],
};
const PROP_ONE = { bookshelf: "bookshelf", moodboard: "moodboard", chartboard: "chartboard", locker: "locker", whiteboard: "whiteboard", shelving: "shelving_boxes" };
const REVIEW = ["review_chairs_far", "review_table", "review_chairs_near_base", "review_chairs_near_back"];
const pieceCache = new WeakMap();
function propPieces(pr, z, d) {
  const key = z + "|" + d;
  let c = pieceCache.get(pr);
  if (c && c.key === key) return c.pieces;
  const zc = zcss(z, d), slack = 10 * zc, cx = snap(pr.x + pr.w / 2, d), pieces = [];
  if (pr.anchor && isFinite(pr.anchor.x)) {
    // layout.js (opts.art) placed the sprite: its origin is pr.anchor
    const ax = snap(pr.anchor.x, d), ay = snap(pr.anchor.y, d), nm = PROP_ONE[pr.type];
    if (pr.type === "plant") pieces.push({ names: ["plant_0"], plant: true, live: true, x: ax, y: ay });
    else if (pr.type === "longtable") pieces.push({ names: REVIEW, x: ax, y: ay });
    else if (pr.type === "rack") pieces.push({ names: ["server_rack"], leds: true, x: ax, y: ay, seed: 1 });
    else if (nm) pieces.push({ names: [nm], x: ax, y: ay });
    pieceCache.set(pr, { key, pieces });
    return pieces;
  }
  const top = (m) => snap(Math.min(pr.y + m.anchor[1] * zc, pr.y + pr.h - (m.h - m.anchor[1]) * zc), d);
  for (const name of (PROP_ART[pr.type] || []).concat(["plant"])) {
    if (name === "plant") {
      const m = fmeta("plant_0"); if (!m) break;
      pieces.push({ names: ["plant_0"], plant: true, live: true, x: cx, y: snap(pr.y + pr.h - (m.h - m.anchor[1]) * zc, d) });
      break;
    }
    if (name === "review") {
      const m = fmeta("review_table"); if (!m || m.w * zc > pr.w + 2 * slack) continue;
      pieces.push({ names: REVIEW, x: cx, y: snap(Math.min(pr.y + 51 * zc, pr.y + pr.h - 25 * zc), d) });
      break;
    }
    const m = fmeta(name); if (!m || m.w * zc > pr.w + 2 * slack) continue;
    if (name === "server_rack") {
      const sp = (m.footprint ? m.footprint.px[0] : 35) * zc, n = Math.max(1, Math.min(3, Math.floor((pr.w + slack) / (m.w * zc - 4 * zc))));
      for (let i = 0; i < n; i++) pieces.push({ names: [name], leds: true, x: snap(cx + (i - (n - 1) / 2) * sp, d), y: top(m), seed: i * 5 + 1 });
    } else pieces.push({ names: [name], x: cx, y: top(m) });
    break;
  }
  pieceCache.set(pr, { key, pieces });
  return pieces;
}

// The lead's glass office: wood floor, back glass wall (lowered so the LEAD sign above it stays clear),
// glass side walls, the front glass wall with the lead's door (LEAD on its plate) and glass posts
function leadRoom(f, zc, d) {
  const L = f.lead, door = leadDoor(f);
  if (L.tile > 0) {   // layout.js (opts.art): whole glass pieces, back glass on L.y (its height kept free above)
    const near = L.y + L.h >= f.y + f.h - 6, dr = L.door || door;
    return { L, door: dr ? { x: dr.x, y: dr.y, side: "bottom" } : null, yB: snap(L.y, d), yF: snap(L.y + L.h, d), bottom: true, near: false, x0: snap(L.x, d), x1: snap(L.x + L.w, d), art: true, top: L.wallH || 64 * zc };
  }
  const yB = snap(L.y + Math.min(Math.max(0, 64 * zc - 30), Math.max(0, (L.seatY || L.y + L.h / 2) - L.y - 20 * zc)), d);
  const yF = snap(L.y + L.h - 2 * zc, d), bottom = !door || door.side === "bottom", near = L.y + L.h >= f.y + f.h - 6;
  return { L, door, yB, yF, bottom, near, x0: snap(L.x, d), x1: snap(L.x + L.w, d) };
}
function glassRun(ctx, R, yBase, z, zc, d, doorX) {
  const TW = metaW("glass_wall", 56) * zc, o = { dpr: d };
  ctx.save(); ctx.beginPath();
  if (doorX != null) { const a = doorX - TW / 2, b = doorX + TW / 2; ctx.rect(R.x0, yBase - 100 * zc, a - R.x0, 120 * zc); ctx.rect(b, yBase - 100 * zc, R.x1 - b, 120 * zc); }
  else ctx.rect(R.x0, yBase - 100 * zc, R.x1 - R.x0, 120 * zc);
  ctx.clip();
  const c0 = doorX != null ? doorX : (R.x0 + R.x1) / 2;
  for (let i = -Math.ceil((R.x1 - R.x0) / TW) - 1; i <= Math.ceil((R.x1 - R.x0) / TW) + 1; i++) {
    if (doorX != null && i === 0) continue;
    const cx = c0 + i * TW;
    if (cx + TW / 2 < R.x0 || cx - TW / 2 > R.x1) continue;
    fdraw(ctx, "glass_wall", cx, yBase, z, o);
  }
  ctx.restore();
  if (doorX != null) {
    fdraw(ctx, "lead_door_closed", doorX, yBase, z, o);
    const r = frect("lead_door_closed", "plate", z, d);
    if (r && r[3] * d >= 4) {
      const px = doorX + r[0], py = yBase + r[1];
      ctx.fillStyle = "#e8edf2"; ctx.fillRect(snap(px, d), snap(py, d), snap(r[2], d), snap(r[3], d));
      ctx.font = `800 ${Math.max(3, r[3] * 1.1)}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#1c1712";
      ctx.fillText("LEAD", px + r[2] / 2, py + r[3] / 2 + 0.5 / d, r[2]);
    }
  }
}
function drawLeadRoomArt(ctx, f, z, d) {
  const zc = zcss(z, d), R = leadRoom(f, zc, d), L = R.L, o = { dpr: d };
  ctx.save();
  const cut = R.art ? R.top + 4 * zc : 30;
  ctx.beginPath(); ctx.rect(R.x0 - 8 * zc, L.y - cut, R.x1 - R.x0 + 16 * zc, L.h + cut + 8 * zc); ctx.clip();
  // floor: warm wood
  ftile(ctx, "floor_wood", R.x0, R.yB - 2 * zc, R.x1 - R.x0, L.y + L.h - R.yB + 2 * zc, z, { dpr: d, ox: R.x0, oy: R.yB });
  ctx.fillStyle = "rgba(255,200,140,0.04)"; ctx.fillRect(R.x0, R.yB, R.x1 - R.x0, L.y + L.h - R.yB);
  // back glass wall (holds the doorway when the door is not in the front)
  glassRun(ctx, R, R.yB, z, zc, d, R.bottom ? null : R.door.x);
  // side glass walls: tiles from the back wall to the front
  const sm = fmeta("glass_wall_side"), say = (sm ? sm.anchor[1] : 78) * zc, SH = 36 * zc;
  for (let fy = R.yB + SH / 2; fy - SH / 2 < L.y + L.h; fy += SH) for (const sx of [R.x0, R.x1]) fdraw(ctx, "glass_wall_side", sx, Math.min(fy, R.yF), z, o);
  // front glass wall with the door, unless the floor's near wall is the front
  if (!R.near || R.bottom) glassRun(ctx, R, R.yF, z, zc, d, R.bottom && R.door ? R.door.x : null);
  for (const px of [R.x0, R.x1]) { fdraw(ctx, "glass_post", px, R.yB, z, o); if (!R.near || R.bottom) fdraw(ctx, "glass_post", px, R.yF, z, o); }
  ctx.restore();
}
// the plant in the lead office's back corner, away from its door
function leadPlantAt(f, zc, d) {
  const R = leadRoom(f, zc, d), dx = R.door ? R.door.x : R.x1;
  const left = dx > (R.x0 + R.x1) / 2;
  return { x: snap(left ? R.x0 + 14 * zc : R.x1 - 14 * zc, d), y: snap(R.yB + 12 * zc, d) };
}

// ---- live parts -----------------------------------------------------------------------------------

// the monitor's colour now (base colours crossfaded by alpha, as the pixel art does)
function screenState(agent, o) {
  const kind = kindOf(agent), state = agent.state, quiet = state === "quiet", done = state === "done";
  const base = (c) => (quiet ? P.mix(P.C.screenOff, c, 0.35) : c);
  let from = base(KIND[kind].color), to = from, mk = 1;
  if (o.mix && o.mix.from && o.mix.to) { from = base(o.mix.from); to = base(o.mix.to); mk = clamp(o.mix.k == null ? 1 : o.mix.k, 0, 1); }
  if (mk >= 1 || from === to) { from = to; mk = 1; }
  const col = done ? P.mix(STATE_COLOR.done, P.C.screenOff, 0.55) : P.mix(from, to, mk);
  return { kind, quiet, done, working: state === "working", from, to, mk, col, flash: clamp(o.flash || 0, 0, 1) };
}
// A screen that faces us (detected rect, CSS px): the colour, the activity glyph in dark, scrolling
// text lines while typing or reading, a cursor, a scanline and the glow over it
function paintScreen(ctx, rx, ry, rw, rh, S, id, t, still, d, zc, main) {
  rx = snap(rx, d); ry = snap(ry, d); rw = snap(rw, d); rh = snap(rh, d);
  ctx.fillStyle = S.col; ctx.fillRect(rx, ry, rw, rh);
  if (S.flash > 0) { ctx.globalAlpha = S.flash * 0.3; ctx.fillStyle = "#ffffff"; ctx.fillRect(rx, ry, rw, rh); ctx.globalAlpha = 1; }
  const Dg = Math.max(1, Math.floor((rh * d - 2) / 5)), gs = Dg / d, pad = snap(Math.max(1 / d, (rh - 5 * gs) / 2), d);
  if (S.done) {
    const cv = P.sprite("check", Math.max(1, Math.floor((rh * d - 2) / 8)));
    blit(ctx, cv, rx + (rw - cv.width / d) / 2, ry + (rh - cv.height / d) / 2, d);
    return;
  }
  const dark = P.mix(S.col, GLYPH_DARK, 0.7);
  if (main) {
    blit(ctx, P.glyph(S.kind, GLYPH_DARK, Dg), rx + pad, ry + pad, d);
    const lx = rx + pad + 6 * gs, lw = rx + rw - pad - lx;
    if (lw >= 2 * gs) {
      const rows = Math.max(1, Math.floor((rh - 2 * pad + gs) / (2 * gs)));
      if (S.working && (TYPING[S.kind] || READING[S.kind])) {
        const per = READING[S.kind] ? 0.6 : 0.15, off = still ? 0 : Math.floor(t / per);
        ctx.fillStyle = dark;
        for (let r = 0; r < rows; r++) { const n = r + off, hl = P.hash(id + ":" + n); if (n % 3 !== 2) ctx.fillRect(lx, snap(ry + pad + r * 2 * gs, d), snap(Math.max(gs, lw * (0.35 + (hl % 60) / 100)), d), gs); }
      }
      if (S.working && (still || Math.floor(t / 0.53) % 2 === 0)) { ctx.fillStyle = dark; ctx.fillRect(snap(rx + rw - pad - 2 * gs, d), snap(ry + rh - pad - gs, d), 2 * gs, gs); }
    }
  } else if (S.working) {
    // a second screen: a few lines, no glyph
    ctx.fillStyle = dark;
    for (let r = 0; r * 2 * gs + gs <= rh - 2 * pad; r++) ctx.fillRect(rx + pad, snap(ry + pad + r * 2 * gs, d), snap((rw - 2 * pad) * (0.4 + (P.hash(id + "/" + r) % 50) / 100), d), gs);
  }
  ctx.fillStyle = "rgba(0,0,0,0.16)"; ctx.fillRect(rx, snap(ry + rh / 2, d), rw, Math.max(1 / d, snap(zc / 2, d)));
  stampGlows(ctx, rx + rw / 2, ry + rh / 2, S.from, S.to, S.mk, Math.max(rw, 22 * zc) * (main ? 1.1 : 0.8), (S.quiet ? 0.25 : 0.6) * (main ? 1 : 0.6), S.flash, d);
}
// A monitor seen from behind (the worker faces us): the glyph lit on its back panel, light leaking
// over its top edge, the glow above it
function paintBack(ctx, cx, cy, topY, leakW, glowX, glowY, S, d, zc) {
  if (S.done) {
    const cv = P.sprite("check", Math.max(1, Math.round(zc * d)));
    blit(ctx, cv, cx - cv.width / d / 2, cy - cv.height / d / 2, d);
    return;
  }
  const Dg = Math.max(1, Math.floor((11 * zc * d) / 5)), size = (5 * Dg) / d, gx = snap(cx - size / 2, d), gy = snap(cy - size / 2, d);
  if (S.mk < 1) blit(ctx, P.glyph(S.kind, S.from, Dg), gx, gy, d);
  ctx.globalAlpha = S.mk; blit(ctx, P.glyph(S.kind, S.to, Dg), gx, gy, d);
  if (S.flash > 0) { ctx.globalAlpha = S.flash * 0.3; blit(ctx, P.glyph(S.kind, "#ffffff", Dg), gx, gy, d); }
  ctx.globalAlpha = 0.6; ctx.fillStyle = S.col; ctx.fillRect(snap(cx - leakW / 2, d), snap(topY, d), snap(leakW, d), Math.max(1 / d, snap(zc, d))); ctx.globalAlpha = 1;
  stampGlows(ctx, glowX, glowY, S.from, S.to, S.mk, 24 * zc, S.quiet ? 0.2 : 0.45, S.flash, d);
}

function drawDeskArt(ctx, desk, agent, t, o) {
  const z = ART_Z, d = dprOf(ctx, o), zc = zcss(z, d), O = deskO(desk, z, d), fo = { dpr: d };
  const still = !!o.still, empty = !!o.empty || !agent, chair = o.chair !== false && empty;
  const dept = agent && DEPTS[agent.dept] ? agent.dept : "general", props = propsOf(desk, dept, O.up);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  let ok = true;
  if (O.up) {
    if (chair) fdraw(ctx, "chair_up", O.x, O.y, z, fo);
  } else {
    if (chair) fdraw(ctx, "chair_down", O.x, O.y, z, fo);
    ok = fdraw(ctx, "desk_down", O.x, O.y, z, fo);
    drawPropsOn(ctx, "desk_down", O, props, z, d);
  }
  if (ok && agent) {
    const S = screenState(agent, o);
    if (O.up) {
      const r = frect("desk_up", "screen", z, d);
      if (r) paintScreen(ctx, O.x + r[0], O.y + r[1], r[2], r[3], S, desk.id, t, still, d, zc, true);
      const m2 = props.find((p) => p.name === "prop_monitor2_up"), r2 = m2 && frect("prop_monitor2_up", "screen", z, d), p2 = m2 && fpt("desk_up", m2.slot, z, d);
      if (r2 && p2) paintScreen(ctx, O.x + p2[0] + r2[0], O.y + p2[1] + r2[1], r2[2], r2[3], S, desk.id + "#2", t, still, d, zc, false);
    } else {
      const c = fpt("desk_down", "screenCenter", z, d) || [0, -21.4 * zc], g = fpt("desk_down", "glow", z, d) || [0, -30 * zc];
      paintBack(ctx, O.x + c[0], O.y + c[1], O.y + c[1] - 8.6 * zc, 24 * zc, O.x + g[0], O.y + g[1], S, d, zc);
    }
    if (!still && agent.state === "working") drawSteamOn(ctx, O.name, O, props, z, d, t, P.hash(String(desk.id || "")));
  }
  ctx.restore();
  return ok;
}

function drawLeadDeskArt(ctx, floor, agent, t, o) {
  const L = floor.lead; if (L.seatX == null) return false;
  const z = ART_Z, d = dprOf(ctx, o), zc = zcss(z, d), fo = { dpr: d };
  const p = fpt("lead_desk_down", "seat", z, d) || [0, -18 * zc], an = L.desk && L.desk.anchor;
  const O = an && isFinite(an.x) ? { x: snap(an.x, d), y: snap(an.y, d) } : { x: snap(L.seatX - p[0], d), y: snap(L.seatY - p[1], d) };
  ctx.save(); ctx.imageSmoothingEnabled = false;
  const ok = fdraw(ctx, "lead_desk_down", O.x, O.y, z, fo);
  if (ok) {
    drawPropsOn(ctx, "lead_desk_down", O, LEAD_PROPS, z, d);
    // the desk lamp's warm pool (steady; a little brighter while the lead works)
    const lp = fpt("lead_desk_down", "lampGlow", z, d);
    if (lp) {
      const cv = P.glowSprite(P.C.lamp, 30 * zc * d), rr = cv.width / d / 2;
      ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = agent && agent.state === "working" ? 0.42 : 0.3;
      ctx.drawImage(cv, snap(O.x + lp[0] - rr, d), snap(O.y + lp[1] + 6 * zc - rr, d), rr * 2, rr * 2); ctx.restore();
    }
    const a = { ...(agent || {}), state: agent && agent.state === "done" ? "idle" : (agent && agent.state) || "idle" };
    const S = screenState(a, o), c = fpt("lead_desk_down", "screenCenter", z, d) || [4.5 * zc, -28 * zc], g = fpt("lead_desk_down", "glow", z, d) || [4.5 * zc, -36.6 * zc];
    paintBack(ctx, O.x + c[0], O.y + c[1], O.y + c[1] - 9 * zc, 28 * zc, O.x + g[0], O.y + g[1], S, d, zc);
    if (!o.still && agent && agent.state === "working") drawSteamOn(ctx, "lead_desk_down", O, LEAD_PROPS, z, d, t, 3);
  }
  ctx.restore();
  return ok;
}

// a plant the layout put against the lead's glass office would stand over its glass or the LEAD sign
// (one behind the floor's door is left out too, see drawDecorArt)
function overLead(L, a, zc) {
  if (!L || !(L.tile > 0)) return false;
  const top = L.y - (L.wallH || 64 * zc) - 4 * zc;
  return a.x + 12 * zc > L.x && a.x - 12 * zc < L.x + L.w && a.y > top && a.y - 50 * zc < L.y + L.h;
}
function drawDecorArt(ctx, office, t, still) {
  const z = ART_Z, d = dprOf(ctx), zc = zcss(z, d), o = { dpr: d };
  ctx.save(); ctx.imageSmoothingEnabled = false;
  const frameOf = (key) => (still ? 0 : Math.floor((t || 0) / 1.5 + ((P.hash(key) % 1000) / 1000) * 2) % 2);
  for (const f of office.floors) {
    for (const it of f.decor || []) {
      if (it.type === "plant") { const a = decorAt(it, zc, d); if (overLead(f.lead, a, zc) || (f.door && Math.abs(a.x - f.door.x) < 40 * zc && a.y > f.door.y - 76 * zc)) continue; fdraw(ctx, "plant_" + frameOf(it.x + "," + it.y), a.x, a.y, z, o); }
      else if (it.type === "printer") {
        const a = decorAt(it, zc, d), on = still || Math.floor((t || 0) * 1.2 + (P.hash(it.x + ":" + it.y) % 5)) % 3 !== 0;
        for (const [cx, cy, w, h] of frect("printer", "leds", z, d) || []) ledAt(ctx, a.x + cx, a.y + cy, w, h, "#6dffa0", on, d, zc);
      }
    }
    if (f.lead && !(f.lead.tile > 0)) { const a = leadPlantAt(f, zc, d); fdraw(ctx, "plant_" + frameOf("lead:" + (f.project || "")), a.x, a.y, z, o); }
  }
  ctx.restore();
}
function ledAt(ctx, cx, cy, w, h, color, on, d, zc) {
  if (!on) { ctx.fillStyle = "#1a2029"; ctx.fillRect(snap(cx - w / 2, d), snap(cy - h / 2, d), snap(w, d), snap(h, d)); return; }
  const cv = P.glowSprite(color, 6 * zc * d), rr = cv.width / d / 2;
  ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = 0.4;
  ctx.drawImage(cv, snap(cx - rr, d), snap(cy - rr, d), rr * 2, rr * 2); ctx.restore();
}
const LED_COLOR = { led_g: "#6dffa0", led_a: "#ffc95a", led_b: "#6ac8ff" };
function drawPropLive(ctx, prop, t, o) {
  const z = ART_Z, d = dprOf(ctx, o), zc = zcss(z, d), still = !!(o && o.still), fo = { dpr: d };
  const pieces = propPieces(prop, z, d);
  if (!pieces.some((p) => p.live || p.leds)) return;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  for (const pc of pieces) {
    if (pc.plant) {
      const fr = still ? 0 : Math.floor((t || 0) / 1.5 + ((P.hash(pc.x + "," + pc.y) % 1000) / 1000) * 2) % 2;
      fdraw(ctx, "plant_" + fr, pc.x, pc.y, z, fo);
    } else if (pc.leds) {
      const leds = frect("server_rack", "leds", z, d) || [];
      leds.forEach(([cx, cy, w, h, pal], i) => {
        const s = pc.seed || 1, on = still || Math.sin((t || 0) * (2 + ((i * 7 + s) % 5)) + i * 1.7 + s) > -0.2;
        ledAt(ctx, pc.x + cx, pc.y + cy, w, h, LED_COLOR[pal] || LED_COLOR.led_g, on, d, zc);
      });
    }
  }
  ctx.restore();
}

function drawDoorArt(ctx, floor, open, o) {
  const z = ART_Z, d = dprOf(ctx, o), zc = zcss(z, d), door = floor.door || { x: floor.x + floor.w / 2, y: floor.y + floor.h };
  const f = clamp(Math.round(clamp(open || 0, 0, 1) * 2), 0, 2);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  ctx.beginPath(); ctx.rect(snap(floor.x, d), snap(floor.y, d), snap(floor.w, d), snap(floor.h, d)); ctx.clip();
  const ok = fdraw(ctx, ["door_closed", "door_ajar", "door_open"][f], snap(door.x, d), snap(door.y - 4 * zc, d), z, { dpr: d });
  ctx.restore();
  return ok;
}

function drawCabinetArt(ctx, floor, open, stack, o) {
  const z = ART_Z, d = dprOf(ctx, o), zc = zcss(z, d), c = floor.cabinet;
  const ax = snap(c.x, d), ay = snap(wallLine(floor, zc, d) + 4 * zc, d);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  const ok = fdraw(ctx, (open || 0) >= 0.5 ? "filing_open" : "filing_closed", ax, ay, z, { dpr: d });
  const n = Math.min(6, stack | 0);
  if (ok && n > 0) {
    const m = fmeta("filing_closed"), top = ay - (m ? m.anchor[1] : 54) * zc + 3 * zc, left = ax - 6 * zc;
    const Ap = painter(ctx, snap(left, d), snap(top, d), zc);
    Ap(0, -n - 1, 12, n + 1, P.C.ink);
    for (let i = 0; i < n; i++) Ap(1, -n + i, 10, 1, i % 2 ? P.C.paperShade : P.C.paper);
    const label = String(stack), tt = fitText(label, 60, 14, 14), pw = Math.ceil(tt.width + 10), ph = 20;
    const px = snap(ax - 14 * zc - pw - 4, d), py = snap(top - n * zc - 4, d);
    ctx.fillStyle = P.C.ink; ctx.fillRect(px - 1, py - 1, pw + 2, ph + 2);
    ctx.fillStyle = P.C.plate; ctx.fillRect(px, py, pw, ph);
    ctx.font = `700 14px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "center"; ctx.fillStyle = P.C.text;
    ctx.fillText(label, px + pw / 2, py + ph / 2 + 0.5);
  }
  ctx.restore();
  return ok;
}
// Where the art puts things (for other modules): the cabinet's anchor and a desk's screen centre
export function cabinetAt(floor) {
  if (!floor || !floor.cabinet) return null;
  if (!artLive()) return { x: floor.cabinet.x, y: floor.cabinet.y };
  const d = M.dprSet || 1, zc = zcss(ART_Z, d);
  return { x: floor.cabinet.x, y: wallLine(floor, zc, d) + 4 * zc };
}
export function screenAt(desk) {
  if (!desk) return null;
  if (!artLive()) return { x: desk.x + desk.w / 2, y: desk.facing === "up" ? desk.y + desk.h * 0.3 : desk.y + desk.h * 0.55 };
  const d = M.dprSet || 1, z = ART_Z, zc = zcss(z, d), O = deskO(desk, z, d);
  const c = fpt(O.name, "screenCenter", z, d) || [0, O.up ? -44.8 * zc : -21.4 * zc];
  return { x: O.x + c[0], y: O.y + c[1] };
}

// ------------------------------------------------------------------------------------------------
// Compatibility with the previous app.js (drawFloor/drawSection). New code uses drawStatic.

export function drawFloor(ctx, floor) {
  ctx.save(); ctx.imageSmoothingEnabled = false; drawFloorStatic(ctx, floor, floorScale(floor)); ctx.restore();
}
export function drawSection() {}
