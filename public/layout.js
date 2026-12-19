// Office layout: turns the agent list into floors, sections and cubicle desks.
// Pure and deterministic: same agents, rect and options in, same office out. No DOM, no clock, no random.
//
// How it is sized: every section is as big as its content (its pods of desks, with a spare seat)
// and never narrower than its sign; the sections of a floor are packed in shelf rows, a row of
// small sections in single rows of desks when that is what fits. The desk edge is a little under
// (SLACK) the largest at which every floor fits, trying every floor arrangement (side by side,
// stacked, grids, uneven columns), never below that one's art scale: the art is drawn at
// round(desk / 40) x, so a desk of 60 (2x) beats any smaller one. A section sign wraps to two
// lines only when the floor does not fit at that desk size with every sign on one line. With
// opts.prev (the last result) nothing moves that does not have to: see layoutOffice.
// With opts.art (the Blender sprites' sizes, see artFromFurniture) the desk cells are the cubicle
// sprite at the largest whole-number zoom at which everything fits, tiling with no gaps.
// The lounge strip under the floors is in layout-lounge.js; layoutOffice (at the end) puts the two together.
import { DEPTS, DEPT_ORDER } from "./kinds.js";
import { loungeLayout, loungeHeight, MIN_W as LOUNGE_MIN_W } from "./layout-lounge.js";

const MAX_DESK = 110, MIN_DESK = 34;
const FLOOR_GAP = 12;                 // gap between floors
const MIN_FLOOR = 250;                // with opts.art: floors share a row only when each is this wide (its name, window and cabinet fit)
const SIGN_CH = 10.5, SIGN_PAD = 40;  // a section sign at 18px bold: about 10.5px a character, plus pip and padding
const BAND1 = 32, BAND2 = 54;         // sign band height: one line, two lines of an 18px sign on its plaque
const TIERS = [60, 100];              // desk edges where the art scale steps up to 2x and 3x
const CAPS = [Infinity, 4, 3, 2];     // most desk columns a section may take, tried in turn (wide first, then deeper)
const WRAPS = [Infinity, 180, 160, 0]; // signs wider than this may wrap to two lines, tried in turn (one line first)
const NARROW = [1, 0.75, 0];          // share of the sign width a section must keep: below 1 only when nothing else fits
const SPLITS = [0.45, 0.55, 0.4, 0.6, 0.35, 0.65];   // column shares tried for two floors side by side
const FLAT_MAX = 4;                   // most seats a section may have in a single row of desks
// Empty seats a section is laid out with, so one arrival moves nothing: one each, else one only
// where it costs no room, else none, the first that keeps 2x art (desk >= 60) when one does
const SPARES = [1, "free", 0];
const PLATE_MIN = 26;                 // a name plate holds an 18px bold name: 18 + padding + its edge
const LEAD_SIGN = 30;                 // the LEAD sign stands this high above the lead's glass office
const SLACK = 0.9;                    // desks are laid out this much under the largest that fits (same art scale)
const GROW = 1.4;                     // with opts.prev, desks grow (and the floors repack) only this much, or up to 2x art

const byBorn = (a, b) => (a.born || 0) - (b.born || 0) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
// What is known of the sections: the built-in ones and the user's own (opts.sections, and whatever
// kinds.js setSections() has put in DEPTS), with the order they stand in
function sectionInfo(custom) {
  const own = (Array.isArray(custom) ? custom : []).filter((s) => s && s.id && (!DEPTS[s.id] || DEPTS[s.id].custom));
  const info = { ...DEPTS }, order = DEPT_ORDER.filter((d) => d !== "general" && !own.some((s) => s.id === d));
  for (const s of own) info[s.id] = { color: "#a9b8cc", ...DEPTS[s.id], label: String(s.label || s.id), icon: s.icon || "star", custom: true };
  return { info, own, order: [...order, ...own.map((s) => s.id), "general"] };
}
const signW = (text) => Math.ceil(String(text).length * SIGN_CH) + SIGN_PAD;
// Two balanced lines for a sign, never starting a line with "&"; null for a single word
function wrapLabel(label) {
  const w = String(label).split(" ");
  let best = null;
  for (let i = 1; i < w.length; i++) {
    if (w[i] === "&") continue;
    const a = w.slice(0, i).join(" "), b = w.slice(i).join(" ");
    if (!best || Math.max(a.length, b.length) < Math.max(best[0].length, best[1].length)) best = [a, b];
  }
  return best;
}

// Sizes that scale with the desk edge s
const metrics = (s, narrow = 1, spare = SPARES[0]) => {
  const pad = Math.max(6, Math.round(s * 0.15)), plateH = Math.max(PLATE_MIN, Math.round(s * 0.35 + 6));
  return {
    s, narrow, spare, pad,
    plateH,                                           // a desk's name plate, about (sprites.drawPlate)
    padT: Math.max(pad, Math.ceil(plateH * 0.8)),     // below the sign band: top-row plates sit up to 0.8 plate above their desk
    padB: Math.max(pad, Math.ceil(plateH * 0.6) + 2), // below the last desk row: bottom-row plates hang half a plate below it
    aisle: Math.max(Math.round(s * 0.42), Math.ceil(plateH * 1.3) + 2),   // between pods: a bottom plate and the next top plate, never over a worker
    gap: Math.max(16, Math.round(s * 0.3)),           // between sections in a row (a walking aisle)
    gapY: Math.max(10, Math.round(s * 0.18)),         // between rows of sections
    fp: Math.max(10, Math.round(s * 0.2)),            // floor padding
    head: Math.max(50, Math.round(s * 0.6)),          // floor header: top wall with windows, a 18-20px project plaque, cabinet
    foot: Math.max(18, Math.round(s * 0.3)),          // walkway along the door wall
    propW: Math.max(14, Math.round(s * 0.36)),        // the furniture column at the right of a section's desks
    propGap: Math.max(6, Math.round(pad / 2)),            // between the desks and that column
    // the lead's glass office: one desk with room round it, a "LEAD" plate under it
    leadW: Math.max(90, Math.round(s * 1.6)),
    leadH: Math.max(10, Math.round(s * 0.3)) + s + plateH + 6,
    leadTop: LEAD_SIGN,                               // kept free above it for its LEAD sign (sprites/text.js drawLeadPlate)
  };
};
// Old (no opts.art): square desks of edge s, every furniture size from s
const plain = (s, narrow, spare) => {
  const m = metrics(s, narrow, spare);
  return Object.assign(m, { z: 0, dw: s, dh: s, props: "full", sideOf: () => m.propW + m.propGap, art: null });
};

// ------------------------------------------------------------------------------------------------
// Blender art (opts.art): desks are the cubicle sprite at a whole-number zoom z, every other size is
// the old one at the desk edge 40 z (the edge whose old art scale is z), the lead's glass office and
// the furniture are their sprites at z.
const ZMAX = 6;
const DOOR = { w: 56, h: 71 };        // the floor's door sprite (door_closed), standing on the near wall
const DEF_LEAD = { w: 112, h: 120, top: 64, tile: 56, deskAx: 56, deskAy: 36, front: 14, seat: [0, -18] };
const num = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);
// opts.art cleaned up: null unless it has a usable cubicle size
function artOf(a) {
  const c = a && a.cubicle;
  if (!c || !(num(c.w, 0) >= 8) || !(num(c.h, 0) >= 8)) return null;
  const w = Math.round(c.w), h = Math.round(c.h), L = a.lead || {};
  const pt = (p, d) => (Array.isArray(p) && p.length >= 2 ? [num(+p[0], d[0]), num(+p[1], d[1])] : d);
  const cubicle = { w, h, ax: num(c.ax, Math.round(w / 2)), ay: num(c.ay, Math.round(h * 0.75)), ox: Math.max(0, num(c.ox, 0)), seatDown: pt(c.seatDown, [0, -0.1 * h]), seatUp: pt(c.seatUp, [0, 0.1 * h]) };
  const lw = Math.max(40, Math.round(num(L.w, DEF_LEAD.w))), lh = Math.max(40, Math.round(num(L.h, DEF_LEAD.h)));
  const lead = { w: lw, h: lh, top: Math.max(0, Math.round(num(L.top, DEF_LEAD.top))), tile: Math.max(1, num(L.tile, DEF_LEAD.tile)),
    deskAx: num(L.deskAx, Math.round(lw / 2)), deskAy: num(L.deskAy, Math.round(lh * 0.3)), front: Math.max(0, num(L.front, DEF_LEAD.front)), seat: pt(L.seat, DEF_LEAD.seat) };
  const props = {};
  for (const [k, p] of Object.entries((a.props && typeof a.props === "object" && a.props) || {}))
    if (p && num(p.w, 0) > 0 && num(p.h, 0) > 0) props[k] = { w: Math.round(p.w), h: Math.round(p.h), ax: num(p.ax, Math.round(p.w / 2)), ay: num(p.ay, Math.round(p.h)) };
  const wall = a.wall && num(a.wall.h, 0) > 0 ? { h: Math.round(a.wall.h) } : null;
  return { cubicle, lead, props, wall };
}
const artKey = (A) => (A ? JSON.stringify(A) : "");
function artMetrics(A, z, narrow = 1, spare = SPARES[0], props = "full", wall = true) {
  const m = metrics(40 * z, narrow, spare), c = A.cubicle;
  m.z = z; m.art = A; m.dw = c.w * z; m.dh = c.h * z;
  m.pad = Math.max(6, Math.ceil(c.ox * z) + 2);                // the shell's outer walls overhang its cell
  // name plates sit on the desk's own front edge (sprites/text.js), so no row needs plate room
  // above or below it: only the walking lane beside the cubicles
  m.padB = m.pad; m.padT = m.pad; m.aisle = Math.max(24, Math.round(m.s * 0.4));
  m.propGap = Math.max(m.propGap, Math.ceil(c.ox * z) + 2);     // past the last cubicle's outer wall
  m.gap = Math.max(16, 10 * z); m.fp = 10 * z;                 // fp: the side walls are 12 art px wide, a cubicle starts clear of them
  const P = A.props;
  // the furniture column: as wide as the department's piece (and the plant under it), or with props
  // "none" no column (a piece then stands only where a section is wider than its desks for its sign)
  m.props = props === "none" ? "none" : "full";
  m.sideOf = (dept) => { if (m.props === "none") return 0; const p = P[PROP[dept] || "plant"]; return (p ? Math.max(p.w * z, P.plant ? P.plant.w * z : 0) : m.propW) + m.propGap; };
  m.leadW = A.lead.w * z; m.leadH = A.lead.h * z; m.leadTop = Math.max(LEAD_SIGN, A.lead.top * z);
  // the header band holds the whole back wall sprite, unless that does not fit (wall false: the
  // renderer crops the wall to floor.head)
  m.wall = !!(A.wall && wall);
  if (m.wall) m.head = Math.max(m.head, A.wall.h * z + 4);
  return m;
}

