// Workers: the seated, standing and walking figure of an agent (or the lead).
import { KIND, DEPTS } from "../kinds.js";
import * as P from "../pixels.js";
import { M, READING, TYPING, artScale, blit, clamp, cubeOf, dprOf, geo, isLead, kindOf, snap, unit } from "./base.js";

// ------------------------------------------------------------------------------------------------
// Frames: pixels.js builds the base worker (head, torso, legs, outfit decal). This module adds
//  - outfit cues on the head and shoulders, so a department reads even when only the head and
//    shoulders show above the desk (front view: a down-facing seated worker shows rows 0..14 only):
//    lab coat collar, hoodie hood, headset mic, vest straps, badge lanyard, cap + earpiece + shades,
//    tie knot + red pen, scarf, hard hat, blazer lapels, shirt collar + pocket pen
//  - extra frames for fx.js (placeholders in the same pixel style until the Blender art lands):
//    flail-<down|up>-<0..3>  arms waving over the head, mouth open (jump and flail of a fire)
//    run-<down|up|side>-<0..3>  panicked sprint: arms up (down/up), lean and long stride (side)
//    carry-<down|up|side>-<0..3>  walking with a cardboard box held in front (a hire)
// Same 20x26 grid and letters as pixels.js; extra letters: y Y u hard hat, v V red pen, t T scarf,
// B D E F cardboard box.

export const FX_FRAMES = [
  ...["down", "up"].flatMap((d) => [0, 1, 2, 3].map((i) => `flail-${d}-${i}`)),
  ...["down", "up", "side"].flatMap((d) => [0, 1, 2, 3].map((i) => `run-${d}-${i}`)),
  ...["down", "up", "side"].flatMap((d) => [0, 1, 2, 3].map((i) => `carry-${d}-${i}`)),
];
// Where the box is drawn inside a carry frame (art px in the 20x26 sprite, before a left flip)
export const CARRY_BOX = { down: { x: 4, y: 12, w: 12, h: 8 }, up: { x: 2, y: 13, w: 16, h: 4 }, side: { x: 12, y: 11, w: 7, h: 8 } };
// Which head/shoulder cue each outfit gets (for the key or a tooltip)
export const OUTFIT_CUES = {
  labcoat: "lab coat collar", hoodie: "hood", darkhoodie: "headset mic", vest: "vest straps", polo: "badge lanyard",
  jacket: "cap and earpiece", shirttie: "tie knot", cardigan: "scarf", hivis: "hard hat", blazer: "blazer lapels", shirt: "shirt collar",
};
// true: drawWorker draws the fire and hire poses itself when given o.fire / o.box (fx.js can skip
// its own arms and in-arms box)
export const WORKER_FX_FRAMES = true;

const EXTRA_PAL = { y: "#f2c94c", Y: "#c4922a", u: "#fff1a8", v: "#e0484f", V: "#f4f1e8", B: "#b98a55", D: "#8a6540", E: "#e8d6a0", F: "#a47a4a" };
const palCache = P.lru(400);
function paletteOf(look) {
  let p = palCache.get(look.key);
  if (!p) {
    const acc = look.dept || "#9fd8cb";
    p = { ...P.workerPalette(look), ...EXTRA_PAL, t: acc, T: P.shade(acc, 0.3) };
    palCache.set(look.key, p);
  }
  return p;
}

const GW = 20, GH = 26;
const ARMISH = new Set(["r", "R", "q", "Q", "s"]);
// outline: '.' cells next to any non-ink cell become ink (an explicit 'k' border gets no second ring)
function outline(g) {
  const out = g.map((r) => r.slice());
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    if (g[y][x] !== ".") continue;
    const n = (yy, xx) => yy >= 0 && yy < GH && xx >= 0 && xx < GW && g[yy][xx] !== "." && g[yy][xx] !== "k";
    if (n(y - 1, x) || n(y + 1, x) || n(y, x - 1) || n(y, x + 1)) out[y][x] = "k";
  }
  return out.map((r) => r.join(""));
}

// Left arm poses for the flail / run (front and back views); the right arm is the mirror (x -> 19 - x)
const ARM = {
  up: [[2, 11, "r"], [3, 11, "r"], [2, 10, "r"], [3, 10, "r"], [2, 9, "q"], [3, 9, "q"], [2, 8, "q"], [3, 8, "q"], [2, 7, "s"], [3, 7, "s"]],
  high: [[3, 11, "r"], [2, 11, "r"], [2, 10, "r"], [1, 9, "q"], [2, 9, "q"], [1, 8, "q"], [1, 7, "q"], [1, 6, "s"], [2, 6, "s"], [1, 5, "s"]],
  out: [[3, 12, "r"], [2, 12, "r"], [2, 11, "r"], [1, 11, "r"], [1, 10, "q"], [2, 10, "q"], [1, 9, "q"], [1, 8, "s"], [2, 8, "s"]],
  low: [[3, 12, "r"], [3, 13, "r"], [2, 13, "r"], [2, 14, "q"], [1, 15, "q"], [1, 16, "s"], [2, 16, "s"]],
};
const FLAIL_L = ["up", "out", "high", "low"], FLAIL_R = ["out", "high", "low", "up"];
const RUN_L = ["up", "high", "up", "high"], RUN_R = ["high", "up", "high", "up"];

