// Pixel art for the night office: sprite grids (string rows mapped to palette letters), palettes,
// bake() to crisp offscreen canvases, the worker frame cache and the glow-sprite cache.
// Everything is original art drawn in code. Grids are authored at 1x without an outline; the ink
// outline is added around the outer edge when a grid is baked (outlined()).
// Browser only (uses document.createElement("canvas")); sprites.js draws with these.

// ------------------------------------------------------------------------------------------------
// Palette (spec a). Base art is pre-darkened "night"; light comes from glows.

export const C = {
  void: "#080c13", ink: "#0a0e15",
  tileA: "#141b25", tileB: "#171f2a", grout: "#10161e",
  partTop: "#2b3646", partFace: "#1f2733", partHi: "#3c4a5c",
  deskTop: "#4b3c31", deskFront: "#33291f", deskHi: "#62503f",
  bezel: "#1b2028", screenOff: "#232f3b",
  seat: "#2d3644", chairBack: "#3e4b5e",
  cab: "#4a5565", cabShade: "#353f4c", cabHandle: "#97a4b4",
  paper: "#ece6d6", paperShade: "#b8b0a0",
  leafDark: "#2f6a4c", leafLight: "#5a9e74", pot: "#7f523e",
  mug: "#d6d0c2", coffee: "#4e3324", steam: "#c9d3de",
  lamp: "#ffd59a",
  text: "#eef2f6", muted: "#a3afbc", plate: "#0c121a",
  wallFace: "#18202b", wallCap: "#2b3646", wallHi: "#3c4a5c", base: "#10161e",
  night: "#0b1a3a",
};
export const SKIN = ["#f2cba7", "#dba47f", "#b77c57", "#8c5839", "#5f3b27"];
export const HAIR = ["#2a1d17", "#5a3922", "#a5672f", "#d9b66b", "#9ca5af", "#b9473a", "#3d4270"];

// ------------------------------------------------------------------------------------------------
// Colour helpers

