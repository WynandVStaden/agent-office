// Blender sprite sheets (public/art/, built by art/build_*.py): loading and drawing helpers.
// No imports, so any module may import it. Everything the first frame needs starts loading at import,
// in parallel (the JSON files, furniture, lounge, cat, chairs and every outfit at this screen's
// resolution) and `ready` waits for all of it, so desks and people appear together. The extra
// character poses and the other resolution follow right after. Every draw helper returns true if it
// drew and false if its art is not loaded (yet): callers then draw the old pixel art, and
// onArtLoad() tells them when to redraw.
//
// Sprite packs (furniture, lounge, cat) share one JSON format and one set of helpers. A name is looked
// up in every pack, furniture first; "lounge:sofa" asks for one pack.
//
// Coordinates: x, y are CSS px. zoom = CSS px per 1x art px (a whole number, like S.artScale()).
// D = round(zoom * dpr) device px per art px: even D uses the 2x sheet at D/2, odd D the 1x sheet at
// D, so every art pixel is a whole block of device pixels. Positions snap to device pixels.
// Side frames (walk_side, carry_*_side, fire_run_side) face right; flip: true faces left.

export const ART_BASE = "/art/";
export const state = { furniture: false, characters: false, lounge: false, cat: false, failed: null };

const PACKS = { furniture: null, lounge: null, cat: null };   // name -> { json, 1: sheet, 2: sheet }
let CJ = null;                       // characters.json
const OUTFITS = ["research", "frontend", "backend", "data", "qa", "security", "review", "docs", "ops", "general", "lead"];
const CHAIRS = { 1: null, 2: null }; // chair sheets
const SHEETS = new Map();            // path -> ImageBitmap or canvas (loaded) | Promise (loading) | false (failed)
const listeners = new Set();
let dprSet = 0;
const defDpr = () => dprSet || (typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1);

const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

function emit(what) { for (const fn of [...listeners]) { try { fn(what); } catch (e) { console.error("art listener", e); } } }
export function onArtLoad(fn) { if (typeof fn === "function") listeners.add(fn); return () => listeners.delete(fn); }
export function setArtDpr(d) { dprSet = d > 0 ? +d : 0; }

// The furniture and chairs were rendered for a dark room and read too dim on a streamed headset
// screen: raise their mid and dark tones once, at load (no cost per frame). Hue is kept (all three
// channels scale together) and the near-black ink outlines stay, so shapes keep their contrast.
const LIFT = /^(furniture_|lounge_|characters\/chairs_)/, LIFT_GAMMA = 0.74;
const LIFT_K = Array.from({ length: 256 }, (_, m) => {
  if (m < 26) return 1;
  const k = Math.pow(m / 255, LIFT_GAMMA - 1);
  return 1 + (k - 1) * Math.min(1, (m - 26) / 16);
});
function lifted(img) {
  try {
    const mk = () => { const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; return c; };
    const g = mk().getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, img.width, img.height), a = data.data;
    for (let i = 0; i < a.length; i += 4) {
      if (!a[i + 3]) continue;
      const k = LIFT_K[Math.max(a[i], a[i + 1], a[i + 2])];
      a[i] = Math.min(255, a[i] * k); a[i + 1] = Math.min(255, a[i + 1] * k); a[i + 2] = Math.min(255, a[i + 2] * k);
    }
    const out = mk(); out.getContext("2d").putImageData(data, 0, 0);   // a canvas never read back stays on the GPU
    return out;
  } catch (e) { console.warn("art: brighten failed", e); return img; }
}