function buildRows(frame, look) {
  const [pose, dir, v] = String(frame).split("-");
  const view = dir === "down" ? "front" : dir === "up" ? "back" : "side", i = (+v || 0) & 3;
  const fx = pose === "flail" || pose === "run" || pose === "carry";
  const base = fx ? `walk-${pose === "flail" ? (dir === "up" ? "up" : "down") : dir}-${i}` : frame;
  const g = P.workerGrid(base, look).map((r) => r.replace(/k/g, ".").split(""));
  let hx = 0, hy = 0, oy = 0;
  if (pose === "stand" && v === "0") { oy = 1; hy = 1; }
  if (pose === "sit") { if (v === "idle1") hy = 1; if (v === "read1") hx = 1; }
  const x0 = 5 + hx, y0 = 1 + hy, ty = 11 + oy;
  const at = (x, y, ch) => { if (y >= 0 && y < GH && x >= 0 && x < GW) g[y][x] = ch; };
  const on = (x, y, ch) => { if (y >= 0 && y < GH && x >= 0 && x < GW && g[y][x] !== ".") g[y][x] = ch; };
  const hd = (lx, ly, ch) => at(x0 + lx, y0 + ly, ch);              // head-local (0, 0) = sprite (x0, y0)
  const outfit = look.outfit || "shirt", O = view;

  const stripArms = (x0a, x1a, y0a, y1a, refill) => {
    for (let y = y0a; y <= y1a; y++) for (let x = x0a; x <= x1a; x++) if (ARMISH.has(g[y][x])) g[y][x] = refill && refill(x, y) ? refill(x, y) : ".";
  };
  const arm = (name, right) => { for (const [x, y, ch] of ARM[name]) at(right ? 19 - x : x, y, right ? ch.toUpperCase() === "S" ? "s" : ch.toUpperCase() : ch); };

  // ---- outfit cues (head and shoulders) ----
  cues();
  function cues() {
    const front = O === "front", back = O === "back", side = O === "side";
    if (outfit === "hivis") {                                        // hard hat, every view
      for (let ly = 0; ly <= 2; ly++) for (let lx = -1; lx <= 10; lx++) { const c = g[y0 + ly] && g[y0 + ly][x0 + lx]; if (c === "h" || c === "H" || c === "j") hd(lx, ly, "."); }
      if (side) {
        for (let lx = 2; lx <= 7; lx++) hd(lx, 0, "y");
        for (let lx = 1; lx <= 8; lx++) hd(lx, 1, "y");
        for (let lx = 0; lx <= 9; lx++) hd(lx, 2, "y");
        for (let lx = 0; lx <= 11; lx++) hd(lx, 3, "Y");
        hd(3, 1, "u"); hd(2, 2, "u");
      } else {
        for (let lx = 2; lx <= 7; lx++) hd(lx, 0, "y");
        for (let lx = 1; lx <= 8; lx++) hd(lx, 1, "y");
        for (let lx = 0; lx <= 9; lx++) hd(lx, 2, "y");
        for (let lx = -2; lx <= 11; lx++) hd(lx, 3, "Y");
        hd(4, 0, "u"); hd(5, 0, "u"); hd(2, 1, "u"); hd(1, 2, "u");
      }
    }
    if (back && outfit === "cardigan") { for (let x = 5; x <= 14; x++) on(x, ty, x % 3 ? "t" : "T"); }
    if (!front) return;
    switch (outfit) {
      case "labcoat":                                               // safety goggles up on the forehead, wide white collar
        hd(0, 9, "w"); hd(9, 9, "w");
        for (let lx = -1; lx <= 10; lx++) hd(lx, 3, "m"); hd(1, 3, "g"); hd(2, 3, "g"); hd(3, 3, "M"); hd(6, 3, "M"); hd(7, 3, "g"); hd(8, 3, "g");
        on(6, ty, "w"); on(7, ty, "w"); on(12, ty, "w"); on(13, ty, "w");
        on(6, ty + 1, "w"); on(7, ty + 1, "W"); for (let x = 8; x <= 11; x++) on(x, ty + 1, "i"); on(12, ty + 1, "W"); on(13, ty + 1, "w");
        on(7, ty + 2, "w"); on(12, ty + 2, "w");
        break;
      case "hoodie": case "darkhoodie": {                           // hood bunched round the neck
        hd(-1, 8, "c"); hd(-1, 9, "c"); hd(-2, 9, "c"); hd(-2, 10, "C");
        hd(10, 8, "C"); hd(10, 9, "C"); hd(11, 9, "C"); hd(11, 10, "C");
        on(5, ty, "C"); on(6, ty, "d"); on(7, ty, "c"); on(12, ty, "c"); on(13, ty, "d"); on(14, ty, "C");
        on(8, ty + 1, "w"); on(11, ty + 1, "w"); on(8, ty + 2, "W"); on(11, ty + 2, "W");
        if (outfit === "darkhoodie") {                               // headset: bigger ear cup, boom, lit mic
          hd(-2, 5, "m"); hd(-2, 6, "M"); hd(-2, 7, "m");
          hd(0, 8, "m"); hd(1, 9, "m"); hd(2, 9, "m"); hd(3, 9, "a"); hd(4, 9, "a"); hd(3, 8, "A");
        }
        break;
      }
      case "vest":                                                  // shirt shoulders, vest straps, collar points
        on(4, ty, "i"); on(5, ty, "i"); on(14, ty, "i"); on(15, ty, "i");
        on(6, ty, "c"); on(7, ty, "C"); on(8, ty, "w"); on(11, ty, "w"); on(12, ty, "C"); on(13, ty, "c");
        on(3, ty + 1, "i"); on(4, ty + 1, "i"); on(5, ty + 1, "i"); on(14, ty + 1, "i"); on(15, ty + 1, "i");
        on(6, ty + 1, "c"); on(7, ty + 1, "C"); for (let x = 8; x <= 11; x++) on(x, ty + 1, "i"); on(12, ty + 1, "C"); on(13, ty + 1, "c");
        on(6, ty + 2, "c"); on(7, ty + 2, "C"); on(8, ty + 2, "i"); on(9, ty + 2, "i"); on(10, ty + 2, "i"); on(11, ty + 2, "a"); on(12, ty + 2, "C"); on(13, ty + 2, "c");
        on(7, ty + 3, "c"); on(8, ty + 3, "C"); on(9, ty + 3, "i"); on(10, ty + 3, "i"); on(11, ty + 3, "C"); on(12, ty + 3, "c");
        break;
      case "polo":                                                  // collar, lanyard, badge
        on(6, ty, "d"); on(7, ty, "d"); on(12, ty, "d"); on(13, ty, "d"); on(8, ty, "a"); on(11, ty, "a");
        on(8, ty + 1, "a"); on(11, ty + 1, "a"); on(9, ty + 1, "c"); on(10, ty + 1, "c");
        on(9, ty + 2, "x"); on(10, ty + 2, "x"); on(8, ty + 2, "A"); on(11, ty + 2, "A");
        on(8, ty + 3, "w"); on(9, ty + 3, "a"); on(10, ty + 3, "a"); on(11, ty + 3, "w");
        on(8, ty + 4, "w"); on(9, ty + 4, "W"); on(10, ty + 4, "W"); on(11, ty + 4, "w");
        break;
      case "jacket":                                                // shades and a coiled earpiece (the cap is gear)
        for (let lx = 1; lx <= 8; lx++) hd(lx, 5, "e"); hd(2, 6, "e"); hd(3, 6, "e"); hd(6, 6, "e"); hd(7, 6, "e"); hd(2, 5, "g");
        hd(10, 5, "x"); hd(10, 7, "x"); hd(11, 8, "x"); hd(11, 9, "x"); hd(10, 10, "x");
        on(6, ty, "d"); on(13, ty, "d");
        break;
      case "shirttie":                                              // collar wings, tie knot, red pen behind the ear
        on(6, ty, "w"); on(7, ty, "w"); on(8, ty, "w"); on(9, ty, "n"); on(10, ty, "n"); on(11, ty, "w"); on(12, ty, "w"); on(13, ty, "w");
        on(7, ty + 1, "w"); on(12, ty + 1, "w"); on(9, ty + 1, "n"); on(10, ty + 1, "n"); on(9, ty + 2, "n"); on(10, ty + 2, "n"); on(9, ty + 3, "n");
        hd(10, 4, "v"); hd(11, 3, "v"); hd(12, 2, "V");
        break;
      case "cardigan":                                              // scarf wrapped up to the chin, one end hanging
        hd(0, 9, "t"); hd(9, 9, "t");
        for (let x = 5; x <= 14; x++) on(x, ty, x === 7 || x === 12 ? "T" : "t");
        for (let x = 6; x <= 13; x++) on(x, ty + 1, "T");
        on(12, ty + 2, "t"); on(13, ty + 2, "t"); on(12, ty + 3, "w"); on(13, ty + 3, "w"); on(12, ty + 4, "t"); on(13, ty + 4, "t"); on(12, ty + 5, "T"); on(13, ty + 5, "T");
        break;
      case "hivis":                                                 // reflective straps over the shoulders
        on(6, ty, "x"); on(13, ty, "x"); on(6, ty + 1, "x"); on(13, ty + 1, "x"); on(7, ty + 2, "x"); on(12, ty + 2, "x");
        break;
      case "blazer":                                                // lapels, shirt and tie, gold pin and pocket square
        on(5, ty, "C"); on(6, ty, "d"); on(7, ty, "w"); on(8, ty, "w"); on(9, ty, "n"); on(10, ty, "n"); on(11, ty, "w"); on(12, ty, "w"); on(13, ty, "d"); on(14, ty, "C");
        on(5, ty + 1, "C"); on(6, ty + 1, "d"); on(7, ty + 1, "a"); on(8, ty + 1, "w"); on(9, ty + 1, "n"); on(10, ty + 1, "n"); on(11, ty + 1, "w"); on(12, ty + 1, "d"); on(13, ty + 1, "d"); on(14, ty + 1, "C");
        on(6, ty + 2, "C"); on(7, ty + 2, "d"); on(8, ty + 2, "d"); on(9, ty + 2, "n"); on(10, ty + 2, "n"); on(11, ty + 2, "d"); on(12, ty + 2, "a"); on(13, ty + 2, "C");
        on(8, ty + 3, "C"); on(11, ty + 3, "C");
        break;
      default:                                                      // shirt: open collar, pocket pen
        on(6, ty, "d"); on(7, ty, "w"); on(12, ty, "w"); on(13, ty, "d"); on(8, ty + 1, "w"); on(11, ty + 1, "w");
        on(12, ty + 1, "a"); on(11, ty + 2, "C"); on(12, ty + 2, "C");
    }
  }

  // ---- fire and hire poses ----
  if (pose === "flail" || (pose === "run" && view !== "side")) {
    stripArms(1, 4, 11, 20); stripArms(15, 18, 11, 20);
    for (let y = 11; y <= 11; y++) { if (g[y][4] === ".") g[y][4] = "c"; if (g[y][15] === ".") g[y][15] = "c"; }
    const L = pose === "flail" ? FLAIL_L : RUN_L, R = pose === "flail" ? FLAIL_R : RUN_R;
    arm(L[i], false); arm(R[i], true);
    if (view === "front") { hd(4, 8, "o"); hd(5, 8, "o"); hd(4, 9, "o"); hd(5, 9, "o"); }   // open mouth
  }
  if (pose === "run" && view === "side") {
    for (let y = 0; y <= 18; y++) g[y] = [".", ...g[y].slice(0, GW - 1)];   // lean into the run
    if (i === 0 || i === 2) { at(15, 24, "f"); at(16, 24, "f"); at(4, 24, "f"); }
    hd(7, 9, "o"); hd(7, 8, "o");
  }
  if (pose === "carry") {
    if (view === "front") {
      stripArms(2, 4, 12, 19); stripArms(15, 17, 12, 19);
      box(4, 12, 12, 8);
      at(3, 12, "r"); at(3, 13, "r"); at(3, 14, "q"); at(3, 15, "s"); at(4, 15, "s"); at(4, 16, "s");
      at(16, 12, "R"); at(16, 13, "R"); at(16, 14, "Q"); at(16, 15, "s"); at(15, 15, "s"); at(15, 16, "s");
    } else if (view === "back") {
      stripArms(2, 4, 12, 19); stripArms(15, 17, 12, 19);
      for (let y = 13; y <= 16; y++) { at(2, y, y === 13 ? "E" : "B"); at(17, y, y === 13 ? "E" : "D"); }
      at(3, 12, "r"); at(4, 12, "r"); at(3, 13, "r"); at(3, 14, "R"); at(16, 12, "R"); at(15, 12, "R"); at(16, 13, "R"); at(16, 14, "R");
    } else {
      stripArms(5, 14, 12, 18, (x, y) => (x >= 7 && x <= 12 ? (x === 7 ? "d" : x === 12 ? "C" : "c") : null));
      at(9, 12, "r"); at(10, 12, "r"); at(10, 13, "r"); at(11, 14, "q");
      box(12, 11, 7, 8);
      at(12, 14, "s"); at(13, 14, "s");
    }
  }
  function box(bx, by, w, h) {
    for (let y = by; y < by + h; y++) for (let x = bx; x < bx + w; x++) {
      const edge = y === by || y === by + h - 1 || x === bx || x === bx + w - 1;
      at(x, y, edge ? "k" : y === by + 1 ? "E" : y === by + h - 2 || x === bx + w - 2 ? "D" : "B");
    }
    const mid = bx + (w >> 1);
    for (let y = by + 1; y < by + Math.min(h - 1, 4); y++) { at(mid - 1, y, "E"); if (w > 8) at(mid, y, "E"); }   // packing tape
    at(bx + 2, by + h - 3, "F"); at(bx + 3, by + h - 3, "F");          // a scuff
  }

  let rows = outline(g);
  // seated behind a desk: nothing below the hands (as pixels.js does)
  if (pose === "sit" && view === "front") rows = rows.map((r, y) => (y > P.SIT_HANDS_ROW + hy ? ".".repeat(GW) : r));
  return rows;
}