const hex2 = (h) => { h = String(h || "#000").replace("#", ""); if (h.length === 3) h = h.replace(/./g, "$&$&"); const n = parseInt(h.slice(0, 6), 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const toHex = (r, g, b) => "#" + ((1 << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).slice(1);
// Small LRU cache: a hit moves the key to the newest end, an insert past max evicts the oldest
// key only (never a clear-all, so a busy frame never rebuilds everything at once)
export function lru(max) {
  const m = new Map();
  return {
    get(k) { const v = m.get(k); if (v !== undefined) { m.delete(k); m.set(k, v); } return v; },
    set(k, v) { m.delete(k); m.set(k, v); if (m.size > max) m.delete(m.keys().next().value); return v; },
    has: (k) => m.has(k), clear: () => m.clear(), get size() { return m.size; },
  };
}

const mixCache = lru(4000);
// Mix colour a toward b by k (0..1); results cached because screens crossfade every frame
export function mix(a, b, k) {
  k = k <= 0 ? 0 : k >= 1 ? 1 : Math.round(k * 64) / 64;
  const key = a + b + k;
  let v = mixCache.get(key);
  if (!v) {
    const p = hex2(a), q = hex2(b);
    v = toHex(p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k);
    mixCache.set(key, v);
  }
  return v;
}
export const shade = (c, k) => mix(c, C.ink, k);           // toward ink, for the shadow tone
export const light = (c, k) => mix(c, "#f4f1e8", k);       // toward warm white, for the highlight tone
export const rgba = (c, a) => { const [r, g, b] = hex2(c); return `rgba(${r},${g},${b},${a})`; };

// Stable 32-bit hash of a string (FNV-1a): looks, mugs and phases stay the same across reloads
export function hash(s) {
  let h = 2166136261; s = String(s);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ------------------------------------------------------------------------------------------------
// Grids

const toGrid = (rows) => rows.map((r) => [...r]);
const fromGrid = (g) => g.map((r) => r.join(""));

// Ink outline on every empty cell that touches a filled one (4-neighbour, so corners stay round).
// pad grows the grid by one cell on each side first, so an authored interior gets its full outline.
export function outlined(rows, pad = true) {
  let g = toGrid(rows);
  if (pad) { const w = g[0].length + 2; g = [Array(w).fill("."), ...g.map((r) => [".", ...r, "."]), Array(w).fill(".")]; }
  const h = g.length, w = g[0].length, out = g.map((r) => r.slice());
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (g[y][x] !== ".") continue;
    if ((y > 0 && g[y - 1][x] !== ".") || (y < h - 1 && g[y + 1][x] !== ".") || (x > 0 && g[y][x - 1] !== ".") || (x < w - 1 && g[y][x + 1] !== ".")) out[y][x] = "k";
  }
  return fromGrid(out);
}

// Bake a grid to a canvas, one art pixel = scale device pixels. flip mirrors it left to right.
export function bake(rows, pal, scale, flip = false) {
  const w = rows[0].length, h = rows.length, cv = document.createElement("canvas");
  cv.width = w * scale; cv.height = h * scale;
  const g = cv.getContext("2d");
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const col = pal[rows[y][x]];
    if (!col) continue;
    g.fillStyle = col; g.fillRect((flip ? w - 1 - x : x) * scale, y * scale, scale, scale);
  }
  return cv;
}

// ------------------------------------------------------------------------------------------------
// Furniture grids (interiors; outlined at bake time unless noted)

const FURN_PAL = {
  k: C.ink, b: C.bezel, B: "#262d38", q: "#323b48", O: C.screenOff, n: "#151a21", l: "#5d8f86",
  r: C.chairBack, R: shade(C.chairBack, 0.3), Q: light(C.chairBack, 0.15), t: C.seat, T: shade(C.seat, 0.3),
  L: C.leafDark, G: C.leafLight, o: C.pot, P: shade(C.pot, 0.3), u: light(C.pot, 0.2), y: "#2a1f18",
  w: C.mug, W: shade(C.mug, 0.25), x: C.coffee,
  c: C.cab, s: C.cabShade, h: C.cabHandle, U: light(C.cab, 0.12), p: C.paper, e: C.paperShade, d: "#1c222b",
  m: C.deskTop, M: C.deskFront, H: C.deskHi,
  a: "#6fa8d6", A: "#4a7fae", z: "#cfe9fb", v: "#cfd6de", V: "#9aa5b1", g: "#5b6573", i: "#2a313b",
  f: "#3c5a66", F: "#2c4450", j: "#4f707c",
};

// Monitor seen from the front (screen faces the camera): 12x11 with outline; screen 8x5 at (2,2)
const MONITOR_FRONT = [
  "qbbbbbbbbb",
  "bOOOOOOOOb",
  "bOOOOOOOOb",
  "bOOOOOOOOb",
  "bOOOOOOOOb",
  "bOOOOOOOOb",
  "bbbbbbbblb",
  "....nn....",
  "..nnnnnn..",
];
// Monitor seen from behind (screen faces the worker); the KIND glyph is lit on its back panel
const MONITOR_BACK = [
  "qbbbbbbbbb",
  "bBBBBBBBBb",
  "bBqBBBBBBb",
  "bBBBBBBBBb",
  "bBBBBBBBBb",
  "bBBBBBBBBb",
  "bbbbbbbbbb",
  "....nn....",
  "..nnnnnn..",
];
// Office chair, front of the backrest (worker faces down, sits in front of it)
const CHAIR_FRONT = [
  ".rrrrrrrrrr.",
  "rQrrrrrrrrrR",
  "rQrrrrrrrrrR",
  "rrrrrrrrrrrR",
  "rrrrrrrrrrRR",
  ".RRRRRRRRRR.",
  "...tttttt...",
  "..ttttttttT.",
  ".....nn.....",
  "..n..nn..n..",
];
// Office chair seen from behind (worker faces up, the backrest hides their lower back)
const CHAIR_BACK = [
  ".RRRRRRRRRR.",
  "RrrrrrrrrrrR",
  "RrQrrrrrrrRR",
  "RrrrrrrrrrRR",
  "RRRRRRRRRRRR",
  ".RRRRRRRRRR.",
  "...TttttT...",
  "..TtttttttT.",
  ".....nn.....",
  "..n..nn..n..",
];
// Potted plant 12x16 (outlined); frame 1 sways the top rows a pixel
const PLANT = [
  "....G.....",
  "..G.GL..G.",
  ".GL.GLL.GL",
  ".GLGLGLGL.",
  "GLGLLGLGL.",
  ".GLLGLGLL.",
  "..LGLLGL..",
  "...LGLL...",
  "....LL....",
  "..yyyyyy..",
  ".uoooooooP",
  ".uooooooPP",
  "..ooooooP.",
  "..oooooPP.",
];
const MUG = [
  "wxxw.",
  "wwwWw",
  "wwwW.",
];
// Steam wisps (no outline, drawn at 40%): 3 frames, each rising a pixel
const STEAM = [
  [".s.", "s..", ".s.", "..s", ".s.", "..."],
  ["s..", ".s.", "..s", ".s.", "...", "..."],
  [".s.", "..s", ".s.", "...", "...", "..."],
];
const CABINET = [
  "UUUUUUUUUU",
  "UUUUUUUUUU",
  "ssssssssss",
  "cccccccccs",
  "cccchhcccs",
  "cccccccccs",
  "ssssssssss",
  "cccccccccs",
  "cccchhcccs",
  "cccccccccs",
  "ssssssssss",
  "cccccccccs",
  "cccchhcccs",
  "cccccccccs",
  "ssssssssss",
  ".s......s.",
];
const CABINET_OPEN = [
  "UUUUUUUUUU",
  "UUUUUUUUUU",
  "ssssssssss",
  "sddppppdds",
  "sdppeppdds",
  "cccccccccs",
  "cccchhcccs",
  "cccccccccs",
  "ssssssssss",
  "cccccccccs",
  "ssssssssss",
  "cccccccccs",
  "cccchhcccs",
  "cccccccccs",
  "ssssssssss",
  ".s......s.",
];
// Small desk props, one or two per desk by hash: books, a succulent, a photo frame, a desk lamp
const PROPS = {
  books: ["iaaW", "ifaW", "igaW"],
  succulent: [".GL.", "GLGL", ".oo.", ".oP."],
  photo: ["vvvv", "vaGv", "vvvv"],
  lamp: ["hhh.", ".i..", ".i..", "iii."],
};
const PAPER = ["ppp", "eep", "pee", "ppp"];
// Envelope (a direct message) and folder (work handed over) in flight
const ENVELOPE = ["eppppppe", "peppppep", "ppeppepp", "pppaappp", "pppppppp"];
const FOLDER = ["tttt.....", "yyyyyyyyy", "ypppppppy", "yyyyyyyyy", "yyyyyyyyy", "YYYYYYYYY"];
// Department desk props (content grids; outlined at bake time). At most 5 wide so they fit beside
// the monitor on the smallest desks.
const DESK_PROPS = {
  rbooks: { rows: ["aaaav", "ffffv", ".gggg", "aaaav"], pal: { a: "#7a5a8c", f: "#3f6f8a", g: "#a8743c", v: "#d8d0bc" } },
  tablet: { rows: ["iiiii", "iBBBi", "iBBBi", "iiiir"], pal: { i: "#2a313b", B: "#3a4757", r: "#ff8fb1" } },
  monitor2B: { rows: ["bbbbb", "bBBBb", "bBlBb", "bbbbb", "..n.."], pal: { b: "#1b2028", B: "#262d38", l: "#5fb8ff", n: "#151a21" } },
  monitor2F: { rows: ["bbbbb", "bGsGb", "bsGGb", "bbbbb", "..n.."], pal: { b: "#1b2028", G: "#5e9f6a", s: "#23322a", n: "#151a21" } },
  chart: { rows: ["vvvvv", "vvvav", "vavav", "vaaav", "VVVVV"], pal: { v: "#c9cfd6", V: "#8d97a3", a: "#3aa198" } },
  clipboard: { rows: [".hh.", "oppo", "oeeo", "oppo", "oeeo", "oooo"], pal: { h: "#97a4b4", o: "#7f5a3c", p: "#e2dccb", e: "#9d9786" } },
  padlock: { rows: [".hh.", "h..h", "yyyy", "yYyy", "yyyy"], pal: { h: "#9aa5b1", y: "#d6a64a", Y: "#5a4320" } },
  printouts: { rows: ["eeee.", "pppr.", "pepRp", "prpep", "Rppp."], pal: { p: "#e2dccb", e: "#a9a291", r: "#d9534f", R: "#8e2f2c" } },
  notebook: { rows: ["fffa", "fFfa", "fffa", "fFfa", "fffa"], pal: { f: "#3a4a5e", F: "#4a5d74", a: "#f4a261" } },
  tea: { rows: ["wttw.", "wwwWy", "wwwW."], pal: { w: "#d6d0c2", W: "#aaa396", t: "#9a6a36", y: "#e7c27d" } },
  box: { rows: ["uutuu", "oo|oo", "oo|oo", "PPPPP"], pal: { u: "#a07c52", o: "#8a6a45", t: "#c9b48a", "|": "#c9b48a", P: "#5e4630" } },
};

const CHECK = [
  ".....dd",
  "....dd.",
  "dd.dd..",
  ".ddd...",
  "..d....",
];
// Water cooler, printer and sofa for the free floor space
const WATER = [
  "..zaa...",
  ".zaaaA..",
  ".aaaaA..",
  ".aaaaA..",
  "..AAA...",
  "vvvvvvV.",
  "vggvvvV.",
  "vvvvvvV.",
  "vvvvvvV.",
  "vvvvvvV.",
  "VVVVVVV.",
];
const PRINTER = [
  "...pppppp...",
  "...peeeep...",
  "vvvvvvvvvvvV",
  "vvvvvvvvvlvV",
  "vggggggggvvV",
  "VVVVVVVVVVVV",
  ".VippppppiV.",
];
const SOFA = [
  ".jjjjjjjjjjjjjjjjjj.",
  "jffffffffffffffffffF",
  "jffffffffffffffffffF",
  "jjjjjjjjjjjjjjjjjjjF",
  "jffffffffFfffffffffF",
  "jffffffffFfffffffffF",
  "FFFFFFFFFFFFFFFFFFFF",
  ".i................i.",
];

// 5x5 activity glyphs shown on the monitor ('#' = lit or dark pixel)
export const GLYPH = {
  think: [".....", ".....", "#.#.#", ".....", "....."],
  read: ["#####", ".....", "####.", ".....", "###.."],
  edit: ["...##", "..###", ".###.", "##...", "#...."],
  run: [".#...", ".##..", ".###.", ".##..", ".#..."],
  test: ["....#", "...##", "#.##.", "###..", ".#..."],
  git: ["####.", "#.#.#", "#####", "#...#", "#####"],
  web: [".###.", "#.#.#", "#####", "#.#.#", ".###."],
  report: ["..#..", "..#..", "..#..", ".....", "..#.."],
};

// Little pixel "z" for a quiet worker, thought bubble for thinking
const ZED = ["zzzz", "..z.", ".z..", "zzzz"];
const THOUGHT = [
  ".wwwwwwwwwww.",
  "wwwwwwwwwwwww",
  "wwwwwwwwwwwww",
  ".wwwwwwwwwww.",
  "..w..........",
];

// Door 24x8 top-down: closed, ajar, open (hinge on the left jamb; the leaf swings into the room)
function doorGrid(frame) {
  const g = Array.from({ length: 8 }, () => Array(24).fill("."));
  if (frame === 0) { for (let x = 1; x < 23; x++) { g[5][x] = "H"; g[6][x] = x === 19 ? "h" : "m"; } }
  else if (frame === 1) {
    for (let i = 0; i <= 14; i++) { const x = 1 + i, y = 6 - Math.floor(i * 6 / 14); g[y][x] = "H"; if (y + 1 < 8) g[y + 1][x] = "M"; }
  } else { for (let y = 0; y < 7; y++) { g[y][1] = "H"; g[y][2] = "m"; } g[7][1] = "M"; g[7][2] = "M"; }
  return outlined(fromGrid(g), false);
}
const DOOR_PAL = { k: C.ink, H: C.deskHi, m: C.deskTop, M: C.deskFront, h: C.cabHandle };

// ------------------------------------------------------------------------------------------------
// Workers: 20x26 frames built from a head, a torso and legs, then an outfit decal per department,
// outlined, then palette-swapped per look (skin, hair colour, hair shape, glasses, outfit colours).
// Departments are told apart by SHAPE first (lab coat tails, hood and drawstrings, headphones,
// headset, cap, vest V, polo collar and badge, tie, cardigan bands, hi-vis stripes, blazer lapels),
// colour second.
//
// Letters: k ink, e eye / glasses frame, g lens, s S z skin (base, shade, light), b blush, o mouth,
//          h H j hair, c C d garment (base, shade, light), r R sleeve (upper arm), q Q forearm
//          (sleeve, or skin for short sleeves), i I under-layer (shirt under a coat / vest / tee),
//          w W white detail (collar, drawstring, badge card), a A department accent, n tie,
//          m M gear (headphones, headset, cap), x reflective stripe, p P trousers, f shoes.

const W = 20, H = 26;
export const WORKER_SIZE = { w: W, h: H };
export const SHAPES = ["short", "bob", "bun", "spiky", "long", "curly", "buzz"];
// Department -> outfit (lead is by role)
export const OUTFIT_OF = {
  research: "labcoat", frontend: "hoodie", backend: "darkhoodie", data: "vest", qa: "polo",
  security: "jacket", review: "shirttie", docs: "cardigan", ops: "hivis", general: "shirt", lead: "blazer",
};
// Outfit colours. garment: variants picked by id hash; under: what shows under it; sleeve: which
// layer the sleeves are; short: bare forearms; gear: headphones / headset / cap
const OUTFITS = {
  labcoat: { garment: ["#c3c9d1"], under: "#3d5672", sleeve: "garment", pants: "#2b3140", white: "#e3e7ec", tails: true },
  hoodie: { garment: ["#c45a78", "#cf7a3c", "#3c9b93", "#7c62c4", "#c49c38"], sleeve: "garment", pants: "#2d4766", white: "#e6e2da", gear: "phones", gearCol: "#262b35" },
  darkhoodie: { garment: ["#2c323e", "#33302f", "#283138"], sleeve: "garment", pants: "#252a32", white: "#8d97a5", gear: "headset", gearCol: "#1c2028" },
  vest: { garment: ["#4d5c40", "#3e5066", "#6a4048", "#5a4a3a"], under: "#b9c6d3", sleeve: "under", pants: "#4b483b", white: "#e3e7ec" },
  polo: { garment: ["#3f7d5c", "#4a6e90", "#7a6b3a", "#6a4f7a"], sleeve: "garment", short: true, pants: "#353b47", white: "#e6e8ea" },
  jacket: { garment: ["#262b34"], sleeve: "garment", pants: "#1f232a", white: "#8d97a5", gear: "cap", gearCol: "#1f2836" },
  shirttie: { garment: ["#b4c3d4", "#c9c0cf", "#c6d0c0"], sleeve: "garment", pants: "#2e3440", white: "#e7ebf0", glasses: true },
  cardigan: { garment: ["#8b7561", "#7d5f6f", "#5e6f7f", "#6f7a5a"], under: "#2f3542", sleeve: "garment", pants: "#3b3844", white: "#e3dccd" },
  hivis: { garment: ["#e08a2e", "#cbd43c"], under: "#4a5260", sleeve: "under", short: true, pants: "#3a3c35", white: "#d9dfe5" },
  shirt: { garment: ["#5a6b7d", "#6b5a7d", "#5d7a6c", "#7d6a5a", "#4f6170"], sleeve: "garment", pants: "#2a3242", white: "#d8dde3" },
  blazer: { garment: ["#2a3552"], under: "#e2e6ec", sleeve: "garment", pants: "#232c44", white: "#e2e6ec", tie: "#8e3b4a", accent: "#e0b35a" },
};

// Heads are 12-wide strings whose first column is local x = -1 (the left ear), placed with local
// (0, 0) at sprite (5, 1): the head is 10 wide and 10 tall, ears one column outside it.
const FACE = {
  front: ["", "", "", "", "", "..ssssssss..", "sssessssesSS", "sssessssesSS", ".sbssoossbS.", "..SssssssS.."],
  side: ["", "", "", "", "", ".....ssssss.", "....Sssses..", "....Ssssesss", ".....ssosss.", ".....SSSSS.."],
};
const HAIR_ROWS = {
  front: {
    short: ["...hhhhhh...", "..hjjhhhhh..", ".hjhhhhhhhH.", ".hhhhhhhhhH.", ".hhHHhhHHhH.", ".h........H."],
    bob: ["...hhhhhh...", "..hjjhhhhh..", ".hjhhhhhhhH.", "hhhhhhhhhhHH", "hhhHHHHHHhHH", "hh........HH", "hh........HH", "hh........HH", "hH........HH", ".H........H."],
    bun: ["....hjjh....", "..hhHHHHhh..", ".hjhhhhhhhH.", ".hhhhhhhhhH.", ".hHHHhhHHHH.", ".h........H."],
    spiky: ["..j.hj.hj.h.", "..hhhhhhhh..", ".hjhhhhhhhH.", ".hhhhhhhhhH.", ".hHhHhHhHhH.", ".h........H."],
    long: ["...hhhhhh...", "..hjjhhhhh..", ".hjhhhhhhhH.", "hhhhhhhhhhHH", "hhHHHhhHHHHH", "hh........HH", "hh........HH", "hh........HH", "hh........HH", "hH........HH"],
    curly: ["...hjhhjh...", ".hjhhjhhjhh.", "hjhhjhhjhhjH", "hhjhhhhhhjhH", "hhhHhhhhHhHH", "hh........hH", "h..........H", "h..........H"],
    buzz: ["............", "...HHHHHH...", "..HjHHHHHH..", ".HHHHHHHHHH.", ".HssssssssH."],
  },
  back: {
    short: ["...hhhhhh...", "..hjjhhhhh..", ".hjhhhhhhhH.", ".hhhhhhhhhH.", ".hhhhhhhhhH.", ".hhhhhhhhHH.", "shhhhhhhhHHS", "shhhhhhhHHHS", "..HhhhhhHH..", "...SSSSSS..."],
    bob: ["...hhhhhh...", "..hjjhhhhh..", ".hjhhhhhhhH.", "hhhhhhhhhhHH", "hhhhhhhhhhHH", "hhhhhhhhhhHH", "hhhhhhhhhHHH", "hhhhhhhhhHHH", "hhhhhhhhHHHH", ".HHHHHHHHHH."],
    bun: ["....hjjh....", "..hhHHHHhh..", ".hjhhhhhhhH.", ".hhhhhhhhhH.", ".hhhhhhhhhH.", ".hhhhhhhhHH.", "shhhhhhhhHHS", "shhhhhhhHHHS", "..HhhhhhHH..", "...SSSSSS..."],
    spiky: ["..j.hj.hj.h.", "..hhhhhhhh..", ".hjhhhhhhhH.", ".hhhhhhhhhH.", ".hhhhhhhhhH.", ".hhhhhhhhHH.", "shhhhhhhhHHS", "shhhhhhhHHHS", "..HhhhhhHH..", "...SSSSSS..."],
    long: ["...hhhhhh...", "..hjjhhhhh..", ".hjhhhhhhhH.", "hhhhhhhhhhHH", "hhhhhhhhhhHH", "hhhhhhhhhhHH", "hhhhhhhhhHHH", "hhhhhhhhhHHH", "hhhhhhhhhHHH", ".hhhhhhhhHH."],
    curly: ["...hjhhjh...", ".hjhhjhhjhh.", "hjhhjhhjhhjH", "hhjhhhjhhjhH", "hjhhjhhjhhHH", "hhhjhhhjhhHH", "hhhhhhhhhHHH", ".hhhhhhhhHH.", "..HHHHHHHH..", "...SSSSSS..."],
    buzz: ["............", "...HHHHHH...", "..HjHHHHHH..", ".HHHHHHHHHH.", ".HHHHHHHHHH.", ".HHHHHHHHHH.", "sHHHHHHHHHHS", "sHHHHHHHHHHS", "..SSSSSSSS..", "...SSSSSS..."],
  },
  side: {
    short: ["...hhhhh....", "..hjjhhhhh..", ".hjhhhhhhhh.", ".hhhhhhhhhhH", ".hhhhhhHHHH.", ".hhhh.......", ".hhh........", ".hhh........", "..hh........"],
    bob: ["...hhhhh....", "..hjjhhhhh..", ".hjhhhhhhhh.", "hhhhhhhhhhhH", "hhhhhhhHHHH.", "hhhhh.......", "hhhh........", "hhhh........", "hhhh........", ".HHH........"],
    bun: [".hjh........", "hhhHhhhhh...", ".hjhhhhhhhh.", ".hhhhhhhhhhH", ".hhhhhhHHHH.", ".hhhh.......", ".hhh........", ".hhh........", "..hh........"],
    spiky: ["..j.hj.h....", "..hhhhhhhh..", ".hjhhhhhhhh.", ".hhhhhhhhhhH", ".hhhhhhHhHh.", ".hhhh.......", ".hhh........", ".hhh........", "..hh........"],
    long: ["...hhhhh....", "..hjjhhhhh..", ".hjhhhhhhhh.", "hhhhhhhhhhhH", "hhhhhhhHHHH.", "hhhhh.......", "hhhh........", "hhhh........", "hhhh........", "hhhh........"],
    curly: ["..hjhhjh....", ".hjhhjhhjh..", "hjhhjhhjhhh.", "hhjhhhjhhhhH", "hhhjhhhHhHH.", "hhhhh.......", "hhhh........", "hhhh........", ".hhh........"],
    buzz: ["............", "...HHHHH....", "..HjHHHHHH..", ".HHHHHHHHHH.", ".HHHHHHsss..", ".HHH........", ".HH.........", ".HH........."],
  },
};
// Head gear, drawn over the hair (same 12-wide rows)
const GEAR = {
  cap: {
    front: ["...mmmmmm...", "..mmmaammm..", ".mmmmmmmmmm.", "MMMMMMMMMMMM", ".hSSSSSSSSh."],
    back: ["...mmmmmm...", "..mmmmmmmm..", ".mmmmmmmmmm.", ".mmmMMMMmmm."],
    side: ["..mmmmmm....", ".mmmmmmmmaa.", ".mmmmmmmmmm.", ".mmmmmmMMMMM", ".hhhhSSSSS.."],
  },
  phones: {
    front: ["...mmmmmm...", "..m......m..", ".m........m.", ".m........m.", "aa........aa", "aA........Aa", "aA........Aa", "aa........aa"],
    back: ["...mmmmmm...", "..m......m..", ".m........m.", ".m........m.", "aa........aa", "aA........Aa", "aA........Aa", "aa........aa"],
    side: ["...mmmmm....", "....m.......", "....m.......", "....m.......", "...aaa......", "...aAa......", "...aAa......", "...aaa......"],
  },
  headset: {
    front: ["...mmmmmm...", "..m.........", ".m..........", ".m..........", ".m..........", "mM..........", "mM..........", "mm..........", ".m..........", "..mmma......"],
    back: ["...mmmmmm...", ".........m..", "..........m.", "..........m.", "..........m.", "..........Mm", "..........Mm", "..........mm"],
    side: ["...mmmmm....", "....m.......", "....m.......", "....m.......", "....m.......", "...mMm......", "...mmm......", "....mmmmma..."],
  },
};

// Torso decals: 14-wide rows over sprite columns 3..16, rows 11..17 ('.' keeps the base; only
// painted where the base has a pixel). One per outfit and view.
const DECAL = {
  front: {
    labcoat: ["....w....w....", "....wiiiiw....", ".....wiiw..a..", "......ii..CC..", "......C.......", "......C.......", "......C......."],
    hoodie: ["...C......C...", ".....w..w.....", ".....w..w.....", "..............", "....C....C....", "....CCCCCC....", "..CCCCCCCCCC.."],
    darkhoodie: ["...C......C...", ".....w..w.....", ".....w..w.....", "..............", "....C....C....", "....CCCCCC....", "..CCCCCCCCCC.."],
    vest: ["....w....w....", ".....iiii.....", "......ii......", "......a.......", "..............", "......a.......", "..CCCCCCCCCC.."],
    polo: ["...dd....dd...", ".....a.Ca.....", ".....a..a.....", ".....a..a.....", ".....aaaa.....", ".....wwww.....", ".....wwww....."],
    jacket: ["...dd....dd...", "......x.......", "......x...a...", "......x.......", "...CC.x..CC...", "......x.......", "..CCCCCCCCCC.."],
    shirttie: ["....wwnnww....", "......nn......", "..CC..nn......", "......nn......", "......nn......", ".......n......", ".............."],
    cardigan: ["...CC....CC...", ".....iiii.....", ".....aiiC.....", ".....CiiC.....", ".....aiiC.....", "..CC.CiiC.CC..", ".....aiiC....."],
    hivis: ["...x.iiii.x...", "...x..ii..x...", "...x......x...", "..xxxxxxxxxx..", "..............", "..xxxxxxxxxx..", ".............."],
    shirt: ["....d....d....", ".............."],
    blazer: ["...dwwnnwwd...", "....dwnnwd....", ".....dnnd..aa.", "......dd......", "......C.......", "..............", "......C......."],
  },
  back: {
    labcoat: ["....dddddd....", "..............", "......C.......", "......C.......", "....CCCCCC....", "......C.......", "......C......."],
    hoodie: ["...dCCCCCCd...", "....CCCCCC....", ".....CCCC.....", "..............", "..............", "..............", "..CCCCCCCCCC.."],
    darkhoodie: ["...dCCCCCCd...", "....CCCCCC....", ".....CCCC.....", "..............", "..............", "..............", "..CCCCCCCCCC.."],
    vest: ["....wwwwww....", "..............", "..............", "..............", "...CCCCCCCC...", "..............", ".............."],
    polo: ["....dddddd....", "......a......."],
    jacket: ["...dddddddd...", "..............", "..CCCCCCCCCC..", "..............", "..............", "..............", "..CCCCCCCCCC.."],
    shirttie: ["....wwwwww....", "......C......."],
    cardigan: ["....CCCCCC....", "..............", "..............", "..............", "..............", "..............", "..CCCCCCCCCC.."],
    hivis: ["...x.iiii.x...", "...x......x...", "...x......x...", "..xxxxxxxxxx..", "..............", "..xxxxxxxxxx..", ".............."],
    shirt: ["....dddddd....", ".............."],
    blazer: ["....dddddd....", "..............", "..............", "..............", "..............", "......C.......", "......C......."],
  },
};
// Side view details: [x, y, letter] on the 6-wide body (columns 7..12), front is the right edge
const SIDE_DECAL = {
  labcoat: [[12, 12, "i"], [11, 13, "a"]],
  hoodie: [[7, 11, "C"], [7, 12, "C"], [8, 11, "C"], [12, 12, "w"], [12, 13, "w"], [8, 17, "C"], [9, 17, "C"], [10, 17, "C"], [11, 17, "C"], [12, 17, "C"]],
  darkhoodie: [[7, 11, "C"], [7, 12, "C"], [8, 11, "C"], [12, 12, "w"], [12, 13, "w"], [8, 17, "C"], [9, 17, "C"], [10, 17, "C"], [11, 17, "C"], [12, 17, "C"]],
  vest: [[12, 11, "w"], [12, 12, "i"]],
  polo: [[11, 11, "d"], [12, 11, "d"], [12, 13, "a"], [12, 14, "w"], [12, 15, "w"]],
  jacket: [[11, 11, "d"], [12, 11, "d"], [12, 12, "x"], [12, 13, "x"], [12, 14, "x"], [12, 15, "x"], [12, 16, "x"]],
  shirttie: [[12, 11, "w"], [12, 12, "n"], [12, 13, "n"], [12, 14, "n"]],
  cardigan: [[12, 12, "i"], [12, 13, "i"], [12, 14, "i"], [12, 15, "i"], [12, 16, "i"]],
  hivis: [[7, 14, "x"], [8, 14, "x"], [9, 14, "x"], [10, 14, "x"], [11, 14, "x"], [12, 14, "x"], [7, 16, "x"], [8, 16, "x"], [9, 16, "x"], [10, 16, "x"], [11, 16, "x"], [12, 16, "x"]],
  shirt: [[12, 11, "d"]],
  blazer: [[12, 11, "w"], [12, 12, "n"], [11, 12, "d"], [12, 13, "d"]],
};

const blank = () => Array.from({ length: H }, () => Array(W).fill("."));
const at = (g, x, y, ch) => { if (y >= 0 && y < H && x >= 0 && x < W) g[y][x] = ch; };
const fill = (g, x, y, w, h, ch) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) at(g, x + i, y + j, ch); };
const filled = (g, x, y) => y >= 0 && y < H && x >= 0 && x < W && g[y][x] !== ".";
// 12-wide head rows at local (0, 0) = sprite (x0, y0); the first column is local x = -1
function headRows(g, rows, x0, y0, onlyOver = false) {
  rows.forEach((row, j) => { for (let i = 0; i < row.length; i++) { const ch = row[i]; if (ch === "." || (onlyOver && !filled(g, x0 - 1 + i, y0 + j))) continue; at(g, x0 - 1 + i, y0 + j, ch); } });
}

