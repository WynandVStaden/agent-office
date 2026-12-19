// The lounge and the playground (office.lounge, from layout-lounge.js), and the office cat.
// Draw order: drawLoungeStatic into the static layer (interior.js drawStatic does it), then each frame
// drawLoungeBack (string lights on the wall), the standing items and people sorted by y, the door,
// and drawLoungeLights (lamp pools and glows) over them. x, y are CSS px; art is at lounge.zoom.
import * as P from "../pixels.js";
import * as A from "../art.js";
import * as WK from "./workers.js";
import { FONT, dprOf, fitText, snap } from "./base.js";

const BULB = ["#ffd98a", "#f5a988", "#9fdccf"], SWAG = 56, WARM = "#ffc27a";
const ICON = {
  lounge: [".#.#...", "..#.#..", ".......", "#####..", "#####.#", "#####.#", ".####.."],
  play: [".......", ".#####.", "#.###.#", "...#.##", "#.###.#", "#######", "##...##"],
};
let Z = 1;                                                        // the lounge's zoom, for items drawn one by one
const kinds = (n) => "lounge:" + n;
const has = () => A.state.lounge;
const frac = (v) => v - Math.floor(v);
// { d: device px per CSS px, z: zoom, u: CSS px per art px, o: options for art.js }
function scale(ctx, zoom, o) { const d = dprOf(ctx, o); return { d, z: zoom, u: A.cssScale(zoom, d), o: { dpr: d } }; }
const put = (ctx, name, x, y, s) => A.drawFurniture(ctx, kinds(name), x, y, s.z, s.o);
const rect = (name, key, s) => A.furnitureRect(kinds(name), key, s.z, s.d);
const point = (name, key, s, i) => A.furniturePoint(kinds(name), key, s.z, i, s.d) || [0, 0];
// Fills whole art pixels relative to (x, y)
const pen = (ctx, x, y, s) => (c, px, py, w = 1, h = 1) => { ctx.fillStyle = c; ctx.fillRect(snap(x + px * s.u, s.d), snap(y + py * s.u, s.d), w * s.u, h * s.u); };
function glow(ctx, color, x, y, r, alpha, s) {
  const cv = P.glowSprite(color, r * s.u * s.d), rr = cv.width / s.d / 2;
  ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = alpha;
  ctx.drawImage(cv, snap(x - rr, s.d), snap(y - rr, s.d), rr * 2, rr * 2); ctx.restore();
}
function shadow(ctx, f, s) {                                       // a soft pixel ellipse under a footprint
  const w = f.w / s.u + 6, h = Math.max(5, f.h / s.u + 3), dot = pen(ctx, f.x + f.w / 2, f.y + f.h / 2 + s.u, s);
  for (let r = -Math.floor(h / 2); r <= h / 2; r++) { const half = Math.round((w / 2) * Math.sqrt(Math.max(0, 1 - (2 * r / h) ** 2))); if (half) dot("rgba(8,5,6,0.26)", -half, r, half * 2); }
}

// ------------------------------------------------------------------------------------------------
// Static layer: floors, walls, windows, rugs, shadows, signs