const rowCache = P.lru(1500);
// workerRows(frame, look): the 20x26 letter rows of any frame (base, cue'd, flail/run/carry)
export function workerRows(frame, look) {
  const outfit = look.outfit || "shirt", key = frame + "|" + outfit + "|" + (look.gear === undefined ? "" : look.gear) + "|" + look.shape + "|" + (look.glasses ? 1 : 0);
  let rows = rowCache.get(key);
  if (!rows) { rows = buildRows(frame, look); rowCache.set(key, rows); }
  return rows;
}
const frameCache = P.lru(1500);
// workerSprite(look, frame, D, flip): cached canvas of a frame at D device px per art px
export function workerSprite(look, frame, D, flip = false) {
  const key = look.key + "|" + frame + "|" + D + "|" + (flip ? 1 : 0);
  let cv = frameCache.get(key);
  if (!cv) {
    try { cv = P.bake(workerRows(frame, look), paletteOf(look), D, flip); }
    catch (e) { cv = P.workerFrame(look, /^(flail|run|carry)-/.test(frame) ? frame.replace(/^(flail|run|carry)-(\w+)-/, (m, p, d) => `walk-${p === "flail" && d !== "up" ? "down" : d}-`) : frame, D, flip); }
    frameCache.set(key, cv);
  }
  return cv;
}