// opts.art from /art/furniture.json (the Blender furniture sheet's metadata), or null when it is not
// that shape. Sizes are 1x sheet px; see the board for the shape.
const PROP_SPRITE = { bookshelf: "bookshelf", moodboard: "moodboard", rack: "server_rack", chartboard: "chartboard", locker: "locker", whiteboard: "whiteboard",
  longtable: "review_table", shelving: "shelving_boxes", plant: "plant_0", water: "water_cooler", printer: "printer", sofa: "sofa" };
export function artFromFurniture(json) {
  const S = json && json.sprites, sh = S && S.cub_shell;
  if (!sh || !(sh.w > 0) || !(sh.h > 0) || !Array.isArray(sh.anchor)) return null;
  const fpx = (e) => (e && e.footprint && Array.isArray(e.footprint.px) ? e.footprint.px : null);
  const seat = (e) => (e && e.points && Array.isArray(e.points.seat) ? e.points.seat : undefined);
  const w = Math.round((fpx(sh) || [sh.w])[0]);
  const cubicle = { w, h: sh.h, ax: Math.round(w / 2), ay: sh.anchor[1], ox: Math.max(0, Math.ceil((sh.w - w) / 2)), seatDown: seat(S.desk_down), seatUp: seat(S.desk_up) };
  // the lead's glass office: whole glass_wall pieces across (at least 2) round the lead desk and the
  // side walls; its desk one unit of depth behind the back glass; the front glass's top clear of the
  // desk's front edge (the LEAD plate under the desk)
  const gw = S.glass_wall, gs = S.glass_wall_side, ld = S.lead_desk_down;
  const tile = Math.round((fpx(gw) || [DEF_LEAD.tile])[0]) || DEF_LEAD.tile, wallH = gw && Array.isArray(gw.anchor) ? gw.anchor[1] : DEF_LEAD.top;
  const side = gs ? gs.w : 10, unit = Math.round(num(json.projection && json.projection.yPerUnitDepth, 36));
  let lead = { ...DEF_LEAD, tile, top: wallH };
  if (ld && Array.isArray(ld.anchor)) {
    const tiles = Math.max(2, Math.ceil((ld.w + 2 * side) / tile)), deskAy = unit, front = ld.h - ld.anchor[1], bottom = deskAy + front;
    lead = { w: tiles * tile, h: Math.max(bottom + 30, bottom + wallH + 6), top: wallH, tile, deskAx: Math.round((tiles * tile) / 2), deskAy, front, seat: seat(ld) || DEF_LEAD.seat };
  }
  const props = {};
  for (const [type, name] of Object.entries(PROP_SPRITE)) { const e = S[name]; if (e && e.w > 0 && e.h > 0) props[type] = { w: e.w, h: e.h, ax: Array.isArray(e.anchor) ? e.anchor[0] : e.w / 2, ay: Array.isArray(e.anchor) ? e.anchor[1] : e.h }; }
  const wall = S.wall && S.wall.h > 0 ? { h: S.wall.h } : undefined;
  return { cubicle, lead, props, ...(wall ? { wall } : {}) };
}

function roomOf(m, box) {
  return { x: box.x + m.fp, y: box.y + m.head, w: box.w - 2 * m.fp, h: box.h - m.head - m.foot };
}
// Height of r desk rows: full pods (two rows facing each other) with an aisle between, a last
// single row when r is odd
const rowsH = (m, r) => { const F = Math.floor(r / 2), half = r % 2; return F * 2 * m.dh + half * m.dh + Math.max(0, F + half - 1) * m.aisle; };

// The floor's door sprite stands DOOR.h art px into the floor. Either it has a place of its own in the
// last row, beside the lead's office (doorGapW px free there), or the last row ends doorRise px higher.
const doorGapW = (m) => DOOR.w * m.z + 12;
const doorRise = (m) => Math.max(0, DOOR.h * m.z - m.foot - m.pad);
// A section's box for c columns by r rows of desks under a sign of these lines
function shapeOf(m, c, r, lines, dept) {
  const s = m.dw, side = 2 * m.pad + m.sideOf(dept);   // padding and the furniture column
  const sw = Math.max(s + 2 * m.pad, Math.round(m.narrow * Math.max(...lines.map(signW))));
  const w = Math.max(sw, c * s + side);
  // a section narrower than its one-line sign (m.narrow): the sign will be drawn on two lines
  if (m.narrow < 1 && lines.length === 1 && lines[0].length * 9.8 + 24 > w) lines = wrapLabel(lines[0]) || lines;
  const band = lines.length > 1 ? BAND2 : BAND1;
  // the last row hangs its plates below the desks only when it faces up (an even number of rows)
  return { c, r, lines, band, w, h: band + m.padT + rowsH(m, r) + (r % 2 ? m.pad : m.padB) };
}

// What a section needs at desk size m.s: c columns by r rows of desks, and its box. The rows and
// columns are the first step of a fixed ladder that seats everyone plus the spare seat (m.spare):
// one pod (two rows) as wide as it needs up to cmax columns, then cmax columns and more rows; .flat
// is the same seats in one row when there are few. The spare seat means a single arrival finds a
// desk without the section (and so the floor) changing shape. Never narrower than its sign.
function need(m, sec, roomW, cap, wrapAt, force) {
  const n = sec.agents.length, sp = m.spare;
  if (sp !== "free") return needN(m, sec, Math.max(1, n + (sp || 0)), roomW, cap, wrapAt, force);
  // "free": the spare seat only where it costs no room
  const a = needN(m, sec, Math.max(1, n + 1), roomW, cap, wrapAt, force), b = needN(m, sec, Math.max(1, n), roomW, cap, wrapAt, force);
  if (!a || !b) return b;
  const same = (x, y) => (!x && !y) || (x && y && x.w === y.w && x.h === y.h);
  if (!same(a, b)) return b;
  if (!same(a.flat, b.flat)) a.flat = b.flat;
  return a;
}
function needN(m, sec, n, roomW, cap, wrapAt, force) {
  const s = m.dw, label = sec.label, D = sec.dept;
  const side = 2 * m.pad + m.sideOf(D);
  const cmax = force ? Math.max(1, Math.min(cap, Math.floor((roomW - side) / s))) : Math.min(cap, Math.floor((roomW - side) / s));
  if (cmax < 1) return null;
  const r = n <= 2 * cmax ? 2 : Math.ceil(n / cmax);
  const fits = (lines) => Math.max(1, Math.floor((Math.max(s + 2 * m.pad, Math.round(m.narrow * Math.max(...lines.map(signW)))) - side) / s));
  const shape = (lines) => shapeOf(m, r > 2 ? cmax : Math.max(Math.min(cmax, fits(lines)), Math.ceil(n / 2)), r, lines, D);
  // a small section may also sit in one row of desks (shorter, often no wider under its sign)
  const flat = (lines) => (n <= Math.min(cmax, FLAT_MAX) ? shapeOf(m, Math.max(n, Math.min(cmax, fits(lines))), 1, lines, D) : null);
  let best = shape([label]), bestFlat = flat([label]);
  const two = wrapAt < signW(label) && wrapLabel(label);
  if (two) {
    const w = shape(two); if (w.w < best.w) best = w;
    const f = flat(two); if (f && (!bestFlat || f.w < bestFlat.w)) bestFlat = f;
  }
  if (!force && best.w > roomW) return null;
  if (bestFlat && (force || bestFlat.w <= roomW)) best.flat = bestFlat;
  return best;
}

// Shelf packing: the sections, in department order, in rows across the room, choosing the row
// breaks that make the floor shortest. With allowFlat, a row whose sections all have a one-row
// shape (need().flat) may use those instead when that is shorter. Returns the rows (lists of
// section indexes), the needs as used (flat shapes swapped in) and the height.
function pack(m, needs, room, force, allowFlat = true) {
  const N = needs.length, best = new Array(N + 1).fill(Infinity), cut = new Array(N + 1).fill(0), flatRow = new Array(N + 1).fill(false);
  best[0] = -m.gapY;
  for (let i = 1; i <= N; i++) {
    let w = -m.gap, h = 0, wf = -m.gap, hf = 0, allFlat = true;
    for (let j = i; j >= 1; j--) {
      const nd = needs[j - 1], f = nd.lead ? nd : allowFlat ? nd.flat : null;
      w += nd.w + m.gap; h = Math.max(h, nd.h);
      if (f) { wf += f.w + m.gap; hf = Math.max(hf, f.h); } else allFlat = false;
      const okP = !(w > room.w && j < i), okF = allFlat && !(wf > room.w && j < i) && hf < h;
      if (!okP && !okF) break;
      if (okP) { const t = best[j - 1] + m.gapY + h; if (t < best[i]) { best[i] = t; cut[i] = j - 1; flatRow[i] = false; } }
      if (okF) { const t = best[j - 1] + m.gapY + hf; if (t < best[i] - 1e-9) { best[i] = t; cut[i] = j - 1; flatRow[i] = true; } }
    }
  }
  if (!force && !(best[N] <= room.h && best[N] < Infinity)) return null;
  const rows = [], used = needs.slice();
  for (let i = N; i > 0; i = cut[i]) {
    const row = Array.from({ length: i - cut[i] }, (_, k) => cut[i] + k);
    if (flatRow[i]) for (const k of row) if (!used[k].lead) used[k] = used[k].flat;
    rows.unshift(row);
  }
  return { rows, needs: used, height: best[N] };
}