// Legs: front / back / side, at the torso offset oy (1 while half risen)
function legs(g, view, mode, oy) {
  if (view === "side") {
    if (mode === "crouch") { fill(g, 9, 19 + oy, 4, 1, "p"); fill(g, 11, 20 + oy, 2, 3, "p"); at(g, 12, 20 + oy, "P"); fill(g, 11, 23 + oy, 4, 1, "f"); return; }
    if (mode === "stand") { fill(g, 9, 19, 3, 5, "p"); fill(g, 9, 19, 1, 5, "P"); fill(g, 9, 24, 4, 1, "f"); return; }
    const fr = mode === "walkA" ? "p" : "P", bk = mode === "walkA" ? "P" : "p";
    // back leg first, front leg over it
    fill(g, 8, 19, 2, 1, bk); fill(g, 7, 20, 2, 2, bk); fill(g, 6, 22, 2, 2, bk); fill(g, 5, 24, 3, 1, "f");
    fill(g, 10, 19, 2, 1, fr); fill(g, 11, 20, 2, 2, fr); fill(g, 12, 22, 2, 2, fr); fill(g, 12, 24, 3, 1, "f");
    return;
  }
  if (mode === "crouch") { fill(g, 5, 19 + oy, 4, 4, "p"); fill(g, 11, 19 + oy, 4, 4, "p"); at(g, 8, 19 + oy, "P"); fill(g, 14, 19 + oy, 1, 4, "P"); fill(g, 5, 23 + oy, 4, 1, "f"); fill(g, 11, 23 + oy, 4, 1, "f"); return; }
  const lShort = mode === (view === "front" ? "walkB" : "walkA"), rShort = mode === (view === "front" ? "walkA" : "walkB");
  fill(g, 6, 19, 4, lShort ? 4 : 5, "p"); fill(g, 9, 19, 1, lShort ? 4 : 5, "P"); fill(g, 6, lShort ? 23 : 24, 4, 1, "f");
  fill(g, 10, 19, 4, rShort ? 4 : 5, "p"); fill(g, 13, 19, 1, rShort ? 4 : 5, "P"); fill(g, 10, rShort ? 23 : 24, 4, 1, "f");
}

