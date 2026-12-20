// The lounge strip (the break room and the playground on the page): a lounge room and a play room side by side, with a hall and the door between them.
// Pure, like layout.js (which calls it). All sizes below are 1x art px; loungeLayout() returns CSS px.
//
// A room is a few rows of furniture "stations" (a piece, or a group like the table tennis table with
// its two players). Every row has a walking lane right below it and every lane ends in the hall, so
// the way to any spot is always: door, up the hall, along the lane, up to the spot.

// Furniture: sprite box w x h, its origin ax, ay (the middle of its footprint), footprint fp [w, d].
// Same numbers as public/art/lounge.json (test-layout.mjs compares them when that file is there).
export const LOUNGE_ITEMS = {
  sofa: { w: 100, h: 51, ax: 50, ay: 38, fp: [95, 25] },
  sofa_back: { w: 100, h: 44, ax: 50, ay: 31, fp: [95, 25] },
  armchair: { w: 56, h: 51, ax: 28, ay: 38, fp: [53, 25] },
  coffee_table: { w: 50, h: 27, ax: 25, ay: 19, fp: [45, 15] },
  coffee_bar: { w: 118, h: 75, ax: 59, ay: 65, fp: [112, 18], wall: true },
  pingpong_table: { w: 110, h: 59, ax: 55, ay: 42, fp: [106, 36] },
  arcade: { w: 40, h: 87, ax: 20, ay: 74, fp: [35, 24], wall: true },
  tv: { w: 78, h: 60, ax: 39, ay: 53, fp: [73, 14], wall: true },
  jukebox: { w: 46, h: 71, ax: 23, ay: 60, fp: [39, 17], wall: true },
  beanbag_a: { w: 46, h: 38, ax: 23, ay: 28, fp: [40, 22] },
  beanbag_b: { w: 46, h: 38, ax: 23, ay: 28, fp: [40, 22] },
  rug: { w: 152, h: 52, ax: 76, ay: 26, fp: [146, 50] },
  rug_play: { w: 114, h: 74, ax: 57, ay: 37, fp: [112, 72] },
  bookshelf_low: { w: 74, h: 50, ax: 37, ay: 42, fp: [67, 12], wall: true },
  plant_big: { w: 43, h: 64, ax: 24, ay: 57, fp: [28, 18] },
  floor_lamp: { w: 26, h: 67, ax: 13, ay: 60, fp: [17, 11] },
  play_sign: { w: 66, h: 24, ax: 33, ay: 55, fp: [62, 2], wall: true },
  easel_toy: { w: 38, h: 50, ax: 19, ay: 42, fp: [34, 16] },
  robot_toy: { w: 26, h: 30, ax: 13, ay: 25, fp: [19, 11] },
  toy_blocks: { w: 30, h: 27, ax: 14, ay: 18, fp: [26, 12] },
  cat_bed: { w: 32, h: 22, ax: 16, ay: 13, fp: [29, 15] },
};

const WALL = 64;        // top of a room to the foot of its back wall
const PAD = 12;         // side walls
const HALL = 64;        // the hall: the door sprite (56 wide) and a little room
const GAP = 6;          // least gap between stations
const LANE = 17;        // half a walking lane; also room for a name under the feet of the row above
const ROW = 20;         // how far a row's free-standing pieces stand in front of the wall
const SIGN_H = 30;      // a room's plaque, CSS px
export const MIN_W = 290;      // narrower than this (CSS px) there is no lounge