// Like pack(), but the lead's office stands at the right of the last few rows instead of taking a
// row as tall as itself: those rows are narrower by its width. Rows above it are as wide as the
// room, but start no section over it (the aisle down its left side would run into the glass).
// Returns { rows, needs, height, beside: how many rows are above the lead } or null.
function packBeside(m, needs, room, lead) {
  const N = needs.length, narrowW = room.w - lead.w - m.gap, limit = room.w - lead.w;
  const rowOf = (j, i, W, above) => {            // sections j..i-1 in one row: its height, pods or (flat) single rows
    let best = null;
    for (const flat of [false, true]) {
      let w = -m.gap, h = 0, last = null;
      for (let q = j; q < i && w <= W; q++) { last = flat ? needs[q].flat : needs[q]; if (!last) break; w += last.w + m.gap; h = Math.max(h, last.h); }
      if (!last || w > W || (above && w - last.w > limit)) continue;
      if (!best || h < best.h) best = { h, flat, w };
    }
    return best;
  };
  const K = Math.min(N, 4), top = new Array(N + 1).fill(null), bot = Array.from({ length: K + 1 }, () => new Array(N + 1).fill(null));
  top[0] = { h: 0, rows: [] }; bot[0][N] = { h: 0, rows: [] };
  const add = (a, h) => (a.rows.length ? a.h + m.gapY : 0) + h;
  for (let i = 1; i <= N; i++) for (let j = i - 1; j >= 0; j--) {
    const r = top[j] && rowOf(j, i, room.w, true);
    if (r && (!top[i] || add(top[j], r.h) < top[i].h)) top[i] = { h: add(top[j], r.h), rows: [...top[j].rows, { j, i, flat: r.flat }] };
  }
  for (let k = 1; k <= K; k++) for (let j = N - 1; j >= 0; j--) for (let i = j + 1; i <= N; i++) {
    let r = bot[k - 1][i] && rowOf(j, i, narrowW, false);
    if (r && k === 1 && r.w > narrowW + m.gap - doorGapW(m)) r = { ...r, h: r.h + doorRise(m) };   // no place for the door beside it
    if (r && (!bot[k][j] || add(bot[k - 1][i], r.h) < bot[k][j].h)) bot[k][j] = { h: add(bot[k - 1][i], r.h), rows: [{ j, i, flat: r.flat }, ...bot[k - 1][i].rows] };
  }
  let best = null;
  for (let k = 1; k <= K; k++) for (let i = 0; i < N; i++) {
    if (!top[i] || !bot[k][i]) continue;
    const height = top[i].h + (i ? m.gapY : 0) + Math.max(bot[k][i].h, lead.h);
    if (height <= room.h && (!best || height < best.height)) best = { height, rows: [...top[i].rows, ...bot[k][i].rows], beside: top[i].rows.length };
  }
  if (!best) return null;
  const used = needs.slice();
  for (const r of best.rows) if (r.flat) for (let q = r.j; q < r.i; q++) used[q] = used[q].flat;
  return { rows: best.rows.map((r) => Array.from({ length: r.i - r.j }, (_, q) => r.j + q)), needs: used, height: best.height, beside: best.beside };
}

// A floor at desk size m.s: the first sign wrap and column cap that lets it fit, or null
function planFloor(m, secs, box, wraps, force = false) {
  const room = roomOf(m, box);
  if (room.w < 1 || (room.h < 1 && !force)) return null;
  for (const p of m.art && !force ? remembered(m, secs, room.w, wraps) : packings(m, secs, room.w, wraps, force)) if (force || p.height <= room.h) return { ...p };
  return null;
}
// Every way to pack a floor into a room w wide, in the order to try them, however high each is
function* packings(m, secs, w, wraps, force) {
  const room = { w, h: Infinity };
  for (const wrapAt of wraps) for (const cap of CAPS) {
    const needs = secs.map((sec) => need(m, sec, w, cap, wrapAt, force));
    if (needs.some((x) => !x)) continue;
    if (!force && m.leadW > w) return;
    needs.push({ w: m.leadW, h: m.leadH + m.leadTop, lead: true });     // the lead's office (and its sign) takes a place in the last row
    // pods (two rows facing each other) when they fit, one-row sections only when that is what fits
    for (const flat of [false, true]) {
      const p = pack(m, needs, room, force, flat || force);
      if (!p) continue;
      let height = p.height;
      if (m.art && !force) {                       // the floor's door must not stand on a desk
        const last = p.rows[p.rows.length - 1], used = last.reduce((t, i) => t + p.needs[i].w + m.gap, -m.gap), secH = last.filter((i) => !p.needs[i].lead).map((i) => p.needs[i].h);
        if (secH.length && w - used + m.gap < doorGapW(m)) height += Math.max(0, doorRise(m) - (Math.max(...last.map((i) => p.needs[i].h)) - Math.max(...secH)));
      }
      yield { needs: p.needs, rows: p.rows, height };
    }
    if (force) break;
  }
  if (m.art && !force) for (const wrapAt of wraps) for (const cap of CAPS) {
    const needs = secs.map((sec) => need(m, sec, w, cap, wrapAt, false)), lead = { w: m.leadW, h: m.leadH + m.leadTop, lead: true };
    const p = needs.every(Boolean) && packBeside(m, needs, room, lead);
    if (p) yield { ...p, needs: [...p.needs, lead] };
  }
}
// The same floor is packed over and over while the best size is looked for, and again when somebody arrives on
// another floor: the packings found are kept (they depend on nothing but what is in the key).
const packed = new Map(), keyOf = new WeakMap(), PACKED_MAX = 4000;
function* remembered(m, secs, w, wraps) {
  let art = keyOf.get(m.art); if (!art) keyOf.set(m.art, art = artKey(m.art));
  const key = [m.z, m.narrow, m.spare, m.props, w, wraps, ...secs.map((s) => s.dept + ":" + s.label + ":" + s.agents.length), art].join("|");
  let p = packed.get(key);
  if (!p) { if (packed.size >= PACKED_MAX) packed.clear(); packed.set(key, p = { found: [], more: packings(m, secs, w, wraps, false) }); }
  for (let i = 0; ; i++) {
    if (i === p.found.length) { const n = p.more && p.more.next(); if (!n || n.done) { p.more = null; return; } p.found.push(n.value); }
    yield p.found[i];
  }
}

// Where each section goes: rows top to bottom, spare height shared between the rows (the rest by
// the door), spare width shared around the sections of a row
function placeFloor(m, plan, box) {
  const room = roomOf(m, box), slots = [];
  const R = plan.rows.length, L = plan.beside != null ? plan.needs[plan.needs.length - 1] : null;
  let spareH = Math.max(0, room.h - plan.height);
  const drop = m.art ? Math.min(spareH, 8 * m.z) : 0;           // the cabinet stands a little in front of the back wall
  spareH -= drop;
  let y = room.y + drop;
  if (L) slots[plan.needs.length - 1] = { x: room.x + room.w - L.w, y: room.y + room.h - L.h, w: L.w, h: L.h };
  plan.rows.forEach((row, k) => {
    const yk = y + Math.floor((spareH * k) / R);
    const used = row.reduce((t, i) => t + plan.needs[i].w, 0) + (row.length - 1) * m.gap, n = row.length;
    let spareW = Math.max(0, room.w - used);
    if (L && k >= plan.beside) spareW = Math.max(0, spareW - L.w - m.gap);      // beside the lead's office
    else if (L) spareW = Math.min(spareW, Math.max(0, Math.floor(((room.w - L.w - (used - plan.needs[row[n - 1]].w)) * (n + 1)) / n)));   // above it: no section starts over it
    let x = room.x;
    // the last row beside the lead's office keeps its spare width next to the office when the floor's door fits there
    const leadEnd = m.art && k === R - 1 && n > 1 && plan.needs[row[n - 1]].lead;
    const doorGap = m.art && k === R - 1 && (L || leadEnd) && spareW + m.gap >= doorGapW(m);
    row.forEach((i, j) => {
      const nd = plan.needs[i], xi = x + (doorGap ? (nd.lead ? spareW : 0) : Math.floor((spareW * (j + 1)) / (row.length + 1)));
      slots[i] = { x: xi, y: yk, w: nd.w, h: nd.h };
      x += nd.w + m.gap;
      if (doorGap && nd.lead) {                  // against the walkway, at the right
        slots[i].y = Math.max(yk, room.y + room.h - nd.h);
        plan.leadAt = { x: xi, y: slots[i].y + m.leadTop };
      }
    });
    y += Math.max(...row.map((i) => plan.needs[i].h)) + m.gapY;
  });
  return slots;
}