const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export function drawLoungeStatic(ctx, L, o) {
  if (!L || !L.rooms) return;
  Z = L.zoom || 1;
  const s = scale(ctx, Z, o), { d, z, u } = s, { lounge, play } = L.rooms;
  ctx.save(); ctx.imageSmoothingEnabled = false;
  ctx.beginPath(); ctx.rect(snap(L.x, d), snap(L.y, d), snap(L.w, d), snap(L.h, d)); ctx.clip();
  ctx.fillStyle = "#1d1719"; ctx.fillRect(L.x, L.y, L.w, L.h);
  if (has()) {
    for (const [room, tile] of [[lounge, "floor_lounge"], [play, "floor_play"]])
      A.drawTiled(ctx, kinds(tile), room.x, room.wallY - 2 * u, room.w, L.y + L.h - room.wallY + 2 * u, z, { ...s.o, ox: L.x, oy: L.y });
    ctx.fillStyle = "rgba(22,9,14,0.3)"; ctx.fillRect(L.x, lounge.wallY, L.w, L.h);       // evening: the lamps do the rest
    ctx.fillStyle = "rgba(176,92,48,0.17)"; ctx.fillRect(play.x, play.wallY, play.w, L.y + L.h - play.wallY);
    const edge = pen(ctx, play.x, play.wallY, s), deep = (L.y + L.h - play.wallY) / u;
    edge("#2a1d16", -2, 0, 4, deep); edge("#8a6a42", -1, 0, 2, deep);                 // a brass strip between the two floors
    drawWall(ctx, L, lounge, s); const glass = drawWall(ctx, L, play, s);
    const side = 6 * u, tall = 36 * u;
    for (let y = L.y; y < L.y + L.h; y += tall) for (const x of [L.x + side, L.x + L.w - side]) put(ctx, "wall_lounge_side", x, y + 80 * u, s);
    for (const x of [L.x + 7 * u, play.x, L.x + L.w - 7 * u]) put(ctx, "wall_lounge_post", x, lounge.wallY, s);
    const gap = 28 * u, low = pen(ctx, 0, 0, s);                                         // the near wall, open at the door
    for (const [a, b] of [[L.x, L.door.x - gap], [L.door.x + gap, L.x + L.w]])
      [["#120c0e", 3], ["#6d5750", 2], ["#8a7067", 1]].forEach(([c, h], i) => low(c, a / u, (L.y + L.h) / u - 3 + (i ? 1 : 0), (b - a) / u, i === 1 ? 2 : i ? 1 : h));
    drawHopscotch(ctx, L, s); drawPictures(ctx, L, glass, s);
    for (const it of L.items) if (it.flat) put(ctx, it.kind, it.anchor.x, it.anchor.y, s);
    for (const it of L.items) if (!it.flat && !it.hang && it.foot && it.kind !== "robot_toy") shadow(ctx, it.foot, s);
    for (const it of L.items) if (it.hang) put(ctx, it.kind, it.anchor.x, it.anchor.y, s);
    glow(ctx, WARM, lounge.x + lounge.w / 2, lounge.wallY, lounge.w / u * 0.55, 0.5, s);   // the room is warmer than the desks
    glow(ctx, WARM, play.x + play.w / 2, play.wallY, play.w / u * 0.7, 0.4, s);
  }
  for (const [key, room] of [["lounge", lounge], ["play", play]]) drawPlaque(ctx, room, key, s);
  ctx.restore();
}
function drawWall(ctx, L, room, s) {
  const { u } = s, w = 56 * u, n = Math.ceil(room.w / w), x0 = room.x + (room.w - n * w) / 2 + w / 2;
  const front = [...L.items.filter((i) => !i.flat), room.sign].filter(Boolean);
  const panes = [];
  ctx.save(); ctx.beginPath(); ctx.rect(room.x, L.y, room.w, L.h); ctx.clip();
  for (let i = 0, last = false; i < n; i++) {
    const x = x0 + i * w, glass = { x: x - 22 * u, y: room.wallY - 52 * u, w: 44 * u, h: 30 * u };
    last = !last && glass.x > room.x + 10 * u && glass.x + glass.w < room.x + room.w - 10 * u && !front.some((f) => over(glass, f));
    if (last) panes.push({ x: x - 26 * u, y: glass.y, w: 52 * u, h: 36 * u });
    put(ctx, last ? "wall_lounge_window" : "wall_lounge", x, room.wallY, s);
  }
  // the wire of the string lights
  eachBulb(room, s, null, (x, y) => pen(ctx, x, y, s)("#1a1214", -2, -1, 5, 1));
  ctx.restore();
  return panes;
}
// The playground's own touches: a hopscotch in chalk on the largest free bit of floor (nowhere when it is
// full), and what was painted at the easel, pinned to the free parts of the wall
const HOP = [[0, 0], [-8, -15], [8, -15], [0, -30], [-8, -45], [8, -45], [0, -60]], CHALK = ["#f3dfae", "#a9d6cf", "#efb0a0"];
function drawHopscotch(ctx, L, s) {
  const { u } = s, r = L.rooms.play, things = L.items.filter((i) => i.room === "play" && !i.hang);
  let best = null, most = u;
  for (const [w, h] of [[34, 76], [76, 34]]) for (let y = r.wallY + 6 * u; y + h * u < L.y + L.h - 5 * u; y += 2 * u) for (let x = r.x + 8 * u; x + w * u < r.x + r.w - 10 * u; x += 4 * u) {
    const gap = Math.min(x - r.x, r.x + r.w - x - w * u, ...things.map((f) => Math.max(f.x - x - w * u, x - f.x - f.w, f.y - y - h * u, y - f.y - f.h)));
    if (gap > most) { most = gap; best = h > w ? { x: x + 17 * u, y: y + 61 * u } : { x: x + u, y: y + 10 * u, flat: true }; }
  }
  if (!best) return;
  const dot = pen(ctx, best.x, best.y, s); ctx.globalAlpha = 0.5;
  HOP.forEach(([hx, hy], i) => {
    const c = CHALK[i % 3], x = best.flat ? -hy : hx - 7, y = best.flat ? hx : hy;
    dot(c, x, y, 14, 1); dot(c, x, y + 13, 14, 1); dot(c, x, y + 1, 1, 12); dot(c, x + 13, y + 1, 1, 12);
    for (let k = 0; k <= i % 3; k++) dot(c, x + 6 + (k - (i % 3) / 2) * 3, y + 6, 1, 2);
  });
  ctx.globalAlpha = 1;
}
function drawPictures(ctx, L, glass, s) {
  const { u } = s, r = L.rooms.play, taken = [...L.items.filter((i) => i.room === "play" && !i.flat), ...glass, r.sign].filter(Boolean), y = r.wallY - 40 * u;
  for (let x = r.x + 14 * u, n = 0; x + 16 * u < r.x + r.w - 12 * u && n < 4; x += 3 * u) {
    if (taken.some((b) => over({ x: x - 3 * u, y: y - 2 * u, w: 22 * u, h: 17 * u }, b))) continue;
    const dot = pen(ctx, x, y + (n % 2) * 3 * u, s), [a, b, c] = [["#a9d4e2", "#8fbf6a", "#e08a5c"], ["#f0d9a8", "#4f9f98", "#d8566a"], ["#c9b6e4", "#e0ad4c", "#8a5a9c"], ["#a9d4e2", "#e0ad4c", "#d05a48"]][n++];
    dot("#1a1214", -1, -1, 18, 14); dot("#f0e6cc", 0, 0, 16, 12); dot(a, 1, 1, 14, 7); dot(b, 1, 8, 14, 3); dot(c, 4 + n, 4, 5, 5); dot(c, 5 + n, 3, 3, 1); dot("#f4c542", 12 - n, 2, 2, 2); dot("#d9483b", 7, -2, 2, 2);
    x += 22 * u;
  }
}
// The room's plaque, in the family of the section signs
function drawPlaque(ctx, room, key, s) {
  const b = room.sign, d = s.d; if (!b) return;
  const x = snap(b.x, d), y = snap(b.y, d), w = snap(b.w, d), h = snap(b.h, d), px = 2, fill = (c, ...r) => { ctx.fillStyle = c; ctx.fillRect(...r); };
  fill(P.C.ink, x - 1, y - 1, w + 2, h + 2); fill("#2b3645", x, y, w, h); fill("#46566b", x, y, w, 1); fill("#1c2430", x, y + h - 1, w, 1);
  ICON[key].forEach((row, r) => [...row].forEach((c, i) => { if (c === "#") fill("#9fb0c2", x + 9 + i * px, snap(y + (h - 7 * px) / 2, d) + r * px, px, px); }));
  const t = fitText(room.label, w - 38, 18, 15);
  ctx.font = `700 ${t.size}px ${FONT}`; ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.fillStyle = "#e6ebf1";
  ctx.fillText(t.text, x + 30, y + h / 2 + 1);
}