// Stations: w across, up / down from their own line, items [kind, dx, dy], spots [dx, dy, facing, pose, item index, activity, via],
// via [vx, vy]: up from the lane at x + vx as far as y + vy, then across (round a table or a sofa)
const station = (w, down, items, spots = []) => {
  const main = LOUNGE_ITEMS[items[0][0]];
  return { w, down, up: Math.max(...items.map(([k, , dy]) => LOUNGE_ITEMS[k].ay - dy)), wall: !!main.wall, line: main.wall ? main.fp[1] / 2 + 2 : ROW, items, spots };
};
const piece = (kind) => { const p = LOUNGE_ITEMS[kind]; return station(Math.max(p.w, p.fp[0]), p.fp[1] / 2, [[kind, 0, 0]]); };
const bag = (i) => { const dy = i % 2 ? 12 : -2; return station(46, 11 + dy, [[i % 3 ? "beanbag_b" : "beanbag_a", 0, dy]], [[0, dy + 2, "down", "beanbag", 0, "game"]]); };
const ST = {
  sofa: station(98, 14, [["sofa", 0, 0]], [[-19, 2, "down", "sofa", 0, "sofa"], [19, 2, "down", "sleep", 0, "nap"]]),
  armchair: station(54, 14, [["armchair", 0, 0]], [[0, 2, "down", "read", 0, "read"]]),
  coffee: station(114, 23, [["coffee_bar", 0, 0]], [[-36, 22, "down", "coffee", 0, "coffee"], [36, 22, "down", "coffee", 0, "coffee"], [0, 22, "down", "coffee", 0, "coffee"]]),
  pingpong: station(158, 18, [["pingpong_table", 0, 0]], [[-68, 2, "right", "pingpong", 0, "pingpong"], [68, 2, "left", "pingpong", 0, "pingpong"]]),
  arcade: station(40, 23, [["arcade", 0, 0]], [[0, 22, "up", "arcade", 0, "arcade"]]),
  // two people on a sofa seen from behind; they get in round its side
  tv: station(138, 53, [["tv", 0, 0], ["sofa_back", 0, 40]], [[-19, 38, "up", "tv", 1, "tv", [-61, 23]], [19, 38, "up", "tv", 1, "tv", [61, 23]]]),
  // dancing at the jukebox: two, or one where it is tight
  juke: station(94, 27, [["jukebox", 0, 0]], [[-33, 24, "down", "cheer", 0, "dance"], [33, 26, "down", "cheer", 0, "dance"]]),
  juke1: station(66, 27, [["jukebox", -10, 0]], [[21, 24, "down", "cheer", 0, "dance"]]),
  jukeFree: { ...station(94, 27, [["jukebox", 0, 0]], [[-33, 24, "down", "cheer", 0, "dance"], [33, 26, "down", "cheer", 0, "dance"]]), wall: false, line: ROW },   // on the open floor
  cat: station(56, 12, [["cat_bed", -12, 0]], [[15, 2, "down", "wave", 0, "cat"]]),
  easel: station(52, 16, [["easel_toy", -8, 0]], [[17, 10, "up", "arcade", 0, "paint"]]),
  robot: station(76, 14, [["robot_toy", 22, 2], ["beanbag_b", -18, 0]], [[-18, 2, "down", "beanbag", 0, "robot"]]),
  blocks: station(48, 16, [["toy_blocks", -11, 0]], [[12, 10, "up", "arcade", 0, "blocks"]]),
  tvWall: piece("tv"),
  set: corner(1), set2: corner(-1),
};
// A sitting corner: sofa, lamp and armchair round a coffee table on a rug. side 1: the armchair on the right
function corner(side) {
  const x = (v) => side * (v - 16);
  return station(190, 44, [["sofa", x(0), 0], ["floor_lamp", x(-66), 0], ["armchair", x(83), 0], ["coffee_table", x(0), 36], ["rug", x(0), 30]],
    [[x(0) - 19, 2, "down", "sofa", 0, "sofa", [x(0) - 37, 17]], [x(0) + 19, 2, "down", "sleep", 0, "nap", [x(0) + 37, 17]], [x(83), 2, "down", "read", 2, "read"]]);
}
// What each room must have, and what it gets as well where there is free room (tried in this order).
// ROOMY: instead of MUST, the first that fits, when the lounge fills the window and there is the height for it
const MUST = { lounge: [ST.sofa, ST.coffee, ST.pingpong, ST.armchair, ST.arcade], play: [bag(0), ST.easel, bag(1), ST.robot, bag(2), ST.blocks] };
const ROOMY = [[ST.tv, ST.juke1], [ST.tv], [ST.juke1]].map((l) => ({ lounge: [ST.coffee, ST.arcade, ...l, ST.pingpong, ST.set, ST.cat], play: MUST.play }));
const MORE = {
  lounge: [ST.juke, ST.juke1, ST.jukeFree, ST.cat, ST.tv, ST.set2, ST.tvWall, piece("plant_big"), piece("floor_lamp"), piece("bookshelf_low"), ST.sofa, piece("coffee_table"), ST.armchair, piece("plant_big")],
  play: [piece("plant_big"), bag(0), bag(1), piece("bookshelf_low"), bag(2), bag(3), piece("plant_big")],
};