// Torso: front / back standing (rows 11..18), front seated (rows 11..14, behind the desk below),
// back seated (rows 11..18, the chair back covers the bottom), side
function torso(g, view, sit, arms, oy, outfit) {
  const y = 11 + oy;
  if (view === "side") {
    fill(g, 7, y, 6, 7, "c"); fill(g, 7, y + 1, 1, 6, "d"); fill(g, 12, y + 1, 1, 6, "C");
    fill(g, 10, y, 2, 1, outfit === "blazer" || outfit === "shirttie" ? "c" : "S");
    fill(g, 7, y + 7, 6, 1, "P");                                         // belt
    // the near arm
    if (arms === "walkA") { fill(g, 9, y + 1, 2, 2, "r"); fill(g, 10, y + 3, 2, 1, "q"); fill(g, 11, y + 4, 2, 1, "q"); fill(g, 12, y + 5, 2, 1, "s"); }
    else if (arms === "walkB") { fill(g, 9, y + 1, 2, 2, "r"); fill(g, 8, y + 3, 2, 1, "q"); fill(g, 7, y + 4, 2, 1, "q"); fill(g, 6, y + 5, 2, 1, "s"); }
    else { fill(g, 9, y + 1, 1, 2, "r"); fill(g, 10, y + 1, 1, 2, "R"); fill(g, 9, y + 3, 1, 3, "q"); fill(g, 10, y + 3, 1, 3, "Q"); fill(g, 9, y + 6, 2, 1, "s"); }
    return;
  }
  const front = view === "front";
  fill(g, 4, y, 12, 1, "c");                                                // shoulders
  if (front) fill(g, 8, y, 4, 1, "S");                                     // neck
  if (sit && front) {
    fill(g, 5, y + 1, 10, 1, "c"); fill(g, 5, y + 1, 1, 1, "d");
    fill(g, 3, y + 1, 2, 1, "r"); fill(g, 15, y + 1, 1, 1, "r"); fill(g, 16, y + 1, 1, 1, "R");
    fill(g, 6, y + 2, 8, 1, "c"); fill(g, 7, y + 3, 6, 1, "c");
    // forearms in toward the keyboard, hands on the desk edge; a raised hand leaves its shadow
    const L = arms === "type0", R = arms === "type2";
    fill(g, 3, y + 2, 3, 1, "q"); fill(g, 14, y + 2, 2, 1, "q"); at(g, 16, y + 2, "Q");
    if (L) fill(g, 6, y + 2, 2, 1, "s"); else fill(g, 5, y + 3, 2, 1, "s");
    if (R) fill(g, 12, y + 2, 2, 1, "s"); else fill(g, 13, y + 3, 2, 1, "s");
    return;
  }
  fill(g, 5, y + 1, 10, 6, "c"); fill(g, 5, y + 1, 1, 5, front ? "d" : "c"); fill(g, 14, y + 1, 1, 6, "C");
  if (sit) {
    // seated, seen from behind: upper arms reach forward (short); typing nudges an elbow
    const L = arms === "type0", R = arms === "type2";
    fill(g, 3, y + 1, 2, L ? 2 : 3, "r"); fill(g, 15, y + 1, 1, R ? 2 : 3, "r"); fill(g, 16, y + 1, 1, R ? 2 : 3, "R");
    if (L) at(g, 2, y + 2, "r"); if (R) at(g, 17, y + 2, "R");
    fill(g, 5, y + 7, 10, 1, "p");
    return;
  }
  // standing / walking: sleeves, forearms, hands; a swinging arm is a row shorter
  const lS = arms === (front ? "walkB" : "walkA"), rS = arms === (front ? "walkA" : "walkB");
  fill(g, 3, y + 1, 2, 2, "r"); fill(g, 15, y + 1, 1, 2, "r"); fill(g, 16, y + 1, 1, 2, "R");
  fill(g, 3, y + 3, 2, lS ? 3 : 4, "q"); fill(g, 15, y + 3, 1, rS ? 3 : 4, "q"); fill(g, 16, y + 3, 1, rS ? 3 : 4, "Q");
  fill(g, 3, y + (lS ? 6 : 7), 2, 1, "s"); fill(g, 15, y + (rS ? 6 : 7), 2, 1, "s");
  fill(g, 5, y + 7, 10, 1, "P");                                            // belt / waist
}