// ------------------------------------------------------------------------------------------------
// String lights: swags along each back wall

// fn(x, y, index) for every bulb of a room, leaving out those behind its sign
function eachBulb(room, s, gap, fn) {
  const { u } = s, n = Math.max(1, Math.round(room.w / (SWAG * u))), w = room.w / n, step = gap || 3;
  for (let i = 0, at = 0; at < room.w / u - 4; i++, at = i * step + (gap ? gap / 2 : 0)) {
    const x = room.x + at * u; if (gap && (x < room.x + 15 * u || x > room.x + room.w - 17 * u)) continue;       // not on the posts
    const y = room.wallY - (57 - 7 * Math.sin(Math.PI * frac(x / w - room.x / w))) * u;
    if (!room.sign || !over({ x: x - 4 * u, y: y - 2 * u, w: 8 * u, h: 6 * u }, room.sign)) fn(x, y, i);
  }
}
export function drawLoungeBack(ctx, L, now, o = {}) {
  if (!L || !has()) return;
  Z = L.zoom || 1;
  const s = scale(ctx, Z, o), beat = o.music && !o.still;
  ctx.save();
  for (const room of Object.values(L.rooms)) eachBulb(room, s, 10, (x, y, i) => {
    const k = o.still ? 0.8 : beat ? 0.55 + 0.45 * Math.max(0, Math.sin(now * 5 + i * 2.1)) : 0.75 + 0.25 * Math.sin(now * 1.3 + i * 1.7), c = BULB[i % 3], dot = pen(ctx, x, y, s);
    glow(ctx, c, x + s.u / 2, y + 2 * s.u, 8, 0.75 * k, s);
    dot("#1a1214", 0, 0, 1, 1); ctx.globalAlpha = 0.45 + 0.55 * k; dot(c, -1, 1, 3, 2); dot(c, 0, 3); dot("#fff4da", 0, 1); ctx.globalAlpha = 1;
  });
  for (const it of L.items) if (it.kind === "play_sign") (rect("play_sign", "bulbs", s) || []).forEach(([x, y], i) => {
    if (!o.still && (Math.floor(now * 2) + i) % 3) return;
    glow(ctx, BULB[0], it.anchor.x + x, it.anchor.y + y, 6, 0.9, s);
  });
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------
// Standing furniture with its live parts. o: { still, music, zoom, dpr }. item.busy: somebody uses it.

const LIVE = {
  tv(ctx, it, now, s) {
    const r = rect("tv", "screen", s); if (!r) return;
    const x = it.anchor.x + r[0], y = it.anchor.y + r[1], W = Math.round(r[2] / s.u), H = Math.round(r[3] / s.u);
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, r[2], r[3]); ctx.clip();
    (it.busy && Math.floor(now / 14) % 2 ? drive : fish)(pen(ctx, x, y, s), W, H, now); ctx.restore();
  },
  arcade(ctx, it, now, s) {
    const r = rect("arcade", "screen", s); if (!r) return;
    const x = it.anchor.x + r[0], y = it.anchor.y + r[1];
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, r[2], r[3]); ctx.clip();
    invaders(pen(ctx, x, y, s), Math.round(r[2] / s.u), Math.round(r[3] / s.u), now * (it.busy ? 2.2 : 0.8)); ctx.restore();
  },
  jukebox(ctx, it, now, s, o) {
    if (!o.music && !it.busy) return;                                // it plays softly for whoever dances, too
    const { x, y } = it.anchor, n = point("jukebox", "notes", s), g = point("jukebox", "glow", s), dot = pen(ctx, x + g[0], y + g[1], s);
    for (let i = 0; i < 6; i++) { const h = o.still ? 4 : 2 + Math.round(6 * Math.abs(Math.sin(now * (3.1 + i * 0.7) + i))); dot(BULB[i % 3], -10 + i * 4, 22 - h, 2, h); }   // levels in the grille
    if (o.still) return;
    const a = now * 3; dot("#f4e3b0", Math.round(4 * Math.cos(a)), -4 + Math.round(3 * Math.sin(a)));      // the record turns
    for (let i = 0; i < 3; i++) {                                                                            // notes drift up
      const k = frac(now * 0.35 + i / 3), nx = n[0] + (Math.sin(now * 1.5 + i * 2) * 6 + (i - 1) * 9) * s.u, note = pen(ctx, x + nx, y + n[1] - k * 22 * s.u, s);
      ctx.globalAlpha = Math.sin(Math.PI * k); note(BULB[i], 0, 0, 1, 5); note(BULB[i], 1, 0, 2, 1); note(BULB[i], -2, 4, 2, 2); ctx.globalAlpha = 1;
    }
  },
  coffee_bar(ctx, it, now, s, o) {
    const [l] = rect("coffee_bar", "light", s) || [];
    if (l && (it.busy || o.still || frac(now * 0.5) < 0.5)) glow(ctx, "#7dffb0", it.anchor.x + l[0], it.anchor.y + l[1], 5, 0.8, s);
    if (!o.still) { if (it.busy) steam(ctx, it, "coffee_bar", 0, now, s); steam(ctx, it, "coffee_bar", 1, now + 1, s); }
  },
  coffee_table(ctx, it, now, s, o) { if (!o.still) steam(ctx, it, "coffee_table", 0, now, s); },
  pingpong_table(ctx, it, now, s, o) {
    const b = it.busy && !o.still && typeof WK.pingBall === "function" && WK.pingBall(now); if (!b) return;
    const p = point("pingpong_table", "ball", s, 0), q = point("pingpong_table", "ball", s, 1), x = it.anchor.x + p[0] + (q[0] - p[0]) * b.k, y = it.anchor.y + p[1] + 4 * s.u;
    pen(ctx, x, y, s)("rgba(6,20,16,0.4)", -1, 0, 2, 1);
    const dot = pen(ctx, x, y - (1 + b.h * 13) * s.u, s); dot(P.C.ink, -2, -2, 4, 4); dot("#fff6e2", -1, -1, 2, 2);
  },
  // painted over and over: the sheet is cleared, then the same little house comes back stroke by stroke
  easel_toy(ctx, it, now, s, o) {
    if (!it.busy || o.still) return;
    const dot = pen(ctx, it.anchor.x, it.anchor.y, s), n = Math.floor(frac(now / 34) * (PAINT.length + 14));   // the last 14: a look at the finished picture
    dot("#f0e6cc", SHEET[0], SHEET[1], SHEET[2], SHEET[3]);
    for (let i = 0; i < Math.min(n, PAINT.length); i++) dot(...PAINT[i]);
  },
  // a tower goes up block by block, stands, sways and falls
  toy_blocks(ctx, it, now, s, o) {
    if (!it.busy) return;
    const t = o.still ? 6 : frac(now / 13) * 13, up = Math.min(6, Math.floor(t / 1.4) + 1), fall = Math.max(0, t - 11.2), sway = t > 9 && !fall ? Math.sin(t * 9) : 0;
    for (let i = 0; i < up; i++) {
      const drop = !fall && !o.still && i === up - 1 ? Math.max(0, 5 - Math.round(frac(t / 1.4) * 20)) : 0, d = Math.min(1, fall / 0.6), k = i - 2.5;
      if (fall > 1.2 && Math.floor(fall * 8) % 2) continue;
      const x = -3 + (i % 2) + Math.round(sway * i * 0.4 + d * k * 5), y = -1 - Math.round((1 - d * d) * (i + 1) * 6 + (d ? d * 6 : 0)) - drop, dot = pen(ctx, it.anchor.x + x * s.u, it.anchor.y + (y + 3) * s.u, s), [c, hi] = BLOCK[i % 4];
      dot("#15131c", -1, -1, 9, 8); dot(c, 0, 0, 7, 6); dot(hi, 0, 0, 7, 2);
    }
  },
  cat_bed(ctx, it, now, s, o) {                                      // somebody pets the cat: hearts
    if (!it.busy) return;
    for (let i = 0; i < (o.still ? 1 : 2); i++) {
      const k = o.still ? 0.4 : frac(now * 0.32 + i / 2), dot = pen(ctx, it.anchor.x + (i * 7 - 4 + (o.still ? 0 : Math.round(Math.sin(now * 2 + i * 3)))) * s.u, it.anchor.y - (15 + Math.round(k * 15)) * s.u, s);
      ctx.globalAlpha = Math.sin(Math.PI * k); HEART.forEach(([x, y, w]) => dot("#f2909a", x, y, w)); ctx.globalAlpha = 1;
    }
  },
  robot_toy(ctx, it, now, s, o) {
    const { x, y } = it.anchor, blink = !o.still && frac(now / 4.3) < 0.04;
    for (const [ex, ey, w, h] of rect("robot_toy", "eyes", s) || []) {
      if (blink) { ctx.fillStyle = "#1b2430"; ctx.fillRect(x + ex - w / 2, y + ey - h / 2, w, h); } else glow(ctx, "#8ff0dc", x + ex, y + ey, 4, 0.7, s);
    }
    for (const [ex, ey] of rect("robot_toy", "led", s) || []) if (o.still || frac(now * 0.8) < 0.5) glow(ctx, "#ff9a6a", x + ex, y + ey, 6, 1, s);
  },
};
const SHEET = [-11, -34, 22, 16], BLOCK = [["#d8694e", "#ec8a6c"], ["#e0ad4c", "#f4cc74"], ["#4f9f98", "#74c2b8"], ["#8a70bc", "#ab92d6"]];
const HEART = [[0, 0, 2], [3, 0, 2], [0, 1, 5], [1, 2, 3], [2, 3, 1]];
// Strokes [colour, x, y, w, h] on the sheet: grass, sky, house, roof, door, sun, flowers
const PAINT = [["#8fbf6a", -11, -21, 8, 3], ["#8fbf6a", -3, -21, 7, 3], ["#8fbf6a", 4, -21, 7, 3], ["#a9d4e2", -11, -34, 9, 2], ["#a9d4e2", -2, -34, 8, 2], ["#a9d4e2", -11, -32, 6, 2],
  ["#e08a5c", -7, -25, 5, 2], ["#e08a5c", -2, -25, 4, 2], ["#e08a5c", -7, -23, 9, 2], ["#8a5a9c", -8, -27, 11, 2], ["#8a5a9c", -6, -29, 7, 2], ["#8a5a9c", -4, -30, 3, 1], ["#4a3424", -4, -23, 2, 3],
  ["#f4c542", 6, -32, 3, 3], ["#f4c542", 5, -31, 5, 1], ["#d8566a", 5, -22, 1, 2], ["#e8e27a", 8, -22, 1, 2], ["#d8566a", -10, -22, 1, 2]];