const ONCE = new Set(["tv", "jukebox", "cat_bed", "floor_lamp", "coffee_table"]), FILL = new Set(["cat_bed", "floor_lamp", "coffee_table", "plant_big", "armchair"]), has = (got, kind) => got.some((g) => g.items.some(([k]) => k === kind));
// Left to right in a row: seats first (they are low, so the room's sign hangs over them), then what
// stands at the wall, then the table; a second sofa, and plants at the end
const ORDER = ["sofa", "floor_lamp", "armchair", "coffee_table", "coffee_bar", "arcade", "jukebox", "bookshelf_low", "tv", "pingpong_table", "cat_bed", "sofa", "armchair", "plant_big"];
const SEATING = new Set(["sofa", "armchair", "floor_lamp", "coffee_table"]), SNUG = 8;      // these stand close together

// Stations into rows W wide: wall pieces first (only the first row has a wall), then first fit.
// Returns { rows: [{ st, w, line, lane }], h } in art px, or null when a wall piece finds no wall.
function pack(list, W) {
  const rows = [{ st: [], w: -GAP }];
  for (const s of [...list.filter((s) => s.wall), ...list.filter((s) => !s.wall)]) {
    if (s.w > W) return null;
    let r = rows.find((r) => r.w + GAP + s.w <= W);
    if (s.wall && r !== rows[0]) return null;
    if (!r) rows.push(r = { st: [], w: -GAP });
    r.st.push(s); r.w += GAP + s.w;
  }
  return { rows, h: stack(rows) };
}
// Sets every row's line and lane, extra px of floor shared between the rows; returns the height
function stack(rows, extra = 0) {
  let y = 0;
  rows.forEach((r, i) => {
    r.line = i ? y + 8 + Math.round(Math.max(...r.st.map((s) => Math.min(s.up, 46))) * 0.85) : WALL;
    const low = Math.max(i ? 20 : ROW + 18, ...r.st.map((s) => (i ? 0 : s.line) + s.down));
    r.lane = r.line + Math.round(low) + LANE + Math.round(extra / rows.length);
    y = r.lane;
  });
  return y + LANE;
}
// The musts that fit a room W wide (a piece wider than the room, or with no wall left, is left out)
function must(list, W) {
  let got = [];
  for (const s of list) if (pack([...got, s], W)) got = [...got, s];
  return got;
}
// How the width is shared: the split with the lowest strip, and of those the one nearest to what
// each room's pieces need
// H: the height there is anyway; within it only the shares count
function split(W, H = 0, want = MUST) {
  const inner = W - HALL - 4 * PAD, need = (l) => l.reduce((t, s) => t + s.w + GAP, 0), share = need(MUST.lounge) / (need(MUST.lounge) + need(MUST.play));
  let best = null;
  for (let w = Math.min(118, inner - 46); w <= inner - 46; w += 2) {
    const a = must(want.lounge, w), b = must(want.play, inner - w); if (!a.length || !b.length) continue;
    const h = Math.max(pack(a, w).h, pack(b, inner - w).h), miss = want.lounge.length - a.length + want.play.length - b.length, off = Math.abs(w / inner - share);
    const key = [miss, Math.max(h, H), off], i = best ? key.findIndex((v, i) => v !== best.key[i]) : 0;
    if (!best || (i >= 0 && key[i] < best.key[i])) best = { key, w: { lounge: w, play: inner - w }, h, got: { lounge: a, play: b } };
  }
  return best;
}
// The least height of the strip, in CSS px, at zoom z in a width of w px (Infinity when too narrow)
export const loungeHeight = (w, z) => { const s = split(Math.floor(w / z)); return s ? s.h * z : Infinity; };