// Split the rect into a grid of floor cells with g columns. Column widths follow the weights
// (equal when none are given); every row of floors uses the same columns.
function cellsFor(n, r, g, weights) {
  const rows = Math.ceil(n / g), inner = r.w - (g - 1) * FLOOR_GAP, ch = (r.h - (rows - 1) * FLOOR_GAP) / rows;
  const wt = Array.from({ length: g }, (_, c) => (weights ? weights[c] : 1)), sum = wt.reduce((a, b) => a + b, 0);
  const xs = [0]; for (let c = 0; c < g; c++) xs.push(xs[c] + (inner * wt[c]) / sum);
  return Array.from({ length: n }, (_, i) => {
    const col = i % g, row = Math.floor(i / g);
    return { x: Math.round(r.x + xs[col] + col * FLOOR_GAP), y: Math.round(r.y + row * (ch + FLOOR_GAP)), w: Math.floor(xs[col + 1] - xs[col]), h: Math.floor(ch) };
  });
}
// Floor grids to try, squarest floors first (that order breaks ties), each with a penalty in px of
// desk for floors far from square. Grids with more than one column are also tried with columns as
// wide as their floors' signs need (busier floors wider), and two columns with a few fixed splits
// (SPLITS). The candidates depend only on the floors and their sections, not on who sits there.
function arrangements(groups, r, minW = 1) {
  const n = groups.length, out = [];
  const demand = groups.map((g) => g.sections.reduce((t, sec) => t + signW(sec.label), 0));
  for (let g = 1; g <= n; g++) {
    const rows = Math.ceil(n / g), cw = (r.w - (g - 1) * FLOOR_GAP) / g, ch = (r.h - (rows - 1) * FLOOR_GAP) / rows;
    if (cw < 1 || ch < 1) continue;
    const score = Math.abs(Math.log(cw / ch)) + (rows * g - n) * 0.01;
    out.push({ g, score, cells: cellsFor(n, r, g) });
    if (g > 1) {
      const wt = Array.from({ length: g }, (_, c) => { let m = 0; for (let i = c; i < n; i += g) m = Math.max(m, demand[i]); return Math.max(1, m); });
      if (wt.some((w) => w !== wt[0])) out.push({ g, score: score + 0.001, cells: cellsFor(n, r, g, wt) });
      // two columns: also a few fixed splits either way, for floors whose desks (not signs) differ
      if (g === 2) for (const k of SPLITS) out.push({ g, score: score + 0.002 + Math.abs(k - 0.5) * 0.01, cells: cellsFor(n, r, g, [k, 1 - k]) });
    }
  }
  const wide = out.filter((a) => a.g === 1 || a.cells.every((c) => c.w >= minW));
  return wide.sort((a, b) => a.score - b.score || a.g - b.g).map((a) => ({ cells: a.cells, pen: 4 * a.score }));
}
// The best desk, at least `from`, at which every floor fits in some arrangement. Best is the
// higher art scale first, then the larger desk less a few px for long thin floors; ties go to the
// earlier arrangement. Every size grows with the desk, so whether the floors fit only changes once
// as the desk grows: each arrangement's largest desk is found by bisection. Every choice inside is
// the first that fits in a fixed order, so the result is deterministic.
const tierOf = (s) => TIERS.filter((t) => s >= t).length;
const better = (a, b) => !b || a[0] > b[0] || (a[0] === b[0] && a[1] > b[1] + 1e-9);
// The scale searched: the desk edge s (old square desks), or with opts.art the zoom z (whole numbers;
// the art scale is z itself and every arrangement at the same z is as good, less its penalty)
function scaleOf(A, rect) {
  if (!A) return { art: null, lo: MIN_DESK, hi: MAX_DESK, tier: tierOf, size: (s) => s, mk: (s, n, sp) => plain(s, n, sp) };
  const hi = Math.max(1, Math.min(ZMAX, Math.floor(rect.w / A.cubicle.w), Math.floor(rect.h / A.cubicle.h)));
  const Z = (props, wall = true) => ({ art: A, lo: 1, hi, tier: (z) => z, size: () => 0, mk: (z, n, sp) => artMetrics(A, z, n, sp, props, wall), with: Z });
  return Z("full");
}
const ART_LADDER = [["full", true], ["full", false], ["none", true], ["none", false]];
function search(groups, rect, narrow, from, spare, Z) {
  let best = null;
  for (const { cells, pen } of arrangements(groups, rect, Z.art ? MIN_FLOOR : 1)) {
    const fits = (v) => {
      const m = Z.mk(v, narrow, spare), plans = [];
      for (let i = 0; i < groups.length; i++) { const p = planFloor(m, groups[i].sections, cells[i], WRAPS); if (!p) return null; plans.push(p); }
      return { m, plans };
    };
    let lo = from;
    while (lo <= Z.hi && best && !better([Z.tier(lo), Z.size(lo) - pen], best.key)) lo++;   // the least desk that would beat best
    if (lo > Z.hi) continue;
    let f = fits(lo);
    if (!f) continue;
    let a = lo, b = Z.hi + 1;                 // a fits, b does not
    while (b - a > 1) { const mid = (a + b) >> 1, g = fits(mid); if (g) { a = mid; f = g; } else b = mid; }
    best = { key: [Z.tier(a), Z.size(a) - pen], m: f.m, cells, plans: f.plans };
  }
  return best;
}
// The best fit with desks of at least `from`: signs at full width before narrower ones; a spare
// seat in every section (SPARES[0]) unless fewer spare seats reach 2x art (TIERS[0]) where those do
// not (only when lean), or nothing fits with them. null when nothing fits. With opts.art: the
// highest zoom any number of spare seats reaches, the most spare seats at that zoom.
function bestFit(groups, rect, from, lean = true, Z = scaleOf(null)) {
  if (Z.art) {
    for (const narrow of NARROW) {
      let best = null;
      // furniture columns and the whole wall first, then a cropped wall, then no furniture columns
      // (a whole zoom step beats all of them; this order breaks ties)
      for (const [props, wall] of ART_LADDER) for (const sp of SPARES) { const f = search(groups, rect, narrow, from, sp, Z.with(props, wall)); if (f && (!best || f.m.z > best.m.z)) best = f; }
      if (best) return best.m.wall ? best : raiseWall(best, Z);
    }
    return null;
  }
  const fit = bestFit0(groups, rect, from, lean, Z);
  if (!fit || !(SLACK < 1)) return fit;
  // a little smaller within the same art scale (workers and plates are drawn the same size), so a
  // new section or a full one has free floor to go to without repacking the floor
  const s = fit.m.s, lo = Math.max(from, TIERS[tierOf(s) - 1] || MIN_DESK), t = Math.max(lo, Math.floor(s * SLACK));
  if (t >= s) return fit;
  const m = plain(t, fit.m.narrow, fit.m.spare), plans = [];
  for (let i = 0; i < groups.length; i++) { const p = planFloor(m, groups[i].sections, fit.cells[i], WRAPS); if (!p) return fit; plans.push(p); }
  return { key: fit.key, m, cells: fit.cells, plans };
}
// A cropped back wall gets whatever height no floor needs, up to the whole wall sprite
function raiseWall(fit, Z) {
  const m = fit.m, full = Z.art.wall ? Z.art.wall.h * m.z + 4 : 0;
  const free = Math.min(...fit.plans.map((p, i) => roomOf(m, fit.cells[i]).h - p.height));
  m.head += Math.max(0, Math.min(full - m.head, Math.floor(free)));
  return fit;
}
function bestFit0(groups, rect, from, lean, Z) {
  for (const narrow of NARROW) {
    const fit = search(groups, rect, narrow, from, SPARES[0], Z);
    if (fit && tierOf(fit.m.s) >= 1) return fit;
    if (lean) for (const sp of SPARES.slice(1)) { const f = search(groups, rect, narrow, Math.max(from, TIERS[0]), sp, Z); if (f) return f; }
    if (fit) return fit;
    if (lean) for (const sp of SPARES.slice(1)) { const f = search(groups, rect, narrow, from, sp, Z); if (f) return f; }
  }
  return null;
}

const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Windows along the top wall, between the name plate (left) and the cabinet (right)
function windowsFor(floor, m) {
  const left = floor.plate.x + floor.plate.w + 12, right = floor.cabinet.x - Math.max(24, Math.round(m.s * 0.35)) - 10;
  const w = Math.max(24, Math.min(60, Math.round(m.s * 0.6))), sp = Math.round(w * 0.8), h = floor.wallTop - 6;
  const avail = right - left, n = Math.min(12, Math.floor((avail + sp) / (w + sp)));
  if (n < 1 || h < 6) return [];
  const x0 = Math.round(left + (avail - (n * w + (n - 1) * sp)) / 2);
  return Array.from({ length: n }, (_, i) => ({ x: x0 + i * (w + sp), y: floor.y + 3, w, h }));
}

// Plants, a water cooler, a printer and a sofa in free floor space: never on a section (or the lane
// around it), the aisle a worker walks up beside its section, the walkway above the door or the
// header band. x, y is the centre of a free size x size square.
const DECOR = ["plant", "water", "printer", "plant", "sofa", "plant", "plant", "plant", "plant", "plant"];
function decorFor(floor, m) {
  const base = Math.max(22, Math.min(56, Math.round(m.s * 0.55))), edge = Math.max(m.fp, 12);
  const area = { x: floor.x + edge, y: floor.y + m.head + 4, w: floor.w - 2 * edge, h: floor.h - m.head - 4 - m.foot - 6 };
  const blocked = [];
  const lane = Math.max(6, Math.round(m.gap / 3));
  for (const sec of floor.sections) {
    blocked.push({ x: sec.x - lane, y: sec.y - lane, w: sec.w + 2 * lane, h: sec.h + 2 * lane });
    blocked.push(aisleOf(m, floor, sec));   // aisle up the left side
  }
  // the lead's office with its back glass and LEAD sign above it
  if (floor.lead) blocked.push({ x: floor.lead.x - lane, y: floor.lead.y - m.leadTop - lane, w: floor.lead.w + 2 * lane, h: floor.lead.h + m.leadTop + 2 * lane + m.foot });
  if (m.art) blocked.push(doorBox(m, floor, floor.door.x));
  // with opts.art: the sprite at zoom, in an even square as big as its larger side
  const spr = (type) => (m.art && m.art.props[type]) || null;
  const sizeOf = (type) => { const p = spr(type); return p ? 2 * Math.ceil((Math.max(p.w, p.h) * m.z) / 2) : 2 * Math.round((base * (type === "sofa" ? 1.6 : type === "printer" ? 1.2 : 1)) / 2); };   // even: its centre is a whole px
  const step = Math.max(6, Math.round(base / 3)), placed = [];
  const cap = Math.min(DECOR.length, 2 + floor.sections.length);
  for (const type of DECOR) {
    if (placed.length >= cap) break;
    const size = sizeOf(type);
    let best = null, bestScore = -Infinity;
    for (let y = area.y; y + size <= area.y + area.h; y += step) for (let x = area.x; x + size <= area.x + area.w; x += step) {
      const box = { x, y, w: size, h: size };
      if (blocked.some((b) => hit(box, b))) continue;
      const cx = x + size / 2, cy = y + size / 2;
      let near = 8 * base;
      for (const p of placed) near = Math.min(near, Math.hypot(cx - p.x, cy - p.y) - (size + p.size) / 2);
      if (near < base * 1.2) continue;
      const wall = Math.min(x - area.x, area.x + area.w - x - size, y - area.y, area.y + area.h - y - size) <= step;
      const score = near + (wall ? base * 2 : 0);
      if (score > bestScore + 1e-9) { bestScore = score; best = { type, x: Math.round(cx), y: Math.round(cy), size }; }
    }
    const p = spr(type);
    if (best && p) {   // the sprite stands bottom-centred in its square; anchor: its origin, where it is drawn from
      const w = p.w * m.z, h = p.h * m.z, left = best.x - Math.floor(w / 2), top = best.y + size / 2 - h;
      Object.assign(best, { w, h, anchor: { x: left + p.ax * m.z, y: top + p.ay * m.z } });
    }
    if (best) placed.push(best);
  }
  return placed;
}