// Where the robot toy is while somebody drives it: to and fro, with a stop at each end to turn and nod
function roam(it, now, s) {
  const t = frac(now / 6) * 2, k = t < 1 ? t : 2 - t, e = Math.max(0, Math.min(1, k * 1.5 - 0.25)), go = e > 0 && e < 1;
  return { ...it, anchor: { x: it.anchor.x + (-8 + 13 * e) * s.u, y: it.anchor.y - (go ? Math.floor(now * 6) % 2 : 0) * s.u } };
}
function steam(ctx, it, kind, i, now, s) {
  const p = A.furniturePoint(kinds(kind), "steam", s.z, i, s.d); if (!p) return;
  const cv = P.sprite("steam" + (Math.floor(now * 4) % 3), Math.max(1, Math.round(s.u * s.d)));
  ctx.drawImage(cv, snap(it.anchor.x + p[0] - cv.width / s.d / 2, s.d), snap(it.anchor.y + p[1] - cv.height / s.d, s.d), cv.width / s.d, cv.height / s.d);
}
// Programmes: dot(color, x, y, w, h) in art px on a W x H screen
function fish(dot, W, H, t) {
  dot("#17405c", 0, 0, W, H); dot("#1f5673", 0, 0, W, 4); dot("#c2a468", 0, H - 3, W, 3);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4 + (i % 2) * 2; j++) dot("#3f8a5c", 5 + i * 15 + Math.round(Math.sin(t * 1.4 + i + j * 0.6)), H - 4 - j);
  [["#f2a25c", 5, 7], ["#f0d070", -4, 13], ["#e88a9a", 3, 17]].forEach(([c, v, y], i) => {
    const x = Math.round(v > 0 ? frac(t * v / 90 + i * 0.4) * (W + 14) - 8 : W + 6 - frac(t * -v / 90 + 0.2) * (W + 14)), k = v > 0 ? 1 : -1, yy = y + Math.round(Math.sin(t + i * 2));
    dot(c, x - 2, yy, 5, 3); dot(c, x - 1, yy - 1, 3, 5); dot(c, x - 4 * k, yy - 1 + (Math.floor(t * 5) % 2), 1, 3); dot(c, x - 3 * k, yy + 1); dot("#16202a", x + 2 * k, yy + 1);
  });
  for (let i = 0; i < 3; i++) dot("#a8dcea", 12 + i * 17, H - 4 - Math.round(frac(t * 0.2 + i * 0.37) * (H - 5)));
}
function drive(dot, W, H, t) {
  const hz = Math.round(H * 0.5), cx = W >> 1;
  dot("#3a2a55", 0, 0, W, hz); dot("#8a4a62", 0, hz - 5, W, 5); dot("#f0b060", cx - 5, hz - 7, 10, 7); dot("#f0b060", cx - 3, hz - 9, 6, 2); dot("#2a2238", 0, hz, W, H - hz);
  for (let y = hz; y < H; y++) {
    const k = (y - hz + 1) / (H - hz), half = Math.round(2 + k * W * 0.34), on = frac(1.6 / k + t * 2.2) < 0.5, bend = Math.round(Math.sin(t * 0.5) * 8 * (1 - k) ** 2);
    dot("#4a4658", cx + bend - half, y, half * 2); if (on) { dot("#f0e0c0", cx + bend, y); dot("#d8604a", cx + bend - half, y, 2); dot("#d8604a", cx + bend + half - 2, y, 2); }
  }
  const x = cx - 4 + Math.round(Math.sin(t * 0.9) * 6); dot("#d05a48", x, H - 6, 9, 3); dot("#8fc6d8", x + 2, H - 8, 5, 2); dot("#15131c", x, H - 3, 2, 2); dot("#15131c", x + 7, H - 3, 2, 2);
}
function invaders(dot, W, H, t) {
  dot("#10131f", 0, 0, W, H);
  const step = Math.floor(t * 1.5), side = Math.abs((step % 8) - 4) - 2, down = Math.floor(step / 8) % 3;
  for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++) { const x = 3 + i * 5 + side, y = 2 + r * 4 + down; dot(["#8fe07a", "#f0b060"][r], x, y, 3, 2); dot("#10131f", x + 1, y + (step % 2 ? 1 : 0)); }
  const x = Math.round(W / 2 - 2 + Math.sin(t * 0.9) * (W / 2 - 4)); dot("#7fd0f0", x, H - 2, 4, 1); dot("#7fd0f0", x + 1, H - 3, 2, 1);
  dot("#fff1c0", x + 1, H - 4 - Math.round(frac(t * 1.3) * (H - 5)), 1, 2);
}
export function drawLoungeItem(ctx, item, now, o = {}) {
  if (!item || !item.anchor || item.flat || item.hang || !has()) return;
  const s = scale(ctx, o.zoom || Z, o);
  ctx.save(); ctx.imageSmoothingEnabled = false;
  let it = item;
  if (item.kind === "robot_toy") {                                    // it moves, so its shadow is not in the static layer
    if (item.busy && !o.still) it = roam(item, now, s);
    shadow(ctx, { x: it.anchor.x - 9.5 * s.u, y: item.foot.y, w: 19 * s.u, h: item.foot.h }, s);
  }
  put(ctx, it.kind, it.anchor.x, it.anchor.y, s);
  if (LIVE[it.kind]) LIVE[it.kind](ctx, it, now, s, o);
  ctx.restore();
}