// Frame names: walk-<dir>-<0..3>, sit-<down|up>-<idle0|idle1|type0..2|read0|read1>, stand-<dir>-<0|1>
// dir is down, up or side (left is side mirrored at bake time)
export const WORKER_FRAMES = [
  ...["down", "up", "side"].flatMap((d) => [0, 1, 2, 3].map((i) => `walk-${d}-${i}`)),
  ...["down", "up"].flatMap((d) => ["idle0", "idle1", "type0", "type1", "type2", "read0", "read1"].map((f) => `sit-${d}-${f}`)),
  ...["down", "up", "side"].flatMap((d) => [0, 1].map((i) => `stand-${d}-${i}`)),
];
// Where a seated front-facing worker's hands rest (sprite row), for sprites.js to line up the desk
export const SIT_HANDS_ROW = 14;

const gridCache = new Map();
// workerGrid(frame, look) or the old workerGrid(frame, shape, glasses)
export function workerGrid(frame, look, glasses) {
  if (!look || typeof look !== "object") look = { shape: look || "short", glasses: !!glasses, outfit: "shirt", gear: null };
  const outfit = OUTFITS[look.outfit] ? look.outfit : "shirt", O = OUTFITS[outfit];
  const gear = look.gear === undefined ? O.gear || null : look.gear, shape = SHAPES.includes(look.shape) ? look.shape : "short";
  const specs = !!(look.glasses || O.glasses);
  const key = frame + "|" + outfit + "|" + gear + "|" + shape + "|" + (specs ? 1 : 0);
  let rows = gridCache.get(key);
  if (rows) return rows;
  const [pose, dir, v] = String(frame).split("-");
  const view = dir === "down" ? "front" : dir === "up" ? "back" : "side";
  const g = blank();
  let hx = 0, hy = 0, oy = 0, legMode = "stand", arms = "stand";
  const sit = pose === "sit";
  if (pose === "walk") { const i = +v; legMode = arms = i === 0 ? "walkA" : i === 2 ? "walkB" : "stand"; }
  else if (pose === "stand") { if (v === "0") { oy = 1; hy = 1; legMode = "crouch"; } }
  else { legMode = null; arms = v; if (v === "idle1") hy = 1; if (v === "read1") hx = 1; }

  if (legMode) legs(g, view, legMode, oy);
  torso(g, view, sit, arms, oy, outfit);
  // outfit decal
  if (view === "side") { for (const [x, y, ch] of SIDE_DECAL[outfit] || []) if (filled(g, x, y + oy)) at(g, x, y + oy, ch); }
  else {
    const dec = (DECAL[view] || {})[outfit] || [];
    dec.forEach((row, j) => { for (let i = 0; i < row.length; i++) if (row[i] !== "." && filled(g, 3 + i, 11 + oy + j)) at(g, 3 + i, 11 + oy + j, row[i]); });
  }
  // lab coat tails over the thighs; hood / raised collar beside the chin
  if (O.tails && legMode && legMode !== "crouch") {
    if (view === "side") { fill(g, 7, 18, 5, 2, "c"); fill(g, 7, 18, 1, 2, "C"); }
    else { fill(g, 5, 18, 10, 2, "c"); at(g, 9, 18, "C"); at(g, 9, 19, "C"); fill(g, 14, 18, 1, 2, "C"); fill(g, 5, 20, 10, 1, "."); }
  }
  if (view === "front" && (outfit === "hoodie" || outfit === "darkhoodie")) { at(g, 5, 10 + oy, "c"); at(g, 14, 10 + oy, "C"); }
  if (view === "front" && outfit === "jacket") { at(g, 6, 10 + oy, "d"); at(g, 13, 10 + oy, "d"); }

  // head
  const x0 = 5 + hx, y0 = 1 + hy;
  if (view !== "back") headRows(g, FACE[view === "front" ? "front" : "side"], x0, y0);
  headRows(g, HAIR_ROWS[view][shape] || HAIR_ROWS[view].short, x0, y0);
  if (gear && GEAR[gear]) headRows(g, GEAR[gear][view], x0, y0);
  // long hair falls over the shoulders (front) or down the back
  if (shape === "long") {
    if (view === "front") { fill(g, x0 - 1, y0 + 10, 2, 3, "h"); fill(g, x0 + 9, y0 + 10, 2, 3, "H"); }
    else if (view === "back") { fill(g, x0, y0 + 10, 10, 3, "h"); fill(g, x0 + 7, y0 + 10, 3, 3, "H"); fill(g, x0 + 1, y0 + 13, 8, 1, "H"); }
    else { fill(g, x0 - 1, y0 + 10, 4, 3, "h"); fill(g, x0 - 1, y0 + 12, 4, 1, "H"); }
  }
  // glasses: frames and lenses over the eyes
  if (specs) {
    if (view === "front") {
      for (const lx of [1, 4, 5, 8]) at(g, x0 + lx, y0 + 6, "e");
      for (const lx of [2, 3, 6, 7]) at(g, x0 + lx, y0 + 6, "g");
      at(g, x0 + 3, y0 + 7, "g"); at(g, x0 + 6, y0 + 7, "g");
    } else if (view === "side") {
      at(g, x0 + 4, y0 + 6, "e"); at(g, x0 + 5, y0 + 6, "e"); at(g, x0 + 6, y0 + 6, "e"); at(g, x0 + 7, y0 + 6, "g"); at(g, x0 + 8, y0 + 6, "g"); at(g, x0 + 8, y0 + 7, "g");
    }
  }
  rows = outlined(fromGrid(g), false);
  // seated behind a desk: nothing below the hands, and no outline where they meet the desk
  if (sit && view === "front") rows = rows.map((r, y) => (y > SIT_HANDS_ROW + hy ? ".".repeat(W) : r));
  gridCache.set(key, rows);
  return rows;
}