// loungeLayout({ x, y, w, h }, z): the strip at zoom z, as high as rect.h (never lower than loungeHeight).
// The same width and height always give the same rooms: who is in there changes nothing.
export function loungeLayout(rect, z) {
  const room = Math.floor((rect.h || 0) / z), big = room ? ROOMY.map((l) => split(Math.floor(rect.w / z), room, l)).find((b) => b && !b.key[0] && b.h <= room) : null;
  const s = big || split(Math.floor(rect.w / z), room); if (!s) return null;
  const H = Math.max(s.h, room);
  const plans = {};
  for (const k of ["lounge", "play"]) {
    let got = s.got[k], p = pack(got, s.w[k]);
    for (let turn = 0, n = -1; turn < 2 && n !== got.length; turn++) {        // again while there is room, twice at most
      n = got.length;
      for (const m of MORE[k]) {
        if (ONCE.has(m.items[0][0]) && has(got, m.items[0][0])) continue;
        if (m === ST.set2 && got.includes(m) || m.items[0][0] === "plant_big" && got.filter((g) => g.items[0][0] === "plant_big").length > 1) continue;
        const q = pack([...got, m], s.w[k]); if (q && q.h <= H && !(FILL.has(m.items[0][0]) && q.rows.length > p.rows.length)) { got = [...got, m]; p = q; }
      }
    }
    stack(p.rows, H - p.h);
    plans[k] = p;
  }
  // Into CSS px
  const X = (v) => rect.x + Math.round(v * z), Y = (v) => rect.y + Math.round(v * z), W = rect.w, HH = H * z;
  const split1 = PAD + s.w.lounge + PAD + HALL;                                  // where the lounge room ends
  const lounge = {
    x: rect.x, y: rect.y, w: W, h: HH, box: { x: rect.x, y: rect.y, w: W, h: HH }, zoom: z, head: WALL * z, wallTop: Math.round(WALL * z * 0.45),
    door: { x: X(split1 - HALL / 2), y: rect.y + HH }, hall: { x: X(split1 - HALL), y: Y(WALL), w: HALL * z, h: HH - WALL * z }, walkY: 0,
    rooms: {
      lounge: { x: rect.x, y: rect.y, w: split1 * z, h: HH, label: "Break room" },
      play: { x: X(split1), y: rect.y, w: W - split1 * z, h: HH, label: "Playground" },
    },
    items: [], spots: [], standing: [], lanes: [],
    // the fields of a floor, so code that walks people over a floor can take the lounge for one
    project: "@lounge", sections: [], decor: [], windows: [], lead: null, cabinet: { x: rect.x + W - PAD * z, y: rect.y + 20 },
  };
  const { door, hall } = lounge, count = {}, doorIn = { x: door.x, y: door.y - 6 * z };
  const addItem = (room, kind, x, y, more) => {
    const p = LOUNGE_ITEMS[kind], n = (count[kind] = (count[kind] || 0) + 1);
    lounge.items.push({ id: kind + "-" + n, kind, room, x: X(x - p.ax), y: Y(y - p.ay), w: p.w * z, h: p.h * z, anchor: { x: X(x), y: Y(y) }, fp: p.fp, foot: { x: X(x - p.fp[0] / 2), y: Y(y - p.fp[1] / 2), w: p.fp[0] * z, h: p.fp[1] * z }, ...more });
    return lounge.items.length - 1;
  };
  const addSpot = (list, room, x, y, laneY, o) => {
    const to = { x: X(x), y: Y(y) }, lane = Y(laneY), via = (o.via || []).map(([a, b]) => ({ x: X(a), y: Y(b) }));
    const first = via.length ? via[0].x : to.x;
    list.push({ id: `${room}-${o.pose === "stand" ? "stand-" : ""}${list.filter((q) => q.room === room).length}`, room, ...to, facing: o.facing, pose: o.pose, act: o.act || null, item: o.item ?? null, seat: o.seat ?? null, laneY: lane,
      path: [doorIn, { x: door.x, y: lane }, { x: first, y: lane }, ...via, to] });
  };
  for (const k of ["lounge", "play"]) {
    const room = lounge.rooms[k], x0 = k === "lounge" ? PAD : split1 + PAD, w = s.w[k], rows = plans[k].rows;
    room.wallY = Y(WALL);
    const placed = [], seen = {};
    for (const r of rows) {
      const rank = new Map(r.st.map((q) => { const n = q.items[0][0], at = ORDER.indexOf(n); seen[n] = (seen[n] || 0) + 1; return [q, seen[n] > 1 && ORDER.lastIndexOf(n) > at ? ORDER.lastIndexOf(n) : n === "tv" && r === rows[0] && z > 1 && !r.st.some((o) => SEATING.has(o.items[0][0])) ? -1 : n === "bookshelf_low" && r === rows[0] && !r.st.some((o) => SEATING.has(o.items[0][0])) ? -1 : n === "plant_big" && r !== rows[0] && seen[n] > 1 ? -1 : at]; }));
      const order = k === "play" ? r.st : [...r.st].sort((a, b) => rank.get(a) - rank.get(b));
      const snug = (i) => i > 0 && i < order.length && k === "lounge" && [order[i - 1], order[i]].every((q) => q.items.length === 1 && SEATING.has(q.items[0][0]));
      const tight = order.filter((q, i) => snug(i)).length, gap = (w - order.reduce((t, q) => t + q.w, 0) - tight * SNUG) / (order.length + 1 - tight), sure = gap >= GAP;
      const even = (w - order.reduce((t, q) => t + q.w, 0)) / (order.length + 1);
      let x = x0;
      order.forEach((q, i) => { x += !sure ? even : snug(i) ? SNUG : gap; placed.push({ q, x: Math.round(x + q.w / 2), y: r.line + (r === rows[0] ? q.line : 0), r }); x += q.w; });
      lounge.lanes.push({ room: k, y: Y(r.lane), x0: k === "lounge" ? X(x0) : hall.x + hall.w / 2, x1: k === "lounge" ? hall.x + hall.w / 2 : X(x0 + w) });
    }
    // rugs first: they lie under everything
    const cx = (v, kind) => Math.max(x0 + LOUNGE_ITEMS[kind].fp[0] / 2, Math.min(x0 + w - LOUNGE_ITEMS[kind].fp[0] / 2, v));
    const cy = (v, kind) => Math.max(WALL + LOUNGE_ITEMS[kind].fp[1] / 2 + 2, Math.min(H - LOUNGE_ITEMS[kind].fp[1] / 2 - 4, v));
    const rug = k === "lounge" ? "rug" : "rug_play", [rw, rd] = LOUNGE_ITEMS[rug].fp, clear = (x, y) => !placed.some((p) => !SEATING.has(p.q.items[0][0]) && p.q.items.some(([kind, dx, dy]) =>
      Math.abs(p.x + dx - x) < (LOUNGE_ITEMS[kind].fp[0] + rw) / 2 && Math.abs(p.y + dy - y) < (LOUNGE_ITEMS[kind].fp[1] + rd) / 2 + (p.y > y ? 26 : 0)));
    if (rw <= w && !placed.some((p) => p.q.items.some(([kind]) => kind === rug))) for (const p of k === "lounge" ? placed.filter((p) => p.q === ST.sofa) : placed.filter((p) => p.q.spots.length && p.r === rows[0]).slice(1, 2)) {
      const x = Math.round(cx(p.x + (k === "play" ? 26 : 0), rug)), y = Math.round(cy(p.y + (k === "play" ? 16 : 44), rug));
      if (k === "play" || clear(x, y)) { addItem(k, rug, x, y, { flat: true }); break; }
    }
    for (const { q, x, y, r } of placed) {
      const ids = q.items.map(([kind, dx, dy]) => addItem(k, kind, x + dx, y + dy, kind === "rug" ? { flat: true } : null));
      for (const [dx, dy, facing, pose, it, act, via] of q.spots) {
        const seat = q.items.findIndex(([kind, ix, iy]) => /sofa|armchair|beanbag/.test(kind) && Math.abs(dx - ix) < LOUNGE_ITEMS[kind].fp[0] / 2 && Math.abs(dy - iy) < 12);
        addSpot(lounge.spots, k, x + dx, y + dy, r.lane, { facing, pose, act, item: ids[it], seat: ids[seat] ?? null, via: via ? [[x + via[0], y + via[1]], [x + dx, y + via[1]]] : null });
      }
    }
    room.sign = signAt(room, lounge, z);
    const up = lounge.items.filter((i) => i.room === k && !i.flat);
    if (k === "play") {                                                           // the hanging play sign, where the wall is free
      const p = LOUNGE_ITEMS.play_sign;
      for (let x = x0 + w - p.w / 2; x - p.w / 2 >= x0; x -= 4) {
        const b = { x: X(x - p.ax) - 4, y: Y(WALL + 2 - p.ay), w: p.w * z + 8, h: p.h * z };
        if (!hits(b, room.sign) && !up.some((i) => hits(b, i))) { addItem(k, "play_sign", x, WALL + 2, { hang: true }); break; }
      }
    } else for (const r of rows) for (let x = x0 + w - 12; x >= x0 + 12 && lounge.standing.length < 12; x -= 44) addSpot(lounge.standing, k, x, r.lane + 5, r.lane, { facing: "down", pose: "stand" });
  }
  lounge.walkY = Math.max(...lounge.lanes.map((l) => l.y));
  return lounge;
}
const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
// A room's plaque: top left on the back wall, or the first place right of that with no furniture in front
function signAt(room, lounge, z) {
  const w = Math.min(room.w - 2 * PAD * z, Math.ceil(room.label.length * 10.5) + 40), b = { x: room.x + PAD * z, y: room.y + (z > 1 ? 4 : 0), w, h: SIGN_H };   // at 1x just over a low bookshelf
  const end = room.x + room.w - PAD * z - w;
  for (let x = b.x; x <= end; x += 4) if (!lounge.items.some((i) => !i.flat && hits({ ...b, x }, i))) return { ...b, x };
  return { ...b, over: true };                                                     // none: it hangs in front of something
}