// The lounge's own door in the near wall; open 0..1
export function drawLoungeDoor(ctx, L, open, o) {
  if (!L || !L.door || !has()) return;
  const s = scale(ctx, L.zoom || 1, o), k = open > 0.75 ? "open" : open > 0.25 ? "ajar" : "closed";
  ctx.save(); ctx.imageSmoothingEnabled = false; ctx.beginPath(); ctx.rect(L.x, L.y, L.w, L.h); ctx.clip();
  put(ctx, "door_lounge_" + k, L.door.x, L.door.y - 4 * s.u, s); ctx.restore();
}

// Light over people and furniture: lamps, the tv and arcade glow, the jukebox while music plays
export function drawLoungeLights(ctx, L, now, o = {}) {
  if (!L || !has()) return;
  const s = scale(ctx, L.zoom || 1, o), t = o.still ? 0 : now;
  if (L.rooms.lounge.sign.over) drawPlaque(ctx, L.rooms.lounge, "lounge", s);           // no free wall for it: it hangs in front
  if (L.rooms.play.sign.over) drawPlaque(ctx, L.rooms.play, "play", s);
  for (const it of L.items) {
    const at = (key) => { const p = point(it.kind, key, s); return [it.anchor.x + p[0], it.anchor.y + p[1]]; };
    if (it.kind === "floor_lamp") { glow(ctx, WARM, ...at("glow"), 34, 0.75, s); glow(ctx, WARM, ...at("pool"), 78, 0.6, s); }
    else if (it.kind === "tv") glow(ctx, it.busy && Math.floor(now / 14) % 2 ? "#e89a78" : "#6fb8e0", ...at("glow"), 62, 0.42 + 0.06 * Math.sin(t * 2.3) + 0.04 * Math.sin(t * 7.1), s);
    else if (it.kind === "arcade") glow(ctx, "#9aa6ff", ...at("glow"), 30, (it.busy ? 0.6 : 0.35) + 0.08 * Math.sin(t * 5), s);
    else if (it.kind === "jukebox") glow(ctx, BULB[o.music || it.busy ? Math.floor(t * 1.6) % 3 : 0], ...at("glow"), 44, o.music || it.busy ? 0.5 + 0.2 * Math.abs(Math.sin(t * 2.5)) : 0.2, s);
    else if (it.kind === "coffee_bar") glow(ctx, WARM, it.anchor.x, it.anchor.y - 30 * s.u, 70, 0.4, s);
  }
}

// ------------------------------------------------------------------------------------------------
// The cat, feet at (x, y), looking right (flip: left). pose: walk (4 frames), sit, sleep, stretch (2).
// Also drawCat(ctx, x, y, pose, seconds, { zoom, flip, alpha, still }). True when it drew.

export function drawCat(ctx, x, y, pose, frame = 0, zoom = 1, flip = false) {
  const a = A.furnitureAnims("cat")[pose]; if (!a) return false;
  const o = zoom && typeof zoom === "object" ? zoom : { zoom, flip }, i = o === zoom ? (o.still ? 0 : Math.floor(frame * a.fps)) : Math.floor(frame);
  return A.drawFurniture(ctx, `cat:cat_${pose}_${((i % a.frames) + a.frames) % a.frames}`, x, y, o.zoom || 1, { flip: o.flip, alpha: o.alpha });
}