// A worker's look from its id and department: skin, hair colour and shape, glasses (1 in 4, always
// for review), and the department outfit (lead: blazer). Palette swap only per look.
// lookFor(id, deptColor, dept, role)
export function lookFor(id, deptColor, dept, role) {
  const h = hash(id);
  const skin = h % SKIN.length, hair = (h >>> 3) % HAIR.length, shape = SHAPES[(h >>> 6) % SHAPES.length], glasses = (h >>> 10) % 4 === 0;
  const outfit = role === "lead" ? "blazer" : OUTFIT_OF[dept] || "shirt", O = OUTFITS[outfit];
  const variant = (h >>> 13) % O.garment.length, accent = O.accent || deptColor || "#9fd8cb";
  return {
    key: `${outfit}|${variant}|${skin}|${hair}|${shape}|${glasses ? 1 : 0}|${accent}`,
    skin, hair, shape, glasses, outfit, variant, gear: O.gear || null, dept: accent, phase: ((h >>> 16) % 1000) / 1000, h,
  };
}

export function workerPalette(look) {
  const O = OUTFITS[look.outfit] || OUTFITS.shirt;
  const s = SKIN[look.skin] || SKIN[1], hr = HAIR[look.hair] || HAIR[0], gc = O.garment[(look.variant || 0) % O.garment.length];
  const und = O.under || gc, sl = O.sleeve === "under" ? und : gc, acc = look.dept || "#9fd8cb", white = O.white || "#dfe4ea", gear = O.gearCol || "#262b35";
  return {
    k: C.ink, e: "#1b1d26", g: "#cfe3f0",
    s, S: shade(s, 0.18), z: light(s, 0.12), b: mix(s, "#d9776a", 0.25), o: mix(s, "#5a2a24", 0.4),
    h: hr, H: shade(hr, 0.3), j: light(hr, 0.18),
    c: gc, C: shade(gc, 0.26), d: light(gc, 0.16),
    r: sl, R: shade(sl, 0.26), q: O.short ? s : sl, Q: O.short ? shade(s, 0.18) : shade(sl, 0.26),
    i: und, I: shade(und, 0.25), w: white, W: shade(white, 0.25),
    a: acc, A: shade(acc, 0.3), n: O.tie || acc,
    m: gear, M: light(gear, 0.18), x: "#c9d1d9",
    p: O.pants, P: shade(O.pants, 0.3), f: "#14171e",
  };
}