// Sections are told apart by their floor and furniture, not by painted colour
const FLOORING = { research: "wood", docs: "wood", review: "carpet", frontend: "carpet", backend: "tile", data: "tile", security: "tile", qa: "tile", ops: "concrete", general: "carpet" };
const PROP = { research: "bookshelf", docs: "bookshelf", frontend: "moodboard", backend: "rack", data: "chartboard", security: "locker", qa: "whiteboard", review: "longtable", ops: "shelving", general: "plant" };

// A section's furniture, in the column need() keeps free at the right of its desks (past where any
// end-of-row name plate can reach): the department's piece against the back, a plant below it
// when the column is tall enough
function propsFor(m, sec, colX, y0, colH) {
  if (m.art) return artProps(m, sec, colX, y0, colH);
  const x1 = sec.x + sec.w - m.pad, pw = Math.min(x1 - colX, Math.round(m.s * 0.6));
  if (pw < 8 || colH < 8) return [];
  const px = x1 - pw, mainH = Math.min(colH, Math.round(m.s * 1.2));
  const props = [{ type: PROP[sec.dept] || "plant", x: px, y: y0, w: pw, h: mainH }];
  const ps = Math.min(pw, Math.max(14, Math.round(m.s * 0.42)));
  if (colH - mainH - 8 >= ps) props.push({ type: "plant", x: px + Math.floor((pw - ps) / 2), y: y0 + colH - ps, w: ps, h: ps });
  return props;
}

// With opts.art: the sprites at zoom, right-aligned in the column. The department's piece stands
// with its foot level with the first row's (taller ones reach up toward the sign band, never into
// it); a plant at the foot of the column when there is room under it.
function artProps(m, sec, colX, y0, colH) {
  const P = m.art.props, z = m.z, x1 = sec.x + sec.w - m.pad, out = [];
  const one = (type, x, y, p) => ({ type, x, y, w: p.w * z, h: p.h * z, anchor: { x: x + p.ax * z, y: y + p.ay * z } });
  const main = P[PROP[sec.dept] || "plant"], top = sec.y + (sec.band || 0);
  let bottom = y0;
  if (main && (m.props !== "none" || x1 - colX >= main.w * z)) {
    const w = main.w * z, h = main.h * z, y = Math.max(top, y0 + m.dh - h);
    out.push(one(PROP[sec.dept] || "plant", x1 - w, y, main)); bottom = y + h;
  }
  const pl = P.plant;
  if (pl && main !== pl && x1 - colX >= pl.w * z && y0 + colH - bottom - 8 >= pl.h * z) out.push(one("plant", x1 - pl.w * z, y0 + colH - pl.h * z, pl));
  return out;
}

// The walking aisle up the left side of a section, from the walkway to the section
function aisleOf(m, floor, sec) {
  const ax = Math.min(Math.max(16, m.s * 0.5), sec.x - floor.x) + 6;
  return { x: sec.x - ax, y: sec.y, w: ax, h: floor.y + floor.h - sec.y };
}

// Where the lead's office, with its sign above it (leadTop), can go on the line along the walkway
// (no higher than minY): clear of the sections, the lanes round them and their aisles, as near the
// middle of the floor as that allows. { x, y } of the top of its sign, or null when that line is full.
function leadSpot(m, floor, secs, minY) {
  const room = roomOf(m, floor), w = m.leadW, h = m.leadH + m.leadTop, mid = Math.round(floor.x + floor.w / 2);
  const y = Math.max(minY, room.y + room.h - h), lane = Math.max(6, Math.round(m.gap / 3));
  const blocked = [];
  for (const sec of secs) blocked.push({ x: sec.x - lane, y: sec.y - lane, w: sec.w + 2 * lane, h: sec.h + 2 * lane }, aisleOf(m, floor, sec));
  let x = null, best = Infinity;
  for (let cx = room.x; cx + w <= room.x + room.w; cx += 2) {
    if (blocked.some((b) => hit({ x: cx, y, w, h }, b))) continue;
    const d = Math.abs(cx + w / 2 - mid);
    if (d < best) { best = d; x = cx; }
  }
  return x == null ? null : { x, y };
}

// The lead's glass office: against the walkway by the door, as near the door as the sections and
// their aisles allow. pack() kept a place for it in the last row (slot), used when nothing nearer
// the door is free. at: a fixed { x, y } (where it was before, see stickyFloor).
function leadFor(m, floor, slot, id, at) {
  const s = m.s, w = m.leadW, h = m.leadH;
  let x, y1;
  if (at) ({ x, y: y1 } = at);                                    // kept where it was (opts.prev)
  else {
    const p = leadSpot(m, floor, floor.sections, slot.y) || slot;
    x = p.x; y1 = p.y + m.leadTop;                                // below its sign
  }
  if (m.art) return artLead(m, floor, id, x, y1);
  const desk = { x: x + Math.round((w - s) / 2), y: y1 + Math.max(10, Math.round(s * 0.3)), w: s, h: s };
  return {
    id: id == null ? null : id, x, y: y1, w, h,
    seatX: Math.round(desk.x + s / 2), seatY: Math.round(desk.y + s * 0.3), facing: "down",
    desk,                                                                 // the one desk, a top-row desk facing down
    plate: { x: x + 6, y: desk.y + s + 2, w: w - 12, h: Math.min(m.plateH, y1 + h - (desk.y + s + 2) - 2) },   // the "LEAD" plate
    door: { x: Math.round(x + w / 2), y: y1 + h },                        // its glass door, on the walkway
  };
}

// With opts.art: a glass box of whole glass_wall pieces (lead.tile each, lead.tiles across), its back
// glass rising lead.wallH above y (kept free: leadTop), the front glass the same above y + h. The lead
// desk's origin is desk.anchor, the lead sits at seatX/seatY facing down, the LEAD plate under the
// desk, the door in the front glass piece nearest the middle of the floor.
function artLead(m, floor, id, x, y1) {
  const L = m.art.lead, z = m.z, w = m.leadW, h = m.leadH, tile = L.tile * z, tiles = Math.max(1, Math.round(w / tile));
  const anchor = { x: Math.round(x + L.deskAx * z), y: Math.round(y1 + L.deskAy * z) };
  const seatX = Math.round(anchor.x + L.seat[0] * z), seatY = Math.round(anchor.y + L.seat[1] * z);
  const front = anchor.y + Math.round(L.front * z);
  const plateY = front + 2, plate = { x: x + 6, y: plateY, w: w - 12, h: Math.max(0, Math.min(m.plateH, y1 + h - plateY - 2)) };
  const desk = { id: id == null ? null : id, x: x + Math.round(w * 0.1), y: y1, w: w - 2 * Math.round(w * 0.1), h: front - y1, seatX, seatY, facing: "down", zoom: z, anchor, lead: true };
  const mid = floor.x + floor.w / 2, k = x + w / 2 > mid ? Math.floor((tiles - 1) / 2) : Math.ceil((tiles - 1) / 2);
  return {
    id: id == null ? null : id, x, y: y1, w, h, seatX, seatY, facing: "down", desk, plate,
    door: { x: Math.round(x + (k + 0.5) * tile), y: y1 + h }, doorTile: k,
    tile, tiles, wallH: L.top * z, zoom: z,
  };
}

const sameSign = (p, sec) => Array.isArray(p.signLines) && p.signLines.join(" ") === sec.label;   // a renamed section gets a new sign