// Which frame drawWorker uses for a fire stage / a carried box (null: the normal frame)
export function fxFrame(o, t, dir) {
  const f = o && o.fire;
  if (f && f.stage) {
    if (f.stage === "jump") return { frame: `flail-${dir === "up" ? "up" : "down"}-${Math.floor((t || 0) * 9) & 3}`, lift: 0 };
    if (f.stage === "flail") return { frame: `flail-down-${Math.floor((t || 0) * 9) & 3}`, lift: 0 };
    if (f.stage === "run") { const i = Math.floor((o.walkT || 0) * 12) & 3; return { frame: `run-${dir}-${i}`, lift: i % 2 }; }
  }
  if (o && o.box && (o.pose === "walk" || o.walking)) { const i = o.still ? 1 : Math.floor((o.walkT || 0) * 8) & 3; return { frame: `carry-${dir}-${i}`, lift: i % 2 }; }
  return null;
}

// ------------------------------------------------------------------------------------------------
// Worker: 20x26 art px, snapped to the art grid of its own cubicle

function seatedFrame(agent, look, t, still) {
  const state = agent ? agent.state : "working", kind = kindOf(agent), ph = look.phase;
  if (state === "quiet") return "idle1";
  if (still) return "idle0";
  if (state === "working" && TYPING[kind]) {
    const burst = 1.2 + (look.h % 100) / 100 * 1.8, pause = 0.3 + ((look.h >>> 7) % 100) / 100 * 0.6, cyc = burst + pause;
    if ((t + ph * cyc) % cyc < burst) return "type" + [0, 1, 2, 1][Math.floor(t * 10) % 4];
    return "idle0";
  }
  if (state === "working" && READING[kind]) return Math.floor(t / 2.4 + ph * 2) % 2 ? "read1" : "read0";
  const c = (t + ph * 1.6) % 1.6;
  return c < 1.0 ? "idle1" : "idle0";
}

const WALK_TOP = -16;                                                // a walking worker's sprite top, rows above (x, y)

// The look of an agent: department outfit (agent.dept), the lead's blazer (agent.role === "lead")
export function lookOf(agent, id) {
  const lead = agent && agent.role === "lead", dept = agent && DEPTS[agent.dept] ? agent.dept : "general";
  return P.lookFor(agent ? agent.id : id, DEPTS[dept].color, dept, lead ? "lead" : "");
}

// drawWorker(ctx, x, y, desk, agent, t, o): (x, y) is the worker's spot; at (desk.seatX, desk.seatY)
// a seated worker lines up with the desk. o: pose ("sit" | "walk" | "stand"), facing, walkT, dip,
// alpha, still, empty (false: in the seat but standing). A lead (agent.role === "lead" or a desk id
// "lead:...") sits at a virtual cubicle around floor.lead's seat; pass floor.lead as the desk.
export function drawWorkerPixel(ctx, x, y, desk, agent, t, o = {}) {
  if (typeof desk === "number") desk = { x: x - desk, y: y - desk, w: desk * 2.2, h: desk * 2.2, seatX: x, seatY: y, facing: o.facing === "up" ? "up" : "down" };
  desk = cubeOf(desk, agent);
  const k = artScale(desk), { d, D, u } = unit(ctx, k, o), g = geo(desk, u, d);
  const look = lookOf(agent, desk.id), still = !!o.still;
  const pose = o.pose || (o.walking ? "walk" : "sit");
  let facing = o.facing || (desk.facing === "up" ? "up" : "down");
  if (pose === "sit") facing = desk.facing === "up" ? "up" : "down";
  const dir = facing === "left" || facing === "right" ? "side" : facing, flip = facing === "left";
  let frame, lift = 0;
  if (pose === "walk") { const i = still ? 1 : Math.floor((o.walkT || 0) * 8) % 4; frame = `walk-${dir}-${i}`; lift = i % 2; }
  else if (pose === "stand") frame = `stand-${dir}-${(o.dip || 0) >= 0.5 ? 0 : 1}`;
  else frame = `sit-${dir}-${seatedFrame(agent, look, t, still)}`;
  // fire (o.fire = spot().fire: jump / flail / run) and hire (o.box while walking): fx frames.
  // Reduced motion (still) keeps the normal frames. o.fxFrames === false turns this off.
  let fxf = null;
  if (!still && o.fxFrames !== false && pose !== "sit") fxf = fxFrame({ ...o, pose }, t, dir);
  let fflip = flip;
  if (fxf) { frame = fxf.frame; lift = fxf.lift; if (o.fire && o.fire.stage !== "run") fflip = o.fire.stage === "flail" && facing === "left"; }

  // snap to the art grid anchored at this worker's seat, so a seated worker lines up with the desk
  const seatX = g.ox + g.cx * u, seatY = g.oy + g.r0 * u;
  const dip = pose === "sit" && (o.dip || 0) >= 0.5 ? 1 : 0;
  // sprite top relative to (x, y), in art rows: seated it lines up with the desk; walking the feet
  // are 8 rows below (x, y); in between (walking up to or away from the seat) it slides smoothly
  let off = g.wy - g.r0;
  if (pose !== "sit") { const f = clamp(Math.hypot(x - desk.seatX, y - desk.seatY) / Math.max(8, desk.h * 0.6), 0, 1); off = Math.round(off + (WALK_TOP - off) * f); }
  const X = seatX + Math.round((x - desk.seatX) / u) * u - 10 * u, Y = seatY + (Math.round((y - desk.seatY) / u) + dip - lift + off) * u;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // a down-facing seated worker sits in front of their chair: the chair first, at full opacity (it
  // is furniture, it does not fade with the worker), only above the desk. drawDesk leaves it out
  // while the seat is taken. (o.empty === false: in the seat but standing up, as while rising)
  if (g.down && (pose === "sit" || o.empty === false)) {
    const cv = P.sprite("chairFront", D), rows = clamp(g.top - g.chairY, 1, 12);
    ctx.drawImage(cv, 0, 0, cv.width, rows * D, g.ox + (g.cx - 7) * u, g.oy + g.chairY * u, cv.width / d, rows * u);
  }
  ctx.globalAlpha = clamp(o.alpha == null ? 1 : o.alpha, 0, 1);
  // standing or walking inside a down-facing cubicle: the desk hides the legs
  const clipped = g.down && pose !== "sit" && Math.abs(x - desk.seatX) < (g.dw * u) / 2 && Y + 24 * u > g.oy + g.top * u && Y < g.oy + g.front * u;
  if (clipped) { ctx.beginPath(); ctx.rect(X - 2 * u, Y - 2 * u, 24 * u, g.oy + g.top * u - (Y - 2 * u)); ctx.clip(); }
  if (pose !== "sit") blit(ctx, P.sprite("shadowW", D), X + 2 * u, Y + (23 + lift) * u, d);
  blit(ctx, workerSprite(look, frame, D, fflip), X, Y, d);
  // the chair back hides an up-facing seated worker's lower back
  if (pose === "sit" && dir === "up") blit(ctx, P.sprite("chairBack", D), g.ox + (g.cx - 7) * u, g.oy + g.chairY * u, d);

  if (pose === "sit" && agent && agent.state === "working" && (agent.kind === "think" || !KIND[agent.kind])) {
    // thought bubble: each dot lights 400ms in a 1.2s cycle
    const bx = X + 16 * u, by = Y - 1 * u, lit = still ? -1 : Math.floor(((t + look.phase * 1.2) % 1.2) / 0.4);
    blit(ctx, P.sprite("thought", D), bx, by, d);
    for (let i = 0; i < 3; i++) { ctx.fillStyle = still || i === lit ? "#33404f" : "#a4b2c1"; ctx.fillRect(bx + (3 + i * 3) * u, by + 2 * u, 2 * u, 2 * u); }
  }
  if (pose === "sit" && agent && agent.state === "quiet") {
    const zc = P.sprite("zed", D);
    for (let i = 0; i < 2; i++) {
      const kk = still ? 0.3 + i * 0.4 : (t * 0.45 + i * 0.5 + look.phase) % 1;
      ctx.globalAlpha = clamp(o.alpha == null ? 1 : o.alpha, 0, 1) * (still ? 0.9 : Math.sin(kk * Math.PI));
      blit(ctx, zc, X + (16 + Math.round(kk * 3)) * u, Y + (4 - Math.round(kk * 6)) * u, d);
    }
  }
  ctx.restore();
}