const LIMIT = 1500;
const frameCache = lru(LIMIT);
// Cached worker frame canvas, keyed variantKey|frame|scale|flip, filled lazily
export function workerFrame(look, frame, scale, flip = false) {
  const key = look.key + "|" + frame + "|" + scale + "|" + (flip ? 1 : 0);
  let cv = frameCache.get(key);
  if (!cv) {
    cv = bake(workerGrid(frame, look), workerPalette(look), scale, flip);
    frameCache.set(key, cv);
  }
  return cv;
}

// ------------------------------------------------------------------------------------------------
// Named sprites, baked once per scale

const spriteCache = lru(600);
// Night tint baked into live-drawn decor (the static layer multiplies rgba(night, 0.18) over the floor;
// sprites drawn per frame skip that pass, so they carry the same tint in their palette)
const nightPal = (pal) => {
  const n = hex2(C.night), out = {};
  for (const [ch, col] of Object.entries(pal)) {
    if (!/^#/.test(col)) { out[ch] = col; continue; }
    const c = hex2(col);
    out[ch] = toHex(...c.map((v, i) => v * (0.82 + 0.18 * n[i] / 255)));
  }
  return out;
};
const DEFS = {
  monitorFront: () => [outlined(MONITOR_FRONT), FURN_PAL],
  monitorBack: () => [outlined(MONITOR_BACK), FURN_PAL],
  chairFront: () => [outlined(CHAIR_FRONT), FURN_PAL],
  chairBack: () => [outlined(CHAIR_BACK), FURN_PAL],
  plant0: () => [outlined(PLANT), FURN_PAL],
  plant1: () => [outlined(PLANT.map((r, i) => (i < 4 ? "." + r.slice(0, -1) : r))), FURN_PAL],
  plantN0: () => [outlined(PLANT), nightPal(FURN_PAL)],
  plantN1: () => [outlined(PLANT.map((r, i) => (i < 4 ? "." + r.slice(0, -1) : r))), nightPal(FURN_PAL)],
  mug: () => [outlined(MUG), FURN_PAL],
  steam0: () => [STEAM[0], { s: rgba(C.steam, 0.4) }],
  steam1: () => [STEAM[1], { s: rgba(C.steam, 0.32) }],
  steam2: () => [STEAM[2], { s: rgba(C.steam, 0.22) }],
  cabinet: () => [outlined(CABINET), FURN_PAL],
  cabinetOpen: () => [outlined(CABINET_OPEN), FURN_PAL],
  paper: () => [outlined(PAPER), FURN_PAL],
  check: () => [outlined(CHECK), { k: C.ink, d: "#5d8f86" }],
  water: () => [outlined(WATER), FURN_PAL],
  printer: () => [outlined(PRINTER), FURN_PAL],
  sofa: () => [outlined(SOFA), FURN_PAL],
  door0: () => [doorGrid(0), DOOR_PAL],
  door1: () => [doorGrid(1), DOOR_PAL],
  door2: () => [doorGrid(2), DOOR_PAL],
  zed: () => [outlined(ZED), { k: C.ink, z: "#cfe3ea" }],
  thought: () => [outlined(THOUGHT), { k: C.ink, w: "#e2e9f0" }],
  books: () => [outlined(PROPS.books), { ...FURN_PAL, a: "#7a5a8c", f: "#3f6f8a", g: "#a8743c" }],
  succulent: () => [outlined(PROPS.succulent), FURN_PAL],
  photo: () => [outlined(PROPS.photo), { ...FURN_PAL, a: "#6fa8d6", G: "#5a9e74" }],
  lamp: () => [outlined(PROPS.lamp), { ...FURN_PAL, h: "#e7c27d" }],
  shadow: () => [["..xxxxxxxx..", ".xxxxxxxxxx.", "..xxxxxxxx.."], { x: "rgba(0,0,0,0.32)" }],
  shadowW: () => [["...xxxxxxxxxx...", ".xxxxxxxxxxxxxx.", "...xxxxxxxxxx..."], { x: "rgba(0,0,0,0.32)" }],
  envelope: () => [outlined(ENVELOPE), { k: C.ink, p: "#e6e0d0", e: "#b3ab98", a: "#9fc4e8" }],
  folder: () => [outlined(FOLDER), { k: C.ink, y: "#d9b36a", Y: "#a8843f", t: "#e8c983", p: "#ece6d6" }],
  ...Object.fromEntries(Object.entries(DESK_PROPS).map(([n, v]) => [n, () => [outlined(v.rows), { k: C.ink, ...v.pal }]])),
};
export function sprite(name, scale, flip = false) {
  const key = name + "|" + scale + "|" + (flip ? 1 : 0);
  let cv = spriteCache.get(key);
  if (!cv) {
    const [rows, pal] = DEFS[name]();
    cv = bake(rows, pal, scale, flip);
    spriteCache.set(key, cv);
  }
  return cv;
}
const sizeCache = new Map();
export const spriteSize = (name) => { let r = sizeCache.get(name); if (!r) { const [rows] = DEFS[name](); r = { w: rows[0].length, h: rows.length }; sizeCache.set(name, r); } return r; };

// A 5x5 glyph in one colour (dark on a lit screen, or lit on a monitor's back)
const glyphCache = lru(160);
export function glyph(kind, color, scale) {
  const key = kind + "|" + color + "|" + scale;
  let cv = glyphCache.get(key);
  if (!cv) {
    cv = bake(GLYPH[kind] || GLYPH.think, { "#": color }, scale);
    glyphCache.set(key, cv);
  }
  return cv;
}

// Floor tiles: a 32x32 art block of four 16x16 tiles (two tones <4% apart, 1px grout)
export function floorBlock(scale) {
  const key = "floor|" + scale;
  let cv = spriteCache.get(key);
  if (!cv) {
    const rows = [];
    for (let y = 0; y < 32; y++) {
      let r = "";
      for (let x = 0; x < 32; x++) {
        const tx = x >> 4, ty = y >> 4, gx = x % 16 === 0, gy = y % 16 === 0;
        r += gx || gy ? "g" : (tx + ty) % 2 ? "b" : "a";
      }
      rows.push(r);
    }
    cv = bake(rows, { a: C.tileA, b: C.tileB, g: C.grout }, scale);
    spriteCache.set(key, cv);
  }
  return cv;
}

// ------------------------------------------------------------------------------------------------
// Glow sprites: one radial gradient per colour and radius, built once, stamped with "lighter".
// Call it with base colours only (KIND colours, the lamp, white for a flash) and crossfade by alpha:
// a blended colour per frame would build a new gradient every frame.
// Stops: centre 0.35, 40% 0.12, edge 0 (spec d).

const glowCache = lru(96);
export function glowSprite(color, r) {
  r = Math.max(2, Math.round(r / 2) * 2);
  const key = color + "|" + r;
  let cv = glowCache.get(key);
  if (!cv) {
    cv = document.createElement("canvas"); cv.width = cv.height = r * 2;
    const g = cv.getContext("2d"), gr = g.createRadialGradient(r, r, 0, r, r, r);
    gr.addColorStop(0, rgba(color, 0.35)); gr.addColorStop(0.4, rgba(color, 0.12)); gr.addColorStop(1, rgba(color, 0));
    g.fillStyle = gr; g.fillRect(0, 0, r * 2, r * 2);
    glowCache.set(key, cv);
  }
  return cv;
}

// Full-viewport vignette (transparent to 55% radius, then to rgba(3,6,12,0.6)), rebuilt on size change
let vig = null;
export function vignette(w, h) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (vig && vig.width === w && vig.height === h) return vig;
  vig = document.createElement("canvas"); vig.width = w; vig.height = h;
  const g = vig.getContext("2d"), r = Math.hypot(w, h) / 2, gr = g.createRadialGradient(w / 2, h / 2, r * 0.55, w / 2, h / 2, r);
  gr.addColorStop(0, "rgba(3,6,12,0)"); gr.addColorStop(1, "rgba(3,6,12,0.6)");
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  return vig;
}