// Sticky placement (opts.prev): the floor as it was at the same desk size, changed as little as
// possible. Each section that is still there keeps its box while it still seats everyone (spare
// seats used up, or left over after departures, change nothing); one that outgrew it grows in place
// when that is free, else moves to the first free spot (top to bottom, left to right); a new section
// takes the first free spot. The lead's office stays put while it is clear. secs may include
// emptied-out departments (no agents), which keep their room. null when something has no place.
function stickyFloor(m, secs, box, pf) {
  const room = roomOf(m, box), lane = Math.max(6, Math.round(m.gap / 3));
  const prevOf = new Map((pf.sections || []).map((p) => [p.dept, p]));
  const placed = [], needs = [], slots = [];
  let lead = null;
  const inRoom = (b) => b.x >= room.x && b.y >= room.y && b.x + b.w <= room.x + room.w && b.y + b.h <= room.y + room.h;
  const clearOf = (b, p) => !hit({ x: b.x - m.gap, y: b.y - m.gapY, w: b.w + 2 * m.gap, h: b.h + 2 * m.gapY }, p);
  const leadOk = (b) => !lead || (!hit({ x: b.x - lane, y: b.y - lane, w: b.w + 2 * lane, h: b.h + 2 * lane }, lead) && !hit(aisleOf(m, box, b), lead));
  const free = (b) => inRoom(b) && placed.every((p) => clearOf(b, p)) && leadOk(b);
  const door = m.art && pf.door ? doorBox(m, box, pf.door.x) : null, freeNew = (b) => free(b) && !(door && hit(b, door));   // nobody new in front of the door
  const put = (j, nd, x, y) => { needs[j] = nd; slots[j] = { x, y, w: nd.w, h: nd.h }; placed.push(slots[j]); };
  const ladder = (sec) => { const out = []; for (const wrapAt of WRAPS) for (const cap of CAPS) { const nd = need(m, sec, room.w, cap, wrapAt, false); if (nd) { out.push(nd); if (nd.flat) out.push(nd.flat); } } return out; };
  // 1. sections that keep their shape, where they were
  secs.forEach((sec, j) => {
    const p = prevOf.get(sec.dept);
    if (!p || !(p.cols * p.rows >= sec.agents.length) || !sameSign(p, sec)) return;
    const nd = shapeOf(m, p.cols, p.rows, p.signLines, sec.dept);
    if (nd.w === p.w && nd.h === p.h && free({ x: p.x, y: p.y, w: nd.w, h: nd.h })) put(j, nd, p.x, p.y);
  });
  // 2. the lead's office, where it was, while no section is on it (the sections placed so far are
  // where they were, so their aisles are as they were: the lead may keep a spot pack() gave it
  // beside one, see leadFor)
  const L = pf.lead;
  if (L && L.w === m.leadW && L.h === m.leadH) {
    const b = { x: L.x, y: L.y - m.leadTop, w: L.w, h: L.h + m.leadTop };     // with its sign
    if (inRoom(b) && placed.every((p) => !hit({ x: p.x - lane, y: p.y - lane, w: p.w + 2 * lane, h: p.h + 2 * lane }, b))) lead = b;
  }
  // 3. sections that outgrew their box: grow in place when free
  secs.forEach((sec, j) => {
    const p = prevOf.get(sec.dept);
    if (needs[j] || !p) return;
    const nd = ladder(sec).find((n) => freeNew({ x: p.x, y: p.y, w: n.w, h: n.h }));
    if (nd) put(j, nd, p.x, p.y);
  });
  // 4. the rest (new, or no room where they were): the first free spot
  for (let j = 0; j < secs.length; j++) {
    if (needs[j]) continue;
    let done = false;
    for (const nd of ladder(secs[j])) { const at = freeSpot(m, room, placed, lead, nd, freeNew); if (at) { put(j, nd, at.x, at.y); done = true; break; } }
    if (!done) return null;
  }
  // 5. a lead's office that had to move: on the walkway line, else any free spot clear of the aisles
  if (!lead) {
    const secBoxes = slots.slice(0, secs.length);
    const at = leadSpot(m, box, secBoxes, room.y) || freeSpot(m, room, placed, null, { w: m.leadW, h: m.leadH + m.leadTop }, (b) => inRoom(b) &&
      secBoxes.every((p) => !hit({ x: p.x - lane, y: p.y - lane, w: p.w + 2 * lane, h: p.h + 2 * lane }, b) && !hit(aisleOf(m, box, p), b)), true);
    if (!at) return null;
    lead = { x: at.x, y: at.y, w: m.leadW, h: m.leadH + m.leadTop };
  }
  needs.push({ w: m.leadW, h: m.leadH + m.leadTop, lead: true });
  slots.push({ x: lead.x, y: lead.y, w: lead.w, h: lead.h });
  return { needs, slots, secs, leadAt: { x: lead.x, y: lead.y + m.leadTop }, placed: "kept" };
}
// Candidate corners for a w x h box: the room's edges and a gap away from every placed box; the
// first (top to bottom, then left to right; bottom up when low) for which ok() holds
function freeSpot(m, room, placed, lead, nd, ok, low = false) {
  const all = lead ? [...placed, lead] : placed;
  const xs = new Set([room.x, room.x + room.w - nd.w]), ys = new Set([room.y, room.y + room.h - nd.h]);
  for (const p of all) {
    xs.add(p.x); xs.add(p.x + p.w + m.gap); xs.add(p.x - m.gap - nd.w);
    ys.add(p.y); ys.add(p.y + p.h + m.gapY); ys.add(p.y - m.gapY - nd.h);
  }
  const X = [...xs].sort((a, b) => a - b), Y = [...ys].sort((a, b) => (low ? b - a : a - b));
  for (const y of Y) for (const x of X) if (ok({ x, y, w: nd.w, h: nd.h })) return { x, y };
  return null;
}

// Seat numbers for a section's agents (in born order): prevSeat(a) is the seat a had (or
// undefined); kept seats first, then the rest take the lowest free seats
function seatsFor(agents, cap, prevSeat) {
  const out = new Array(agents.length), taken = new Set();
  if (prevSeat) agents.forEach((a, i) => { const k = prevSeat(a); if (Number.isInteger(k) && k >= 0 && k < cap && !taken.has(k)) { out[i] = k; taken.add(k); } });
  let next = 0;
  agents.forEach((a, i) => { if (out[i] != null) return; while (taken.has(next)) next++; out[i] = next; taken.add(next); });
  return out;
}

const doorBox = (m, floor, x) => ({ x: x - (DOOR.w * m.z) / 2, y: floor.y + floor.h - DOOR.h * m.z, w: DOOR.w * m.z, h: DOOR.h * m.z });
// The floor's door: in the near wall right beside the lead's office, on the side towards the middle
// of the floor (the other side when there is no room), so a worker reporting in passes the lead on
// the way out. Its gap is 24 art px wide (sprites.drawDoor), its jambs 2 more each side.
function doorBeside(m, floor) {
  const k = Math.max(1, Math.round(m.s / 40)), half = (m.art ? Math.round(m.art.lead.tile / 2) * m.z : 14 * k) + 2, L = floor.lead;
  const lo = floor.x + 3 * k + half + 2, hi = floor.x + floor.w - 3 * k - half - 2;
  const left = L.x - half - 4, right = L.x + L.w + half + 4, mid = floor.x + floor.w / 2;
  const tries = L.x + L.w / 2 > mid ? [left, right] : [right, left];
  if (m.art) {
    // the door sprite stands well into the floor: keep it off the cubicles and furniture, beside the
    // lead's office when that is free, else where it covers the least of them
    // (a whole section inside its padding: an empty seat there may be taken later)
    const inner = floor.sections.map((s) => ({ x: s.x + m.pad, y: s.y, w: s.w - 2 * m.pad, h: s.h - m.pad })), cover = (x) => {
      const b = doorBox(m, floor, x); let t = hit(b, L) ? 1e6 : 0;
      for (const o of inner) t += Math.max(0, Math.min(b.x + b.w, o.x + o.w) - Math.max(b.x, o.x)) * Math.max(0, Math.min(b.y + b.h, o.y + o.h) - Math.max(b.y, o.y));
      return t;
    };
    let best = null, score = Infinity;
    const all = tries.filter((x) => x >= lo && x <= hi);
    for (let x = lo; x <= hi; x += 4) all.push(x);
    for (const x of all) { const s = cover(x) + (Math.abs(x - L.x - L.w / 2) - L.w / 2) * 0.5 * m.z; if (s < score - 1e-9) { score = s; best = x; } }
    if (best != null) return Math.round(best);
  }
  for (const x of tries) if (x >= lo && x <= hi) return Math.round(x);
  return Math.round(Math.min(hi, Math.max(lo, mid)));
}