// ================================================================================================
// Blender characters (art/characters.json + sheets). drawWorker draws these once they are loaded
// and falls back to the pixel art above until then (or when the files are missing).
//  - outfit: the department (research frontend backend data qa security review docs ops general);
//    the lead wears "lead". Hair shape, skin and hair colour come from a hash of the agent id, the
//    colours from the JSON's swap tables (exact-RGB palette swap per frame, cached).
//  - anchor (feet, or the seat point when seated) goes on the worker's spot (x, y); seated that is
//    the desk's seat. Zoom is a whole number (art.js officeZoom when it exists); the 2x sheet is used
//    whenever the device scale is even, so every sheet pixel is a whole number of device pixels.

let ART = null;                                                      // art.js module, when it exists
const hasDom = typeof document !== "undefined" && typeof Image !== "undefined";
if (hasDom) import("../art.js").then((m) => { ART = m; }, () => import("./art.js").then((m) => { ART = m; }, () => {}));
const fn = (name) => (ART && typeof ART[name] === "function" ? ART[name] : null);

const CH = { meta: null, req: null, failed: false, imgs: new Map() };
const ART_URL = "/art/";
function notify() { try { if (hasDom) document.dispatchEvent(new CustomEvent("office:art", { detail: { what: "characters" } })); } catch { /* ignore */ } }
// The parsed characters.json, or null while loading / missing
export function charMeta() {
  const f = fn("characters");
  if (f) { try { const m = f(); if (m && m.sections) return m; } catch { /* fall through */ } }
  if (CH.meta || CH.failed || !hasDom || typeof fetch !== "function") return CH.meta;
  if (!CH.req) CH.req = fetch(ART_URL + "characters.json").then((r) => (r.ok ? r.json() : null)).then((m) => { if (m && m.sections && m.anims) { CH.meta = m; notify(); } else CH.failed = true; }, () => { CH.failed = true; });
  return null;
}
// The extra frames (characters_life.json, art/build_characters_life.py): breaks, the playground, small touches at
// the desk. null while it loads; its sheets load per outfit on first use.
const LIFE = { meta: null, req: null }, lifeSheet = (look, res) => `characters/life_${look.outfit}_${res}.png`;
export function lifeMeta() {
  if (!LIFE.req && hasDom && charMeta()) LIFE.req = fetch(ART_URL + "characters_life.json").then((r) => (r.ok ? r.json() : null)).then((m) => {
    if (!m || !m.sections) return;
    m.index = new Map(m.frameNames.map((n, i) => [n, i * 6])); LIFE.meta = m; notify();
  }).catch(() => {});
  return LIFE.meta;
}
// A loaded sheet image for a JSON path ("characters/research_2x.png"), or null while loading
function sheet(path) {
  if (!path) return null;
  const f = fn("image");
  if (f) { try { const im = f(ART_URL + path); if (im) return im.complete === false || im.naturalWidth === 0 ? null : im; } catch { /* own loader */ } }
  let im = CH.imgs.get(path);
  if (!im) {
    if (!hasDom) return null;
    im = new Image(); im.decoding = "async"; im.onload = notify; im.onerror = () => { im.bad = true; };
    im.src = ART_URL + path; CH.imgs.set(path, im);
  }
  return im.complete && im.naturalWidth > 0 && !im.bad ? im : null;
}