// ------------------------------------------------------------------------------------------------
// Section floor materials: 32x32 art blocks, all dark and close to the corridor tiles in brightness
// (sections are told apart by material and furniture, not by colour). wood: staggered planks;
// carpet: soft carpet tiles; tile: small ceramic tiles; concrete: speckled with joints.
export const FLOOR_OF = { research: "wood", docs: "wood", review: "carpet", frontend: "carpet", backend: "tile", data: "tile", security: "tile", qa: "tile", ops: "concrete", general: "carpet" };
const MATERIAL = {
  wood: (x, y) => {
    const r = y >> 2, off = (r * 13) % 32;
    if (y % 4 === 3) return "#1b1510";
    if ((x - off + 32) % 32 === 0) return "#1d1712";
    const n = hash("w" + r + ":" + ((x - off + 32) >> 5));
    const base = ["#2a2119", "#2d231a", "#271f18"][n % 3];
    return (n >>> 4) % 5 === 0 && y % 4 === 1 && ((x + (n >>> 8)) % 11) < 4 ? "#31271d" : base;
  },
  carpet: (x, y) => {
    const t = ((x >> 4) + (y >> 4)) % 2, h = hash("c" + x + ":" + y) % 23;
    return h === 0 ? "#222833" : t ? "#1b2029" : "#1d222c";
  },
  tile: (x, y) => (x % 8 === 0 || y % 8 === 0 ? "#141a22" : x % 8 === 1 && y % 8 === 1 ? "#222a35" : "#1c232d"),
  concrete: (x, y) => {
    if (x % 32 === 0 || y % 32 === 0) return "#15171a";
    const h = hash("q" + x + ":" + y) % 29;
    return h === 0 ? "#25282d" : h === 1 ? "#17191c" : "#1d2024";
  },
};
export function materialBlock(material, scale) {
  const m = MATERIAL[material] ? material : "carpet", key = "mat|" + m + "|" + scale;
  let cv = spriteCache.get(key);
  if (!cv) {
    const pal = {}, rows = [];
    let n = 0;
    const idx = new Map();
    for (let y = 0; y < 32; y++) {
      let r = "";
      for (let x = 0; x < 32; x++) {
        const c = MATERIAL[m](x, y);
        if (!idx.has(c)) { const ch = String.fromCharCode(65 + n++); idx.set(c, ch); pal[ch] = c; }
        r += idx.get(c);
      }
      rows.push(r);
    }
    cv = bake(rows, pal, scale);
    spriteCache.set(key, cv);
  }
  return cv;
}

// 7x7 department icons for the section signs ('#' = lit), drawn in the department colour
export const DEPT_ICON = {
  research: ["..###..", "...#...", "..###..", ".#####.", "#######", "#######", ".#####."],
  frontend: [".....##", "....###", "...###.", "..###..", ".##....", "###....", "##....."],
  backend: ["#######", "#.#####", "#######", ".......", "#######", "#.#####", "#######"],
  data: [".....##", ".....##", "...####", "...####", ".######", ".######", "#######"],
  qa: ["......#", ".....##", "#...##.", "##.##..", ".###...", "..#....", "......."],
  security: ["#######", "#######", "#######", "#######", ".#####.", "..###..", "...#..."],
  review: [".......", "..###..", ".#...#.", "#..#..#", ".#...#.", "..###..", "......."],
  docs: ["#####..", "#...##.", "#.##..#", "#.....#", "#.###.#", "#.....#", "#######"],
  ops: ["..#.#..", ".#####.", "##...##", ".#...#.", "##...##", ".#####.", "..#.#.."],
  general: ["...#...", "..###..", "#######", ".#####.", "..###..", ".##.##.", "##...##"],
  lead: ["#..#..#", "##.#.##", "#######", "#######", ".#####.", ".......", "......."],
};
export function deptIcon(dept, color, scale) {
  const key = "icon|" + dept + "|" + color + "|" + scale;
  let cv = spriteCache.get(key);
  if (!cv) { cv = bake(DEPT_ICON[dept] || DEPT_ICON.general, { "#": color }, scale); spriteCache.set(key, cv); }
  return cv;
}