// The office laid out from prev at prev's desk size, or null: prev must be for the same rect, focus
// and projects (the floors keep prev's order and cells), and not a forced one. Each floor: kept
// with its emptied rooms, else kept without them, else rowFloor, else packed afresh in its cell.
function sticky(groups, rect, focus, prev, A, K) {
  if (!prev || !prev.desk || prev.forced || !prev.rect || !Array.isArray(prev.floors)) return null;
  // the same art (or none) as last time: a change of art lays out afresh
  if ((prev.artKey || "") !== artKey(A) || (A && !(Number.isInteger(prev.zoom) && prev.zoom >= 1))) return null;
  const r = prev.rect;
  if (r.x !== rect.x || r.y !== rect.y || r.w !== rect.w || r.h !== rect.h || (prev.focus == null ? null : prev.focus) !== focus) return null;
  if (prev.floors.length !== groups.length || prev.floors.some((f, i) => !groups.some((g) => g.project === f.project))) return null;
  groups = [...groups].sort((a, b) => prev.floors.findIndex((f) => f.project === a.project) - prev.floors.findIndex((f) => f.project === b.project));   // floors keep their order
  const narrow = prev.narrow == null ? 1 : prev.narrow, spare = prev.spare == null ? 0 : prev.spare;
  const m = A ? artMetrics(A, prev.zoom, narrow, spare, prev.props, prev.wall !== false) : plain(prev.desk, narrow, spare);
  if (A && prev.floors[0].head > 0) m.head = prev.floors[0].head;       // a wall raised into spare height (raiseWall) stays
  const cells = prev.floors.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h })), plans = [];
  for (let i = 0; i < groups.length; i++) {
    const secs = groups[i].sections, pf = prev.floors[i], box = cells[i];
    // a department that has emptied out keeps its room (no desks taken) while it is in nobody's way
    const here = new Set(secs.map((x) => x.dept));
    const ghosts = (pf.sections || []).filter((x) => !here.has(x.dept) && K.info[x.dept]).map((x) => ({ dept: x.dept, label: K.info[x.dept].label, agents: [] }));
    const withGhosts = ghosts.length ? [...secs, ...ghosts].sort((a, b) => K.order.indexOf(a.dept) - K.order.indexOf(b.dept)) : null;
    let p = (withGhosts && stickyFloor(m, withGhosts, box, pf)) || stickyFloor(m, secs, box, pf) || rowFloor(m, secs, box, pf);
    if (!p) { const q = planFloor(m, secs, box, WRAPS); if (q) { const at = placeFloor(m, q, box); p = { ...q, slots: at }; } }
    if (!p) return null;
    plans.push(p);
  }
  return { m, cells, plans, groups };
}
// When a floor's sections cannot all stay put: the rows they were in (top to bottom, each left to
// right), a section that is new (or outgrew its place) added to the first row with room for it, else
// a new row above the lead's; the rows are then spread out as placeFloor does. Sections shift
// along their row but none changes rows. null when that does not fit.
function rowFloor(m, secs, box, pf) {
  const room = roomOf(m, box), prevOf = new Map((pf.sections || []).map((p) => [p.dept, p]));
  const needs = secs.map((sec) => {
    const p = prevOf.get(sec.dept);
    if (p && p.cols * p.rows >= sec.agents.length && sameSign(p, sec)) return shapeOf(m, p.cols, p.rows, p.signLines, sec.dept);
    for (const wrapAt of WRAPS) for (const cap of CAPS) { const nd = need(m, sec, room.w, cap, wrapAt, false); if (nd) return nd; }
    return null;
  });
  if (needs.some((x) => !x) || m.leadW > room.w) return null;
  const L = secs.length;
  needs.push({ w: m.leadW, h: m.leadH + m.leadTop, lead: true });
  // the old rows: each item joins the row whose top band it starts in
  const old = secs.map((sec, j) => ({ j, p: prevOf.get(sec.dept) })).filter((o) => o.p).map((o) => ({ j: o.j, x: o.p.x, y: o.p.y, h: o.p.h }));
  if (pf.lead) old.push({ j: L, x: pf.lead.x, y: pf.lead.y - m.leadTop, h: pf.lead.h + m.leadTop });
  old.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const o of old) { const r = rows.find((r) => o.y >= r.y && o.y < r.y + r.h); if (r) r.items.push(o); else rows.push({ y: o.y, h: o.h, items: [o] }); }
  const lists = rows.map((r) => r.items.sort((a, b) => a.x - b.x).map((o) => o.j));
  if (!pf.lead) lists.push([L]);
  const widthOf = (list) => list.reduce((t, k) => t + needs[k].w, 0) + (list.length - 1) * m.gap;
  for (let j = 0; j < L; j++) {
    if (lists.some((l) => l.includes(j))) continue;
    let row = lists.find((l) => widthOf(l) + m.gap + needs[j].w <= room.w);
    if (!row) { const at = Math.max(0, lists.findIndex((l) => l.includes(L))); lists.splice(at, 0, (row = [])); }
    row.push(j);
  }
  const used = lists.filter((l) => l.length);
  if (used.some((l) => widthOf(l) > room.w)) return null;
  const height = used.reduce((t, l) => t + Math.max(...l.map((k) => needs[k].h)), 0) + (used.length - 1) * m.gapY;
  if (height > room.h) return null;
  const plan = { needs, rows: used, height }, slots = placeFloor(m, plan, box), secBoxes = slots.slice(0, L);
  // the lead's office must still get a place clear of every aisle
  const ls = slots[L], clear = secBoxes.every((p) => !hit(aisleOf(m, box, p), ls));
  if (!leadSpot(m, box, secBoxes, ls.y) && !clear) return null;
  return { ...plan, slots, placed: "rows" };
}

// layFloors(agents, rect, opts): the floors
//   opts.focus: a project name. Lays out only that project's floor, filling the whole rect (a
//   zoomed view of one floor). An unknown project lays out every floor, as without opts.
//   opts.prev: the office this returned last time (pass it on every relayout). With the same rect,
//   focus and projects, the desk size holds, the floors keep their order and places, every floor
//   keeps its sections where they were (stickyFloor) and every agent its seat, so arrivals and
//   departures do not reshuffle anything. A department whose last agent left keeps its room (a
//   section with no desks) while it is in nobody's way. A floor with no room for a change has its
//   sections shifted along their rows (rowFloor), else is packed afresh at the same desk size; the
//   other floors stay put. The desks grow (everything repacked) only to reach 2x art or by GROW x,
//   and shrink only when a floor cannot hold its people at the desk size. Without prev (or after
//   a resize or focus change) the result is the fresh layout.
//   opts.art: the Blender art's sizes (artFromFurniture(furniture.json); null or absent: square
//   desks as before). Desk cells are cubicle.w x cubicle.h times a whole-number zoom, cubicles in
//   a row and the two rows of a pod abut, pods an aisle apart; the zoom is the largest at which
//   everything fits (furniture columns and the whole wall in the header first, then without), and
//   with opts.prev it only steps up a whole zoom. The lead's office, props and decor are their
//   sprites at the zoom. Adds office.zoom, deskW, deskH, art, props ("full" | "none"), wall; each
//   desk gets zoom and anchor (the cub_shell origin); the lead gets tile, tiles, wallH, doorTile
//   and desk.anchor; props and decor anchor, w, h.
// Returns { desk, deskW, deskH, zoom, aisle, plateH, focus, floors, byId, rect, narrow, spare, forced, sticky }. desk:
// the desk edge; aisle: the gap between pod rows; plateH: the name plate height the aisles are
// sized for (an 18px bold name fits); rect, narrow, spare, forced: what opts.prev needs from it;
// sticky: true when it was laid out from opts.prev.
// Each floor has lead: { id, x, y, w, h, seatX, seatY, facing, desk, plate, door } (id null when no
// agent names a lead) and placed ("kept" | "rows" | "packed"); each section has floor ("wood" |
// "carpet" | "tile" | "concrete"), props: [{ type, x, y, w, h }], cols x rows = seats (some empty:
// a spare seat, or one left by a departure; a vacant room has no desks); each desk has seat (its
// index in the section's seat order). Sections of one row of desks (rows 1) all face down.
function layFloors(agents, rect, opts, K) {
  const office = { desk: 0, floors: [], byId: {} }, opened = (opts && opts.floors) || [];
  if (!rect || !(rect.w >= 60) || !(agents.length || K.own.length || opened.length)) return office;      // (a hidden window is 0 wide)

  // Group into projects (by earliest agent) and departments (in DEPT_ORDER)
  const projects = new Map();
  for (const a of [...agents].sort(byBorn)) {
    const p = a.project || "Office";
    if (!projects.has(p)) projects.set(p, new Map());
    const depts = projects.get(p), d = K.info[a.dept] ? a.dept : "general";
    if (!depts.has(d)) depts.set(d, []);
    depts.get(d).push(a);
  }
  // The user's own sections are there with nobody in too: on their project's floor, or on every floor
  for (const s of K.own) if (s.project && !projects.has(s.project)) projects.set(s.project, new Map());
  for (const p of opened) if (!projects.has(p)) projects.set(p, new Map());   // floors opened from the page, with nobody in too
  if (!projects.size) projects.set("Office", new Map());
  for (const s of K.own) for (const [p, depts] of projects) if ((!s.project || s.project === p) && !depts.has(s.id)) depts.set(s.id, []);
  for (const depts of projects.values()) if (!depts.size) depts.set("general", []);   // an empty floor: one room with a desk to hire for
  // A floor's lead: the lead most of its agents report to (ties: the first to arrive)
  const leadOf = (depts) => {
    const n = new Map();
    for (const a of [...depts.values()].flat().sort(byBorn)) if (a.lead != null && a.lead !== "") n.set(a.lead, (n.get(a.lead) || 0) + 1);
    let id = null, k = 0;
    for (const [l, c] of n) if (c > k) { id = l; k = c; }
    return id;
  };
  let groups = [...projects].map(([project, depts]) => ({
    project, lead: leadOf(depts), sections: K.order.filter((d) => depts.has(d)).map((dept) => ({ dept, label: K.info[dept].label, agents: depts.get(dept) })),
  }));
  const focus = opts && opts.focus != null && groups.some((g) => g.project === opts.focus) ? opts.focus : null;
  if (focus != null) groups = groups.filter((g) => g.project === focus);

  // The best desk (see bestFit). Only when nothing fits even at the smallest desk may sections get
  // narrower than their signs (which then shrink and ellipsize). With opts.prev the floors stay as
  // they were unless the fresh layout reaches 2x art from below it, or GROW x the desk.
  // With opts.art the scale is a whole-number zoom of the cubicle: the desks grow only a whole zoom
  // step, and nothing smaller than zoom 1 exists (too crowded is the forced layout below).
  const prev = opts && opts.prev, A = artOf(opts && opts.art), Z = scaleOf(A, rect);
  let fit = null, kept = sticky(groups, rect, focus, prev, A, K), room = opts.growIn || rect;   // growIn: the taller rect the desks may grow in
  if (kept && A) {
    if (kept.m.z < scaleOf(A, room).hi && (fit = bestFit(groups, room, kept.m.z + 1, true, scaleOf(A, room)))) kept = null;
  } else if (kept) {
    const d = kept.m.s, up = Math.min(d < TIERS[0] ? TIERS[0] : Infinity, Math.ceil(d * GROW - 1e-9));
    if (up <= MAX_DESK && (fit = bestFit(groups, room, up, d < TIERS[0], Z))) kept = null;
  } else fit = bestFit(groups, rect, Z.lo, true, Z);
  let m, cells, plans, forced = false;
  if (kept) ({ m, cells, plans, groups } = kept);
  else if (fit) ({ m, cells, plans } = fit);
  else {
    // too crowded for the rect: smallest desks, and floors grow to hold their sections, later rows
    // of floors moving down
    forced = true;
    m = A ? artMetrics(A, 1, 0, 0, "none", false) : plain(MIN_DESK, 0, 0); cells = (arrangements(groups, rect, A ? MIN_FLOOR : 1)[0] || {}).cells || cellsFor(groups.length, rect, 1);
    plans = groups.map((g, i) => planFloor(m, g.sections, cells[i], [0], true));
    const tall = cells.map((c, i) => Math.max(c.h, m.head + m.foot + plans[i].height));
    let y = rect.y;
    for (const row of [...new Set(cells.map((c) => c.y))]) {
      const ids = cells.map((c, i) => i).filter((i) => cells[i].y === row), h = Math.max(...ids.map((i) => tall[i]));
      for (const i of ids) cells[i] = { ...cells[i], y, h };
      y += h + FLOOR_GAP;
    }
  }
  if (!kept) plans = plans.map((p, i) => { const slots = placeFloor(m, p, cells[i]); return { ...p, slots }; });
  // zoom: the Blender art's whole-number zoom; 0 without opts.art (square desks: the old pixel art)
  const s = m.s, dw = m.dw, dh = m.dh, z = A ? m.z : 0, cub = A && A.cubicle;
  // desk: the edge the sizes scale with (with opts.art 40 x zoom, so artScale(desk) is the zoom);
  // deskW x deskH: the desk cells (square without opts.art)
  Object.assign(office, { desk: s, deskW: dw, deskH: dh, zoom: z, art: A, artKey: artKey(A), props: m.props, wall: !!m.wall, aisle: m.aisle, plateH: m.plateH, focus, rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h }, narrow: m.narrow, spare: m.spare, forced, sticky: !!kept });

  groups.forEach((g, i) => {
    const box = cells[i], plan = plans[i], slots = plan.slots;
    const wallTop = Math.max(16, Math.round(m.head * 0.45));
    const floor = {
      project: g.project, x: box.x, y: box.y, w: box.w, h: box.h,
      door: { x: Math.round(box.x + box.w / 2), y: box.y + box.h },          // middle of the bottom wall
      cabinet: { x: Math.round(box.x + box.w - m.fp - s * 0.3), y: Math.round(box.y + m.head / 2) },  // top right corner, above the desks
      wallTop,                                                                 // top wall thickness, windows sit in it
      head: m.head,                                                            // header band height: no desks or decor in it
      walkY: box.y + box.h - Math.round(m.foot / 2),                           // middle of the walkway above the door wall
      sections: [],
      placed: plan.placed || "packed",                                         // with opts.prev: "kept" (sections stayed put), "rows" (shifted along their rows); else "packed"
    };
    // Where the project name plate goes: the top left of the header band
    floor.plate = { x: box.x + m.fp, y: box.y + 4, w: Math.max(60, Math.min(320, Math.round(box.w * 0.36), floor.cabinet.x - box.x - m.fp - 60)), h: m.head - 8 };

    const secs = plan.secs || g.sections;      // with opts.prev: may hold emptied-out rooms too
    secs.forEach((sg, j) => {
      const sl = slots[j], nd = plan.needs[j], info = K.info[sg.dept], { c, r } = nd;
      const section = {
        dept: sg.dept, project: g.project, label: info.label, color: info.color, ...(info.custom ? { custom: true, icon: info.icon } : {}), x: sl.x, y: sl.y, w: sl.w, h: sl.h,
        band: nd.band,             // sign band height at the top of the box
        signLines: nd.lines,       // the sign text: one line, or two when it wraps
        cols: c, rows: r, seats: c * r,
        desks: [],
        sign: { x: sl.x, y: sl.y, w: sl.w, h: nd.band },
      };
      section.lamp = { x: Math.round(sl.x + sl.w / 2), y: Math.round(sl.y + sl.h / 2) };
      // desks from the left (the walking aisle side), the furniture column at the right edge
      const dx = sl.x + m.pad, y0 = sl.y + nd.band + m.padT;
      const F = Math.floor(r / 2), inPods = 2 * c * F;
      // Pods: two rows facing each other across a low partition; seats fill in facing pairs, then
      // the last single row (when r is odd) left to right, everyone facing the same way
      // seats: in born order; laid out from opts.prev, everyone keeps the seat they had and
      // newcomers take the first free ones (so a departure leaves an empty desk, nobody shifts up)
      const seatOf = seatsFor(sg.agents, c * r, kept ? (a) => { const o = prev.byId && prev.byId[a.id]; return o && o.floor && o.floor.project === g.project && o.section && o.section.dept === sg.dept && o.desk ? o.desk.seat : undefined; } : null);
      const deskAt = (id, k) => {
        const half = k >= inPods, pod = half ? F : Math.floor(k / (2 * c)), q = k % (2 * c);
        const col = half ? k - inPods : Math.floor(q / 2), top = half || q % 2 === 0;
        const x = dx + col * dw, y = y0 + pod * (2 * dh + m.aisle) + (top ? 0 : dh);
        let desk;
        if (cub) {
          // the cubicle's origin (cub_shell, desk_down / desk_up and the chairs are drawn from it) and
          // the seat from desk_down / desk_up points.seat
          const anchor = { x: x + Math.round(cub.ax * z), y: y + Math.round(cub.ay * z) }, sp = top ? cub.seatDown : cub.seatUp;
          desk = { id, seat: k, x, y, w: dw, h: dh, seatX: Math.round(anchor.x + sp[0] * z), seatY: Math.round(anchor.y + sp[1] * z), facing: top ? "down" : "up", zoom: z, anchor };
        } else desk = { id, seat: k, x, y, w: s, h: s, seatX: Math.round(x + s / 2), seatY: Math.round(y + s * (top ? 0.3 : 0.7)), facing: top ? "down" : "up" };
        return desk;
      };
      sg.agents.forEach((a, i) => {
        const desk = deskAt(a.id, seatOf[i]);
        section.desks.push(desk);
        office.byId[a.id] = { floor, section, desk };
      });
      if (!sg.agents.length && (info.custom || g.sections.every((o) => !o.agents.length))) section.desks.push({ ...deskAt(null, 0), empty: true, dept: sg.dept });   // nobody in yet: one empty desk
      section.floor = FLOORING[sg.dept] || "carpet";
      section.props = propsFor(m, section, dx + c * dw + m.propGap, y0, rowsH(m, r));
      floor.sections.push(section);
    });
    floor.lead = leadFor(m, floor, slots[secs.length], g.lead, plan.leadAt);
    floor.door.x = doorBeside(m, floor);
    floor.windows = windowsFor(floor, m);
    floor.decor = decorFor(floor, m);
    office.floors.push(floor);
  });
  return office;
}