const OUTFITS_B = ["research", "frontend", "backend", "data", "qa", "security", "review", "docs", "ops", "general", "lead"];
const hashId = (s) => { s = String(s || ""); let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
// The Blender look of an agent: { outfit, hair (shape), skin, hairColor (swap keys), phase, h, key }
export function charLook(agent, id, lead = false) {
  const m = charMeta(), aid = (agent && agent.id) || id || "";
  const h = hashId(aid), dept = agent && agent.dept, own = (agent && agent.look) || {}, worn = (list, v, i) => (list.includes(v) ? v : list[i % list.length] || "");
  const outfit = lead || (agent && agent.role === "lead") ? "lead" : OUTFITS_B.includes(own.outfit) ? own.outfit : OUTFITS_B.includes(dept) && dept !== "lead" ? dept : "general";
  const hairs = (m && m.hairs) || ["short", "bob", "bun", "curly"];
  const skins = m && m.swap ? Object.keys(m.swap.skin || {}) : [], hcols = m && m.swap ? Object.keys(m.swap.hair || {}) : [];
  const hair = worn(hairs, own.hair, h >>> 6), skin = worn(skins, own.skin, h), hairColor = worn(hcols, own.hairColor, h >>> 11);
  return { outfit, hair, skin, hairColor, phase: ((h >>> 16) % 1000) / 1000, h, key: outfit + "/" + hair + "|" + skin + "|" + hairColor };
}

// One frame of a section, palette-swapped, as its own small canvas (cached; null while loading)
const swapCache = P.lru(2500);
function swapMap(m, look) {
  const K = m.swap && m.swap.keys, map = new Map();
  if (!K) return map;
  const put = (a, b) => { if (a && b && a.join(",") !== b.join(",")) map.set((a[0] << 16) | (a[1] << 8) | a[2], b); };
  const sk = m.swap.skin && m.swap.skin[look.skin], hr = m.swap.hair && m.swap.hair[look.hairColor];
  if (sk) { (K.skin || []).forEach((c, i) => put(c, sk.tones[i])); put(K.blush, sk.blush); }
  if (hr) (K.hair || []).forEach((c, i) => put(c, hr.tones[i]));
  return map;
}
function frameCanvas(m, look, res, name, isChair) {
  const key = (isChair ? "chair" : look.key) + "|" + res + "|" + name;
  let c = swapCache.get(key);
  if (c) return c;
  let f, img;
  const L = LIFE.meta, li = !isChair && L ? L.index.get(name) : undefined;
  if (li !== undefined) {
    const a = L.sections[look.outfit + "/" + look.hair]; if (!a) return null;
    const [x, y, w, h, ox, oy] = a[res].slice(li, li + 6);
    f = { x, y, w, h, ox, oy }; img = sheet(lifeSheet(look, res));
  } else {
    const src = isChair ? m.chairs : m.sections[look.outfit + "/" + look.hair];
    if (!src) return null;
    f = src.frames && src.frames[res] && src.frames[res][name]; img = sheet(src.sheet && src.sheet[res]);
  }
  if (!f || !img) return null;
  c = document.createElement("canvas"); c.width = f.w; c.height = f.h;
  const g = c.getContext("2d", { willReadFrequently: true }); g.imageSmoothingEnabled = false;
  g.drawImage(img, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  if (!isChair) {
    const map = swapMap(m, look);
    if (map.size) {
      try {
        const d = g.getImageData(0, 0, f.w, f.h), a = d.data;
        for (let i = 0; i < a.length; i += 4) { if (!a[i + 3]) continue; const t = map.get((a[i] << 16) | (a[i + 1] << 8) | a[i + 2]); if (t) { a[i] = t[0]; a[i + 1] = t[1]; a[i + 2] = t[2]; } }
        g.putImageData(d, 0, 0);
      } catch { /* tainted canvas: keep the key colours */ }
    }
  }
  c.ox = f.ox; c.oy = f.oy;
  swapCache.set(key, c);
  return c;
}

// Whole-number zoom (CSS px per 1x art px) for a desk: desk.zoom (layout's art mode), else art.js
// officeZoom for an art-mode desk, else (old square desks) about one zoom step per 60 CSS px
export function charZoom(desk) {
  if (desk && Number.isInteger(desk.zoom) && desk.zoom >= 1) return desk.zoom;
  const oz = fn("officeZoom");
  if (oz && desk && desk.anchor) { try { const z = oz(desk); if (z >= 1) return Math.round(z); } catch { /* fallback */ } }
  const edge = M.deskEdge || (desk && (desk.w || desk.desk)) || 60;
  return Math.max(1, Math.round(edge / 60));
}
// The seat point the furniture uses (art.js seatAt), else the layout's
function seatOf(desk, cube) {
  const f = fn("seatAt");
  if (f && desk && desk.anchor) { try { const p = f(desk); if (p && isFinite(p.x) && isFinite(p.y)) return p; } catch { /* layout's */ } }
  return { x: cube.seatX, y: cube.seatY };
}
// true once the Blender characters can be drawn
export function blenderReady() { const m = charMeta(); return !!(m && m.sections && m.anims); }

// Frame name for a pose. Returns { name, flip, chair: "front"|"back"|"backEmpty"|"" , walk: bool }
function animFrame(m, name, t, rate) {
  const A = m.anims[name]; if (!A) return null;
  const fps = rate || A.fps || 8;
  return name + "_" + (Math.floor(Math.max(0, t) * fps) % A.frames);
}
// Frame of a life anim at t seconds (its own frame order); once: stay on the last one
function lifeFrame(name, t, once) {
  const A = LIFE.meta.anims[name], i = Math.floor(Math.max(0, t) * A.fps), n = A.seq.length;
  return name + "_" + A.seq[once ? Math.min(i, n - 1) : i % n];
}
// Small touches at the desk: a cheer, a wave when hovered, and every minute or so a sip of coffee or a
// stretch, each person at their own time. Returns a frame name, or null for the usual work.
const WAVE_T = 1.7, hovers = new Map();
function deskTouch(agent, look, side, t, o, res) {
  const L = lifeMeta(), id = agent && agent.id; if (!L || !id || !sheet(lifeSheet(look, res))) return null;
  if (o.cheer >= 0) return lifeFrame("sit_cheer_" + side, t);
  if (o.hover) {
    if (!hovers.has(id)) hovers.set(id, t);
    if (t - hovers.get(id) < WAVE_T) return lifeFrame("sit_wave_" + side, t - hovers.get(id));
  } else hovers.delete(id);
  if (agent.state === "quiet") return null;
  const every = 45 + look.h % 40, c = t / every + look.phase, n = Math.floor(c), u = (c - n) * every, act = (look.h + n * 7) % 5;
  const name = act < 3 ? "sit_sip_" + side : act === 3 ? "sit_stretch_" + side : "";
  return name && u < L.anims[name].seq.length / L.anims[name].fps ? lifeFrame(name, u) : null;
}
function pickFrame(m, agent, look, desk, t, o, pose, facing, res) {
  const still = !!o.still, back = desk.facing === "up";               // desk faces up: worker's back to us
  const dir = facing === "left" || facing === "right" ? "side" : facing === "up" ? "up" : "down", flip = facing === "left";
  const f = o.fire;
  if (!still && o.fxFrames !== false && pose !== "sit") {
    if (f && (f.stage === "jump" || f.stage === "flail")) return { name: animFrame(m, "fire_flail", f.t != null ? f.t : t), flip: f.stage === "flail" && facing === "left", walk: false };
    if (f && f.stage === "run") {
      const wt = o.walkT || 0;
      if (dir === "up") return { name: animFrame(m, "walk_up", wt, 12), flip: false, walk: true };
      return { name: animFrame(m, dir === "side" ? "fire_run_side" : "fire_run_down", wt), flip, walk: true };
    }
    if (o.box && (pose === "walk" || o.walking)) return { name: animFrame(m, "carry_box_" + dir, o.walkT || 0), flip, walk: true };
    if (o.carry && pose === "walk") return { name: animFrame(m, "carry_folder_" + dir, o.walkT || 0), flip, walk: true };
  }
  if (pose === "walk") return { name: still ? "walk_" + dir + "_0" : animFrame(m, "walk_" + dir, o.walkT || 0), flip, walk: true };
  const touch = !still && (pose === "sit" || (pose === "stand" && o.cheer >= 0)) ? deskTouch(agent, look, back ? "back" : "front", t, o, res) : null;
  if (touch && frameCanvas(m, look, res, touch, false)) return { name: touch, flip: false, walk: false, chair: back ? "back" : "front", act: true };
  if (pose === "stand") {
    const atSeat = o.empty === false || (o.dip || 0) > 0;
    if (atSeat || dir !== "side") {
      const sb = atSeat ? back : dir === "up";
      return { name: (sb ? "stand_up_back_" : "stand_up_") + ((o.dip || 0) >= 0.5 ? 0 : 1), flip: false, walk: false, chair: atSeat ? (sb ? "backEmpty" : "front") : "" };
    }
    return { name: "walk_side_0", flip, walk: false };
  }
  // seated
  const side = back ? "back" : "front", state = agent ? agent.state : "working", kind = kindOf(agent), ph = look.phase;
  let name;
  if (state === "quiet" || still) name = "sit_idle_" + side + "_0";
  else if (state === "working" && TYPING[kind]) {
    const burst = 1.2 + (look.h % 100) / 100 * 1.8, pause = 0.3 + ((look.h >>> 7) % 100) / 100 * 0.6, cyc = burst + pause;
    name = (t + ph * cyc) % cyc < burst ? animFrame(m, "sit_type_" + side, t) : "sit_idle_" + side + "_0";
  } else if (state === "working" && READING[kind]) name = animFrame(m, "sit_read_" + side, t + ph * 4);
  else name = animFrame(m, "sit_idle_" + side, t + ph * 2.5);
  return { name, flip: false, walk: false, chair: side };
}

// Where the worker's frame goes (CSS px): cell origin, scale, head point. Shared by drawWorker,
// workerBox and workerHead so overlays (fx flames, bubbles) line up with the art.
function place(ctx, x, y, desk, agent, t, o) {
  const m = charMeta(); if (!m || !m.sections || !m.anims) return null;
  if (typeof desk === "number") desk = { x: x - desk, y: y - desk, w: desk * 2.2, h: desk * 2.2, seatX: x, seatY: y, facing: o.facing === "up" ? "up" : "down" };
  const orig = desk;
  desk = cubeOf(desk, agent);
  const lead = isLead(desk, agent);
  const look = charLook(agent, desk.id, lead);
  if (!m.sections[look.outfit + "/" + look.hair]) return null;
  const pose = o.pose || (o.walking ? "walk" : "sit");
  let facing = o.facing || (desk.facing === "up" ? "up" : "down");
  if (pose === "sit") facing = desk.facing === "up" ? "up" : "down";
  const G = grid(ctx, charZoom(orig.zoom ? orig : desk), o);
  const pick = pickFrame(m, agent, look, desk, t, o, pose, facing, G.res);
  if (!pick || !pick.name) return null;
  // the furniture's seat, when it differs from the layout's, pulls the worker with it near the desk
  const sp = seatOf(orig, desk), near = clamp(1 - Math.hypot(x - desk.seatX, y - desk.seatY) / Math.max(8, (desk.h || 40) * 0.6), 0, 1);
  const ax = x + (sp.x - desk.seatX) * (pose === "sit" ? 1 : near), ay = y + (sp.y - desk.seatY) * (pose === "sit" ? 1 : near);
  return { ...seatIn(m, G, ax, ay, pick), m, look, pick, pose, facing, desk };
}
// The pixel grid at a zoom: res (sheet), s (device px per sheet px), d (device px per CSS px)
function grid(ctx, z, o) {
  const d = dprOf(ctx, o), Dz = Math.max(1, Math.round(z * d)), even = Dz % 2 === 0;
  return { z, d, Dz, res: even ? "2x" : "1x", s: even ? Dz / 2 : Dz };
}
// A frame with its anchor at (ax, ay): cell origin and flip axis (device px), head and feet (CSS px)
function seatIn(m, G, ax, ay, pick) {
  const { res, s, d } = G, an = m.anchor[res], hp = (m.head[res][pick.name]) || (LIFE.meta && LIFE.meta.head[res][pick.name]) || [an[0], an[1] * 0.25];
  const cx = Math.round(ax * d - an[0] * s), cy = Math.round(ay * d - an[1] * s), axis = cx + an[0] * s;
  const hx = pick.flip ? 2 * axis - (cx + hp[0] * s) : cx + hp[0] * s;
  return { ...G, cx, cy, axis, head: { x: hx / d, y: (cy + hp[1] * s) / d }, feet: { x: ax, y: ay } };
}
// The drawn worker's box and head (CSS px) or null while the Blender art is not loaded:
// { x, y, w, h (cell), z (CSS px per art px), head: { x, y } (head centre), top (head top, approx), frame }
export function workerBox(ctx, x, y, desk, agent, t = 0, o = {}) {
  const P0 = place(ctx, x, y, desk, agent, t, o);
  return P0 && boxOf(P0);
}
function boxOf(P0) {
  const cell = (P0.m.cell && P0.m.cell[P0.res]) || [48, 60];
  const top = P0.head.y - 10 * P0.z;
  return { x: P0.cx / P0.d, y: P0.cy / P0.d, w: cell[0] * P0.s / P0.d, h: cell[1] * P0.s / P0.d, z: P0.z, head: P0.head, top, frame: P0.pick.name };
}
export const workerHead = (ctx, x, y, desk, agent, t = 0, o = {}) => { const b = workerBox(ctx, x, y, desk, agent, t, o); return b ? { x: b.head.x, y: b.head.y, top: b.top, z: b.z } : null; };

function blitFrame(ctx, cv, P0) {
  if (!cv) return;
  const { s, d, cx, cy } = P0;
  const X = cx + cv.ox * s, Y = cy + cv.oy * s, w = cv.width * s, h = cv.height * s;
  ctx.drawImage(cv, X / d, Y / d, w / d, h / d);
}
function blitFlipped(ctx, cv, P0) {
  if (!cv) return;
  const { s, d, cx, cy, axis } = P0;
  const X = 2 * axis - (cx + cv.ox * s + cv.width * s), Y = cy + cv.oy * s;
  ctx.save(); ctx.translate((X + cv.width * s) / d, Y / d); ctx.scale(-1, 1);
  ctx.drawImage(cv, 0, 0, cv.width * s / d, cv.height * s / d);
  ctx.restore();
}

// drawWorker(ctx, x, y, desk, agent, t, o): (x, y) is the worker's spot (feet; seated: the seat).
// o: pose ("sit" | "walk" | "stand"), facing, walkT, dip, alpha, still, empty (false: in the seat
// but standing), fire (spot().fire), box (hired newcomer), carry (folder to the lead), noChair,
// fxFrames (false: no fire/carry frames), hover (waves for a moment), cheer (spot().cheer: 0..1 while it lasts). Blender characters once loaded, else the pixel art.
export function drawWorker(ctx, x, y, desk, agent, t, o = {}) {
  let P0 = null;
  try { P0 = place(ctx, x, y, desk, agent, t, o); } catch { P0 = null; }
  if (!P0) return drawWorkerPixel(ctx, x, y, desk, agent, t, o);
  const { m, look, res, pick, pose, z } = P0;
  if (pose !== "sit" && !(o.alpha < 0.3)) onFeet(P0);
  const body = frameCanvas(m, look, res, pick.name, false);
  if (!body) return drawWorkerPixel(ctx, x, y, desk, agent, t, o);
  const chairs = m.chairs && !o.noChair ? m.chairs : null;
  const chair = (n) => (chairs ? frameCanvas(m, look, res, n, true) : null);
  const alpha = clamp(o.alpha == null ? 1 : o.alpha, 0, 1);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // chair layers are furniture: full opacity, not faded with the worker
  if (pick.chair === "front") blitFrame(ctx, chair("chair_front"), P0);
  if (pick.chair === "backEmpty") blitFrame(ctx, chair("chair_back_empty"), P0);
  ctx.globalAlpha = alpha;
  if (pick.walk || (pose === "stand" && !pick.chair)) shadow(ctx, P0);
  (pick.flip ? blitFlipped : blitFrame)(ctx, body, P0);
  ctx.globalAlpha = 1;
  if (pick.chair === "back") blitFrame(ctx, chair("chair_back"), P0);
  ctx.globalAlpha = alpha;

  // thinking dots and z z, from the head point. The old pixel bubbles are drawn at 2 CSS px per
  // art px per zoom step (the character is ~2x the pixel art's resolution), so they stay readable.
  const d = P0.d, ou = 2 * z, OD = Math.max(1, Math.round(ou * d)), hx = P0.head.x, hy = P0.head.y, sn = (v) => snap(v, d);
  if (pose === "sit" && !pick.act && agent && agent.state === "working" && (agent.kind === "think" || !KIND[agent.kind])) {
    const bx = sn(hx + 4 * z), by = sn(hy - 9 * z - 7 * ou), lit = o.still ? -1 : Math.floor(((t + look.phase * 1.2) % 1.2) / 0.4);
    blit(ctx, P.sprite("thought", OD), bx, by, d);
    for (let i = 0; i < 3; i++) { ctx.fillStyle = o.still || i === lit ? "#33404f" : "#a4b2c1"; ctx.fillRect(bx + (3 + i * 3) * ou, by + (i === lit ? 1.5 : 2) * ou, 2 * ou, 2 * ou); }
  }
  if (pose === "sit" && !pick.act && agent && agent.state === "quiet") zeds(ctx, P0, t, o.still, alpha);
  ctx.restore();
}
const onFeet = (P0) => { const z = P0.z, top = P0.head.y - 14 * z; M.movers.push({ x: P0.head.x - 13 * z, y: top, w: 26 * z, h: Math.max(0, P0.feet.y - top) }); };
function shadow(ctx, P0) {
  const d = P0.d, sh = P.sprite("shadowW", Math.max(1, Math.round(2 * P0.z * d)));
  if (sh) ctx.drawImage(sh, Math.round(P0.feet.x * d - sh.width / 2) / d, Math.round(P0.feet.y * d - sh.height / 2) / d, sh.width / d, sh.height / d);
}
function zeds(ctx, { d, z, head, look }, t, still, alpha) {
  const ou = 2 * z, zc = P.sprite("zed", Math.max(1, Math.round(ou * d)));
  for (let i = 0; i < 2; i++) {
    const k = still ? 0.3 + i * 0.4 : (t * 0.45 + i * 0.5 + look.phase) % 1;
    ctx.globalAlpha = alpha * (still ? 0.9 : Math.sin(k * Math.PI));
    blit(ctx, zc, snap(head.x + 7 * z + Math.round(k * 3) * ou, d), snap(head.y - 9 * z - (4 + Math.round(k * 6)) * ou, d), d);
  }
}

// ------------------------------------------------------------------------------------------------
// Away from the desk: breaks in the lounge and the playground

const POSE_ANIM = { sofa: "sit_sofa", tv: "sit_sofa", coffee: "sip", read: "sit_read_sofa", beanbag: "beanbag_laptop" };   // others: the anim's own name
const SITS = new Set(["sit_sofa", "sit_sofa_back", "sit_read_sofa", "beanbag_laptop", "sleep"]);
const CUP_AT = [[-6.6, -12.3], [-5, -16.5], null, [-6.6, -11.8]];    // the rim of the cup in sip_0..3, 1x px from the feet
// The frame to use before the life sheet is in: the nearest old one
const fallback = (pose, anim, facing, t) => (pose === "beanbag" ? "sit_type_front_" + (Math.floor(t * 8) & 3) : anim.startsWith("sit_sofa_back") ? "sit_idle_back_0" : SITS.has(anim) ? "sit_idle_front_0"
  : "walk_" + (pose === "arcade" || facing === "up" ? "up" : facing === "left" || facing === "right" ? "side" : "down") + "_" + (pose === "walk" ? Math.floor(t * 8) & 3 : 1));

// drawPose(ctx, x, y, agent, pose, t, o): the feet at (x, y); seated: the floor point under the hips.
// pose: sofa | tv | coffee | read | beanbag | pingpong | arcade | cheer | wave | stretch | sleep | walk | stand, or an
// anim name of characters_life.json. o: zoom (CSS px per art px), facing, flip, alpha, still (a calm single frame), phase.
// Returns { x, y, w, h, z, head: { x, y }, top, cup: { x, y } | null }, or false when there is no art at all yet.
export function drawPose(ctx, x, y, agent, pose, t = 0, o = {}) {
  const m = charMeta(); if (!m) return false;
  const L = lifeMeta(), look = charLook(agent), still = !!o.still, facing = o.facing || "down", G = grid(ctx, Math.max(1, Math.round(o.zoom || 1)), o);
  if (!m.sections[look.outfit + "/" + look.hair]) return false;
  let anim = POSE_ANIM[pose] || pose, tt = t + (o.phase != null ? o.phase : look.phase) * 20;
  if (pose === "tv" && facing === "up") anim = "sit_sofa_back";
  if (pose === "sofa" && !still && tt % 70 > 46) anim = "sleep";     // nods off for a while
  if (pose === "pingpong") tt = t + (facing === "left" ? PONG_T / 2 : 0);   // the two players take turns
  const side = facing === "left" || facing === "right", flip = side ? facing === "left" : !!o.flip;
  let name = L && L.anims[anim] ? (still ? anim + "_" + (anim === "cheer" ? 3 : 0) : lifeFrame(anim, tt)) : "", body = name && frameCanvas(m, look, G.res, name, false);
  if (!body) { name = fallback(pose, anim, facing, still ? 0 : t); body = frameCanvas(m, look, G.res, name, false); }
  if (!body) return false;
  const P0 = { ...seatIn(m, G, x, y, { name, flip }), m, look, pick: { name, flip } }, alpha = clamp(o.alpha == null ? 1 : o.alpha, 0, 1);
  if (alpha >= 0.3) onFeet(P0);
  ctx.save();
  ctx.imageSmoothingEnabled = false; ctx.globalAlpha = alpha;
  if (!SITS.has(anim)) shadow(ctx, P0);
  (flip ? blitFlipped : blitFrame)(ctx, body, P0);
  if (anim === "sleep") zeds(ctx, P0, t, still, alpha);
  ctx.restore();
  const c = name.startsWith("sip_") ? CUP_AT[+name.slice(4)] : null;
  return { ...boxOf(P0), cup: c && { x: x + (flip ? -c[0] : c[0]) * G.z, y: y + c[1] * G.z } };
}

// The ping-pong ball in step with the swings: k 0 (left player's bat) .. 1 (right player's), h 0 (table) .. 1.
// It bounces once on the far half.
const PONG_T = 8 / 6, PONG_HIT = 2.4 / 6, BOUNCE = 0.64, BAT_H = 0.55;
export function pingBall(t) {
  const u = ((((t - PONG_HIT) / PONG_T) % 1) + 1) % 1, p = (u * 2) % 1, q = p / BOUNCE;
  const h = p < BOUNCE ? BAT_H * (1 - q) + 1.8 * q * (1 - q) : BAT_H * Math.sin(((p - BOUNCE) / (1 - BOUNCE)) * Math.PI / 2);
  return { k: u < 0.5 ? p : 1 - p, h };
}
// true: drawWorker draws the carry_folder frames when given o.carry (linkfx can skip its folder)
export const WORKER_CARRY_FRAMES = true;