function loadImage(path) {
  const cur = SHEETS.get(path);
  if (cur !== undefined) return cur instanceof Promise ? cur : Promise.resolve(cur || null);
  if (typeof createImageBitmap !== "function") { SHEETS.set(path, false); return Promise.resolve(null); }
  // decoded off the main thread, not in the first frame that draws it (img.decode() would stall in a hidden tab)
  const p = fetch(ART_BASE + path, { cache: "no-store" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then((b) => createImageBitmap(b)).then(
    (img) => { const v = LIFT.test(path) ? lifted(img) : img; SHEETS.set(path, v); emit(path); return v; },
    () => { SHEETS.set(path, false); console.warn("art: could not load", path); return null; });
  SHEETS.set(path, p);
  return p;
}
const loaded = (path) => { const v = SHEETS.get(path); return v && !(v instanceof Promise) ? v : null; };
async function getJson(name) {
  const r = await fetch(ART_BASE + name, { cache: "no-store" });
  if (!r.ok) throw new Error(name + " " + r.status);
  return r.json();
}

async function loadPack(name) {
  const [json, a, b] = await Promise.all([getJson(name + ".json"), loadImage(name + "_1x.png"), loadImage(name + "_2x.png")]);
  if (!a || !b) throw new Error(name + " sheets");
  PACKS[name] = { json, 1: a, 2: b };
  state[name] = true; emit(name);
}
// The sheets a whole number of device px per CSS px needs: an even one only ever uses the 2x sheets
const firstRes = () => (defDpr() % 2 === 0 ? ["2x"] : ["1x", "2x"]);
const outfitSheets = (res, life = "") => Promise.all(OUTFITS.flatMap((o) => res.map((r) => loadImage(`characters/${life}${o}_${r}.png`))));
async function loadCharacters() {
  const [j, a, b] = await Promise.all([getJson("characters.json"), loadImage("characters/chairs_1x.png"), loadImage("characters/chairs_2x.png"), outfitSheets(firstRes())]);
  CHAIRS[1] = a; CHAIRS[2] = b; CJ = j;
  state.characters = !!(a && b);
  if (!state.characters) throw new Error("chair sheets");
}
const fail = (e) => { state.failed = (state.failed ? state.failed + "; " : "") + String(e && e.message || e); console.warn("art:", state.failed); };

export const ready = (typeof fetch === "function"
  ? Promise.all([loadPack("furniture").catch(fail), loadCharacters().catch(fail), loadPack("lounge").catch(fail), loadPack("cat").catch(fail)])
  : Promise.resolve()).then(() => { const ok = state.furniture && state.characters; emit("ready"); return ok; });
// Then the extra poses (workers.js has their JSON), and the resolution not in use now (a zoom change needs it)
export const extrasReady = ready.then(async (ok) => { if (ok) { await outfitSheets(firstRes(), "life_"); await outfitSheets(["1x", "2x"]); } return ok; });

export const artReady = () => state.furniture && state.characters;

// ------------------------------------------------------------------------------------------------
// Scale

function dprOf(ctx, o) {
  if (o && o.dpr > 0) return +o.dpr;
  if (dprSet) return dprSet;
  try { const m = ctx.getTransform(); return Math.hypot(m.a, m.b) || 1; } catch { return 1; }
}
// res: sheet (1 | 2); z: device px per sheet px; d: dpr
function pick(ctx, zoom, o) {
  const d = dprOf(ctx, o), D = Math.max(1, Math.round((zoom > 0 ? zoom : 1) * d));
  return D % 2 === 0 ? { res: 2, z: D / 2, d, D } : { res: 1, z: D, d, D };
}
const snapD = (v, d) => Math.round(v * d);
// CSS px per 1x art px actually drawn (= zoom unless dpr is fractional)
export function cssScale(zoom, dpr) { const d = dpr > 0 ? dpr : defDpr(); return Math.max(1, Math.round((zoom > 0 ? zoom : 1) * d)) / d; }

// draw a sheet rect at device position (X, Y) (device px), scale z; handles flip around flipX (device)
function blitD(ctx, img, sx, sy, sw, sh, X, Y, z, d, flipX) {
  if (flipX !== undefined) {
    ctx.save(); ctx.translate(flipX * 2 / d, 0); ctx.scale(-1, 1);
    ctx.drawImage(img, sx, sy, sw, sh, X / d, Y / d, sw * z / d, sh * z / d);
    ctx.restore();
  } else ctx.drawImage(img, sx, sy, sw, sh, X / d, Y / d, sw * z / d, sh * z / d);
}
function withAlpha(ctx, alpha, fn) {
  const prevS = ctx.imageSmoothingEnabled, prevA = ctx.globalAlpha;
  ctx.imageSmoothingEnabled = false;
  if (alpha !== undefined && alpha !== null) ctx.globalAlpha = prevA * Math.max(0, Math.min(1, alpha));
  try { fn(); } finally { ctx.globalAlpha = prevA; ctx.imageSmoothingEnabled = prevS; }
}

// ------------------------------------------------------------------------------------------------
// Characters

const resKey = (res) => res + "x";
function swapKey(table, v) {
  if (!table) return null;
  const keys = Object.keys(table);
  if (typeof v === "number" && isFinite(v)) return keys[((Math.floor(v) % keys.length) + keys.length) % keys.length];
  if (typeof v === "string") { const k = v.toLowerCase(); return has(table, k) ? k : null; }
  return null;
}

// palette-swapped sheets: key outfit|res|skin|hair -> canvas (LRU)
const SWAPS = new Map(), MAX_SWAPS = 40;
function swapped(img, path, skin, hairColor) {
  if (!skin && !hairColor) return img;
  const key = path + "|" + (skin || "") + "|" + (hairColor || "");
  let c = SWAPS.get(key);
  if (c) { SWAPS.delete(key); SWAPS.set(key, c); return c; }
  const S = CJ.swap, map = new Map(), put = (a, b) => map.set((a[0] << 16) | (a[1] << 8) | a[2], b);
  if (skin && S.skin[skin]) { S.keys.skin.forEach((col, i) => put(col, S.skin[skin].tones[i])); if (S.keys.blush && S.skin[skin].blush) put(S.keys.blush, S.skin[skin].blush); }
  if (hairColor && S.hair[hairColor]) S.keys.hair.forEach((col, i) => put(col, S.hair[hairColor].tones[i]));
  try {
    c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height), a = data.data;
    for (let i = 0; i < a.length; i += 4) {
      if (!a[i + 3]) continue;
      const t = map.get((a[i] << 16) | (a[i + 1] << 8) | a[i + 2]);
      if (t) { a[i] = t[0]; a[i + 1] = t[1]; a[i + 2] = t[2]; }
    }
    g.putImageData(data, 0, 0);
  } catch (e) { console.warn("art: palette swap failed", e); c = img; }
  SWAPS.set(key, c);
  while (SWAPS.size > MAX_SWAPS) SWAPS.delete(SWAPS.keys().next().value);
  return c;
}

export function outfitReady(outfit, zoom) {
  if (!CJ || !has(CJ.outfits, outfit)) return false;
  const sh = CJ.outfits[outfit].sheets;
  if (zoom === undefined) return !!(loaded(sh["1x"]) || loaded(sh["2x"]));
  const r = pick(null, zoom, { dpr: defDpr() }).res;
  return !!loaded(sh[resKey(r)]);
}

// start loading an outfit's sheets (both by default); resolves true when they are in
export function loadOutfit(outfit, zoom) {
  return ready.then(() => {
    if (!CJ || !has(CJ.outfits, outfit)) return false;
    const sh = CJ.outfits[outfit].sheets;
    const want = zoom === undefined ? [sh["1x"], sh["2x"]] : [sh[resKey(pick(null, zoom, { dpr: defDpr() }).res)]];
    return Promise.all(want.map(loadImage)).then((a) => a.every(Boolean));
  });
}

// frame name from anim + t (seconds) using the JSON fps; phase in frames
export function frameFor(anim, t, phase = 0) {
  const A = CJ && CJ.anims[anim];
  if (!A) return anim + "_0";
  const i = Math.floor((t || 0) * A.fps + (phase || 0));
  return anim + "_" + (((i % A.frames) + A.frames) % A.frames);
}
function frameName(o) {
  if (typeof o.frame === "string" && !o.anim) return o.frame;
  if (o.anim) {
    if (typeof o.frame === "number" && CJ.anims[o.anim]) { const n = CJ.anims[o.anim].frames; return o.anim + "_" + (((Math.floor(o.frame) % n) + n) % n); }
    return frameFor(o.anim, o.t, o.phase);
  }
  return null;
}

// worker sprite with its feet (or seat) point at x, y
export function drawCharacter(ctx, o) {
  if (!ctx || !o || !CJ) return false;
  const outfit = has(CJ.outfits, o.outfit) ? o.outfit : null;
  const hair = CJ.hairs.includes(o.hair) ? o.hair : CJ.hairs[0];
  if (!outfit) return false;
  const sec = CJ.sections[outfit + "/" + hair];
  const name = frameName(o);
  if (!sec || !name) return false;
  const p = pick(ctx, o.zoom, o);
  let res = p.res, z = p.z;
  let path = sec.sheet[resKey(res)], img = loaded(path);
  if (!img) {
    loadImage(path);
    // the other sheet may already be here: 1x at D works for any D; 2x needs an even D
    const other = sec.sheet["1x"], alt = res === 2 && loaded(other);
    if (!alt) return false;
    res = 1; z = p.D; path = other; img = alt;
  }
  const f = sec.frames[resKey(res)][name];
  if (!f) return false;
  const skin = swapKey(CJ.swap && CJ.swap.skin, o.skin), hc = swapKey(CJ.swap && CJ.swap.hair, o.hairColor);
  const sheet = swapped(img, path, skin, hc);
  const a = CJ.anchor[resKey(res)], d = p.d;
  const FX = snapD(o.x, d), FY = snapD(o.y, d);
  const X = FX - Math.round(a[0] * z) + f.ox * z, Y = FY - Math.round(a[1] * z) + f.oy * z;
  withAlpha(ctx, o.alpha, () => blitD(ctx, sheet, f.x, f.y, f.w, f.h, X, Y, z, d, o.flip ? FX : undefined));
  return true;
}

// office chair from the character set, at the seat point; which: chair_front | chair_back | chair_back_empty
export function drawChair(ctx, which, x, y, zoom, opts) {
  if (!ctx || !CJ || !state.characters) return false;
  const p = pick(ctx, zoom, opts), img = CHAIRS[p.res], f = CJ.chairs.frames[resKey(p.res)][which];
  if (!img || !f) return false;
  const a = CJ.anchor[resKey(p.res)], d = p.d, z = p.z, FX = snapD(x, d), FY = snapD(y, d);
  const X = FX - Math.round(a[0] * z) + f.ox * z, Y = FY - Math.round(a[1] * z) + f.oy * z;
  withAlpha(ctx, opts && opts.alpha, () => blitD(ctx, img, f.x, f.y, f.w, f.h, X, Y, z, d, opts && opts.flip ? FX : undefined));
  return true;
}

export function characterMeta() {
  if (!CJ) return null;
  return {
    anims: CJ.anims, hairs: CJ.hairs.slice(), outfits: Object.keys(CJ.outfits),
    skins: Object.keys(CJ.swap.skin), hairColors: Object.keys(CJ.swap.hair),
    cell: CJ.cell, anchor: CJ.anchor, head: CJ.head, frameNames: CJ.frameNames,
  };
}
// head point of a frame, [dx, dy] CSS px from the feet point (1x art measured, so it matches either sheet)
export function headPoint(frame, zoom, flip, dpr) {
  if (!CJ) return null;
  const h = CJ.head["1x"] && CJ.head["1x"][frame], a = CJ.anchor["1x"];
  if (!h) return null;
  const z = cssScale(zoom, dpr), dx = (h[0] - a[0]) * z;
  return [flip ? -dx : dx, (h[1] - a[1]) * z];
}

// ------------------------------------------------------------------------------------------------
// Furniture

// { e: the sprite's JSON entry, p: its pack } or null
const found = new Map();
function sprite(name) {
  const hit = found.get(name); if (hit) return hit;
  const [pack, nm] = String(name).includes(":") ? name.split(":") : [null, name];
  for (const k of pack ? [pack] : Object.keys(PACKS)) {
    const p = PACKS[k]; if (!p) { if (k === "furniture") return null; continue; }          // not in yet: never remember a later pack's
    if (has(p.json.sprites, nm)) { const r = { e: p.json.sprites[nm], p }; found.set(name, r); return r; }
  }
  return null;
}

// sprite with its anchor at x, y
export function drawFurniture(ctx, name, x, y, zoom, opts) {
  const s = ctx && sprite(name);
  if (!s) return false;
  const e = s.e, p = pick(ctx, zoom, opts), k = p.res, d = p.d, z = p.z;
  const AX = snapD(x, d), AY = snapD(y, d);
  const X = AX - e.anchor[0] * k * z, Y = AY - e.anchor[1] * k * z;
  withAlpha(ctx, opts && opts.alpha, () => blitD(ctx, s.p[k], e.x * k, e.y * k, e.w * k, e.h * k, X, Y, z, d, opts && opts.flip ? AX : undefined));
  return true;
}

// repeat a tile sprite over a CSS rect; tile grid origin at (x, y) unless opts.ox/oy
const TILES = new Map();
export function drawTiled(ctx, name, x, y, w, h, zoom, opts) {
  const s = ctx && w > 0 && h > 0 && sprite(name);
  if (!s) return false;
  const e = s.e, p = pick(ctx, zoom, opts), k = p.res, d = p.d, z = p.z, key = name + "|" + k + "|" + z;
  let c = TILES.get(key);
  if (!c) {
    c = document.createElement("canvas"); c.width = e.w * k * z; c.height = e.h * k * z;
    const g = c.getContext("2d"); g.imageSmoothingEnabled = false;
    g.drawImage(s.p[k], e.x * k, e.y * k, e.w * k, e.h * k, 0, 0, c.width, c.height);
    TILES.set(key, c);
  }
  const pat = ctx.createPattern(c, "repeat");
  if (!pat) return false;
  const ox = snapD(opts && opts.ox !== undefined ? opts.ox : x, d), oy = snapD(opts && opts.oy !== undefined ? opts.oy : y, d);
  if (typeof DOMMatrix === "function" && pat.setTransform) pat.setTransform(new DOMMatrix([1 / d, 0, 0, 1 / d, ox / d, oy / d]));
  withAlpha(ctx, opts && opts.alpha, () => {
    const fs = ctx.fillStyle; ctx.fillStyle = pat;
    const X0 = snapD(x, d), Y0 = snapD(y, d);
    ctx.fillRect(X0 / d, Y0 / d, (snapD(x + w, d) - X0) / d, (snapD(y + h, d) - Y0) / d);
    ctx.fillStyle = fs;
  });
  return true;
}

export function furnitureMeta(name) {
  const s = sprite(name), e = s && s.e;
  if (!e) return null;
  return {
    name, w: e.w, h: e.h, anchor: e.anchor, group: e.group || null, layer: e.layer || 0,
    footprint: e.footprint || null, heightUnits: e.heightUnits || 0, tile: e.tile || null,
    translucent: !!e.translucent, points: e.points || {}, detected: e.detected || {},
  };
}
// a named point, [dx, dy] CSS px from the anchor (array points need i)
export function furniturePoint(name, key, zoom, i, dpr) {
  const s = sprite(name);
  let pt = s && s.e.points && s.e.points[key];
  if (!pt) return null;
  if (Array.isArray(pt[0])) pt = pt[i || 0];
  if (!pt) return null;
  const z = cssScale(zoom, dpr);
  return [pt[0] * z, pt[1] * z];
}
// a detected rect [dx, dy, w, h] (or spots [[cx, cy, w, h, pal], ...]) in CSS px from the anchor,
// measured at the sheet that drawFurniture uses at this zoom/dpr (so it lines up pixel-exactly)
export function furnitureRect(name, key, zoom, dpr) {
  const s = sprite(name), det = s && s.e.detected && s.e.detected[key];
  if (!det) return null;
  const d = dpr > 0 ? dpr : defDpr();
  const p = pick(null, zoom, { dpr: d });
  const raw = det[p.res + "x"] || det["1x"], k = det[p.res + "x"] ? p.z / d : p.D / d;
  if (!raw) return null;
  const sc = (r) => [r[0] * k, r[1] * k, r[2] * k, r[3] * k, ...r.slice(4)];
  return Array.isArray(raw[0]) ? raw.map(sc) : sc(raw);
}
const packJson = (name) => (PACKS[name] ? PACKS[name].json : null);
export const furnitureNames = (pack = "furniture") => Object.keys((packJson(pack) || { sprites: {} }).sprites);
export const furnitureAnims = (pack = "furniture") => (packJson(pack) || {}).anims || {};
export const compositions = () => (packJson("furniture") || {}).compositions || {};
export const furnitureColors = () => (packJson("furniture") || {}).colors || {};

// ------------------------------------------------------------------------------------------------
// For workers.js and layout/app: raw JSON, images by URL, zoom and seat of a desk

export const characters = () => CJ;
export const furnitureJson = () => packJson("furniture");
export const loungeJson = () => packJson("lounge");
// a loaded sheet by path ("characters/qa_2x.png", or "/art/characters/qa_2x.png"), or null while it loads
export function image(url) {
  if (typeof url !== "string" || !url) return null;
  const path = url.startsWith(ART_BASE) ? url.slice(ART_BASE.length) : url.replace(/^\/+/, "");
  const v = loaded(path);
  if (!v) loadImage(path);
  return v || null;
}
// whole-number zoom (CSS px per 1x art px) of an office or desk (layout.js art mode sets .zoom)
export function officeZoom(o) {
  if (typeof o === "number") return Math.max(1, Math.round(o / 40));
  if (!o) return 1;
  if (Number.isInteger(o.zoom) && o.zoom >= 1) return o.zoom;
  const s = typeof o.desk === "number" ? o.desk : o.w || 40;
  return Math.max(1, Math.round(s / 40));
}
// where a worker's feet/seat point goes at a desk, CSS px: the Blender desk's points.seat from the
// desk anchor (layout.js art mode), else desk.seatX/seatY
export function seatAt(desk) {
  if (!desk) return null;
  const lead = desk.lead === true || /^lead:/.test(String(desk.id || ""));
  const name = (lead ? "lead_desk_" : "desk_") + (desk.facing === "up" ? "up" : "down");
  if (desk.anchor && PACKS.furniture) {
    const p = furniturePoint(name, "seat", officeZoom(desk));
    if (p) return { x: desk.anchor.x + p[0], y: desk.anchor.y + p[1] };
  }
  return { x: desk.seatX, y: desk.seatY };
}