// ------------------------------------------------------------------------------------------------
// The whole office: the floors, and with opts.lounge the lounge strip under them.
//
// layoutOffice(agents, rect, opts): opts as for layFloors above, and
//   opts.sections: the user's own sections ([{ id, label, icon, project|null }]). Their rooms are
//   there with nobody in as well (one desk { empty: true, id: null, dept }).
//   opts.floors: names of projects that have a floor with nobody in as well (one General room).
//   opts.lounge: true adds office.lounge (see layout-lounge.js), a strip as wide as the rect. The
//   floors get the height above it when they can be drawn as big there as in the whole rect; else
//   they take what they need and the strip runs on below the rect (the page scrolls).
//   Nobody is laid out in there: its spots are for people on a break (life.js picks them).
//   opts.focus "@lounge": no floors, the lounge fills the rect. So it does when nobody is in.
// Adds to the result: lounge (or null), bottom (the lowest px of it all), floorRect (the part of
// the rect the floors were laid out in; what opts.prev needs).
export const LOUNGE = "@lounge";
const STRIP_MAX = 0.34;               // the strip takes at most this much of the height at more than 1x art
export function layoutOffice(agents, rect, opts = {}) {
  const all = agents || [], K = sectionInfo(opts && opts.sections), o = opts || {}, prev = o.prev;
  if (!rect || !((o.lounge || o.focus === LOUNGE) && rect.w >= LOUNGE_MIN_W)) {
    const office = layFloors(o.focus === LOUNGE ? [] : all, rect, o, K);
    if (o.lounge != null || o.focus === LOUNGE) office.lounge = null;
    return withBottom(office, rect);
  }
  const alone = o.focus === LOUNGE || !(all.length || K.own.length || (o.floors || []).length);
  const full = { x: rect.x, y: rect.y, w: rect.w, h: rect.h }, was = prev && !prev.forced && prev.lounge && prev.floorRect && prev.rect && ["x", "y", "w", "h"].every((k) => prev.rect[k] === full[k]) ? prev : null;
  let office, z = 1;
  if (alone) {
    for (let k = 2; k <= 3; k++) if (loungeHeight(rect.w, k) <= rect.h) z = k;
    office = { desk: 40 * z, deskW: 40 * z, deskH: 40 * z, zoom: o.art ? z : 0, floors: [], byId: {}, focus: o.focus === LOUNGE ? LOUNGE : null, forced: false, narrow: 1, sticky: false };
    office.floorRect = null; office.lounge = loungeLayout(full, z);
  } else {
    const lay = (h, more) => layFloors(all, { ...full, h }, { ...o, prev: null, ...more }, K), strip = () => loungeHeight(rect.w, z) + FLOOR_GAP;
    // as it was, unless the floors can be drawn bigger
    if (was) { office = lay(was.floorRect.h, { prev: { ...prev, rect: was.floorRect }, growIn: full }); z = was.lounge.zoom; }
    if (!office || !office.sticky) {
      const whole = lay(rect.h), size = (f) => Math.max(1, f.zoom || Math.round(f.desk / 40));
      z = 1; for (let k = 2; k <= Math.min(3, size(whole)); k++) if (loungeHeight(rect.w, k) <= STRIP_MAX * rect.h) z = k;
      const least = rect.h - strip(), good = (f) => !f.forced && size(f) >= size(whole) && f.narrow >= whole.narrow;
      office = null;
      if (!whole.forced) for (const h of [least, Math.round((least + rect.h) / 2)]) { const f = h > 0 && lay(h); if (f && good(f)) { office = f; break; } }
      office = office || whole;
    }
    office.floorRect = office.rect;
    const low = Math.max(office.floorRect.y + office.floorRect.h, ...office.floors.map((f) => f.y + f.h));
    office.lounge = loungeLayout({ x: rect.x, y: low + FLOOR_GAP, w: rect.w, h: 0 }, z);
  }
  office.rect = full;
  return withBottom(office, rect);
}
function withBottom(office, rect) {
  if (office.desk) office.bottom = Math.max(...office.floors.map((f) => f.y + f.h), office.lounge ? office.lounge.y + office.lounge.h : rect.y);
  return office;
}
