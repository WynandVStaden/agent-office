// Tests for public/layout.js. Run with: node test-layout.mjs
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// public/*.js are browser ES modules. If public/ has no package.json saying "type": "module",
// Node reads them as CommonJS, so load copies with an .mjs extension instead.
async function load() {
  const here = new URL("./public/", import.meta.url);
  const pkg = new URL("package.json", here);
  if (existsSync(pkg) && JSON.parse(readFileSync(pkg, "utf8")).type === "module")
    return [await import(new URL("layout.js", here)), await import(new URL("kinds.js", here))];
  const dir = mkdtempSync(join(tmpdir(), "office-layout-"));
  writeFileSync(join(dir, "kinds.mjs"), readFileSync(new URL("kinds.js", here)));
  for (const n of ["layout", "layout-lounge"]) writeFileSync(join(dir, n + ".mjs"), readFileSync(new URL(n + ".js", here), "utf8").replace(/(["'])\.\/([\w-]+)\.js\1/g, '"./$2.mjs"'));
  return [await import(pathToFileURL(join(dir, "layout.mjs"))), await import(pathToFileURL(join(dir, "kinds.mjs")))];
}
const [{ layoutOffice, artFromFurniture }, { DEPT_ORDER }] = await load();

const RECT = { x: 0, y: 40, w: 1200, h: 760 };
const mk = (i, project, dept) => ({ id: "agent-" + String(i).padStart(3, "0"), name: "a" + i, project, dept, born: 1000 + i * 10, state: "working" });
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const allDesks = (o) => o.floors.flatMap((f) => f.sections.flatMap((s) => s.desks));

function checkGeometry(o, agents) {
  const desks = allDesks(o);
  assert.equal(desks.length, agents.length, "one desk per agent");
  assert.equal(Object.keys(o.byId).length, agents.length);
  assert.ok(o.desk >= 34 && o.desk <= 110, "desk size clamped");
  for (const f of o.floors) {
    assert.ok(inside(f, RECT), "floor inside rect");
    assert.ok(f.door.x >= f.x && f.door.x <= f.x + f.w && (f.door.y === f.y || f.door.y === f.y + f.h || f.door.x === f.x || f.door.x === f.x + f.w), "door on floor edge");
    assert.ok(f.cabinet.x > f.x && f.cabinet.x < f.x + f.w && f.cabinet.y > f.y && f.cabinet.y < f.y + f.h, "cabinet inside floor");
    for (const s of f.sections) {
      assert.ok(inside(s, f), `section ${s.dept} inside floor ${f.project}`);
      assert.ok(s.label && s.color, "section label and colour");
      for (const d of s.desks) {
        assert.ok(inside(d, s), `desk ${d.id} inside section`);
        assert.equal(d.w, o.desk); assert.equal(d.h, o.desk);
        assert.ok(d.seatX >= d.x && d.seatX <= d.x + d.w && d.seatY >= d.y && d.seatY <= d.y + d.h, "seat in desk");
        assert.ok(d.facing === "up" || d.facing === "down");
        const ref = o.byId[d.id];
        assert.equal(ref.desk, d); assert.equal(ref.section, s); assert.equal(ref.floor, f);
        // cabinet sits away from desks
        assert.ok(!(f.cabinet.x >= d.x && f.cabinet.x <= d.x + d.w && f.cabinet.y >= d.y && f.cabinet.y <= d.y + d.h), "cabinet not on a desk");
      }
    }
    for (let i = 0; i < f.sections.length; i++) for (let j = i + 1; j < f.sections.length; j++) assert.ok(!overlap(f.sections[i], f.sections[j]), "sections do not overlap");
  }
  for (let i = 0; i < o.floors.length; i++) for (let j = i + 1; j < o.floors.length; j++) assert.ok(!overlap(o.floors[i], o.floors[j]), "floors do not overlap");
  for (let i = 0; i < desks.length; i++) for (let j = i + 1; j < desks.length; j++) assert.ok(!overlap(desks[i], desks[j]), `desks ${desks[i].id} and ${desks[j].id} overlap`);
}

// Empty
assert.deepEqual(layoutOffice([], RECT), { desk: 0, floors: [], byId: {} });
assert.deepEqual(layoutOffice(undefined, RECT), { desk: 0, floors: [], byId: {} });

// One project
const depts = ["qa", "frontend", "qa", "backend", "frontend", "qa", "docs"];
const one = depts.map((d, i) => mk(i, "todo-app", d));
let o = layoutOffice(one, RECT);
checkGeometry(o, one);
assert.equal(o.floors.length, 1);
assert.equal(o.floors[0].project, "todo-app");
assert.deepEqual(o.floors[0].sections.map((s) => s.dept), ["frontend", "backend", "qa", "docs"], "only present depts, in DEPT_ORDER");
assert.deepEqual(o.floors[0].sections.find((s) => s.dept === "qa").desks.map((d) => d.id), ["agent-000", "agent-002", "agent-005"], "desks in born order");
assert.ok(o.desk >= 100, "few agents get the largest art (3x; desks a little under the largest that fits, for slack)");
// Pods: first two desks of a section face each other
const fe = o.floors[0].sections.find((s) => s.dept === "frontend").desks;
assert.equal(fe[0].facing, "down"); assert.equal(fe[1].facing, "up"); assert.equal(fe[0].x, fe[1].x); assert.equal(fe[1].y, fe[0].y + o.desk);

// Unknown or missing dept goes to general
o = layoutOffice([{ id: "x", born: 1, project: "p" }, { id: "y", born: 2, project: "p", dept: "nonsense" }], RECT);
assert.deepEqual(o.floors[0].sections.map((s) => s.dept), ["general"]);

// Two projects, ordered by earliest agent; a 19 agent office like the demo
const two = [];
const deptsA = ["frontend", "frontend", "backend", "qa", "qa", "qa", "docs", "review", "frontend", "ops", "research", "qa"];
const deptsB = ["backend", "backend", "data", "security", "qa", "backend", "ops"];
deptsB.forEach((d, i) => two.push(mk(100 + i, "weather-api", d)));
deptsA.forEach((d, i) => two.push(mk(i, "todo-app", d)));
o = layoutOffice(two, RECT);
checkGeometry(o, two);
assert.deepEqual(o.floors.map((f) => f.project), ["todo-app", "weather-api"], "floors by earliest born");
assert.deepEqual(o.floors[1].sections.map((s) => s.dept), ["backend", "data", "qa", "security", "ops"].sort((a, b) => DEPT_ORDER.indexOf(a) - DEPT_ORDER.indexOf(b)));
assert.ok(o.floors[0].x + o.floors[0].w <= o.floors[1].x, "wide rect puts floors side by side");
assert.ok(o.desk >= 34, "desk size " + o.desk);

// Tall rect stacks floors
const tall = { x: 0, y: 0, w: 600, h: 1400 };
o = layoutOffice(two, tall);
assert.ok(o.floors[0].y + o.floors[0].h <= o.floors[1].y, "tall rect stacks floors");

// Determinism, including input order
assert.deepEqual(JSON.stringify(layoutOffice(two, RECT)), JSON.stringify(layoutOffice([...two].reverse(), RECT)));

// Many agents and floors still fit without overlap
const many = [];
for (let i = 0; i < 60; i++) many.push(mk(i, "p" + (i % 4), DEPT_ORDER[(i * 7) % DEPT_ORDER.length]));
o = layoutOffice(many, RECT);
checkGeometry(o, many);
assert.equal(o.floors.length, 4);

// Adding an agent (laid out from the previous office) does not move existing desks while the desk
// size holds and its section has a free seat
const freeSeat = (o, a) => { const sec = o.byId[a.id].section; return sec.seats > sec.desks.length; };
let stableChecks = 0;
for (const base of [one, two]) {
  const before = layoutOffice(base, RECT);
  for (const a of base) {
    const after = layoutOffice([...base, mk(999, a.project, a.dept)], RECT, { prev: before });
    assert.ok(after.desk <= before.desk, "an arrival never grows the desks");
    if (after.desk === before.desk && freeSeat(before, a)) for (const d of allDesks(before)) {
      stableChecks++;
      const n = after.byId[d.id].desk;
      assert.deepEqual([n.x, n.y, n.facing], [d.x, d.y, d.facing], "desk " + d.id + " moved");
    }
  }
}
// Growing one section one agent at a time keeps earlier desks put
let prev = null;
for (let n = 1; n <= 16; n++) {
  const cur = layoutOffice(Array.from({ length: n }, (_, i) => mk(i, "solo", "qa")), RECT, { prev });
  if (prev && prev.desk === cur.desk && prev.floors[0].sections[0].seats >= n) for (const d of allDesks(prev)) assert.deepEqual([cur.byId[d.id].desk.x, cur.byId[d.id].desk.y], [d.x, d.y], `n=${n} moved ${d.id}`);
  if (prev) assert.ok(cur.desk <= prev.desk, "desk only shrinks as agents arrive");
  prev = cur;
}

// A canvas too small for everything: desks stay at the minimum and may run past the floor, but never overlap
{
  const tiny = { x: 0, y: 0, w: 300, h: 260 }, crowd = [];
  for (let i = 0; i < 30; i++) crowd.push(mk(i, "p" + (i % 2), DEPT_ORDER[i % 5 === 0 ? 0 : 1 + (i % 7)]));
  const t = layoutOffice(crowd, tiny);
  assert.equal(t.desk, 34); assert.equal(allDesks(t).length, crowd.length);
  for (const f of t.floors) for (let i = 0; i < f.sections.length; i++) for (let j = i + 1; j < f.sections.length; j++) assert.ok(!overlap(f.sections[i], f.sections[j]), "forced sections do not overlap");
  const d = allDesks(t);
  for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) assert.ok(!overlap(d[i], d[j]), "forced desks do not overlap");
}

// ---------------------------------------------------------------------------------------------
// Rooms, sizes and furniture

// Everything a floor holds stays inside it: sections below the header band and above the walkway,
// windows in the top wall, decor on free floor only, a lamp over each section
function checkRoom(o, rect, { minSection = true } = {}) {
  for (const f of o.floors) {
    assert.ok(inside(f, rect), `floor ${f.project} inside rect`);
    assert.ok(f.wallTop > 0 && f.head >= f.wallTop && f.walkY > f.y + f.head && f.walkY < f.y + f.h, "wall, header and walkway");
    assert.ok(inside(f.plate, f) && f.plate.y + f.plate.h <= f.y + f.head, "name plate spot in the header");
    for (const s of f.sections) {
      assert.ok(inside(s, f), `section ${s.dept} inside floor`);
      assert.ok(s.y >= f.y + f.head, `section ${s.dept} below the header band`);
      assert.ok(s.y + s.h < f.walkY - 4, `section ${s.dept} clear of the walkway`);
      // room for the sign at 18px bold: about 10.5px a character plus the pip and padding, on one
      // line or wrapped to two (in a taller band)
      assert.ok(Array.isArray(s.signLines) && s.signLines.join(" ") === s.label && s.signLines.length <= 2, `${s.dept} sign lines`);
      assert.ok(s.band >= (s.signLines.length > 1 ? 54 : 32), `${s.dept} sign band holds ${s.signLines.length} line(s) of 18px text`);
      if (minSection) for (const line of s.signLines) assert.ok(s.w >= Math.ceil(line.length * 10.5) + 40, `section ${s.dept} (${s.w}px) fits its sign line "${line}"`);
      assert.ok(s.desks.length <= s.seats && s.seats === s.cols * s.rows, `${s.dept} seats`);
      assert.ok(s.band > 0 && s.desks.every((d) => d.y >= s.y + s.band), "desks below the sign band");
      assert.ok(s.lamp && s.lamp.x >= s.x && s.lamp.x <= s.x + s.w && s.lamp.y >= s.y && s.lamp.y <= s.y + s.h, "lamp over its section");
    }
    assert.ok(Array.isArray(f.windows) && f.windows.length > 0, "a floor has windows");
    for (const w of f.windows) {
      assert.ok(w.w > 0 && w.h > 0 && w.x >= f.x && w.x + w.w <= f.x + f.w && w.y >= f.y && w.y + w.h <= f.y + f.wallTop, "window inside the top wall");
      assert.ok(!overlap(w, f.plate), "window clear of the name plate");
      assert.ok(w.x + w.w < f.cabinet.x, "window left of the cabinet");
    }
    for (let i = 1; i < f.windows.length; i++) assert.ok(f.windows[i - 1].x + f.windows[i - 1].w < f.windows[i].x, "windows apart, left to right");
    assert.ok(Array.isArray(f.decor), "decor list");
    const boxes = f.decor.map((d) => ({ x: d.x - d.size / 2, y: d.y - d.size / 2, w: d.size, h: d.size, d }));
    for (const b of boxes) {
      assert.ok(["plant", "water", "printer", "sofa"].includes(b.d.type), "decor type " + b.d.type);
      assert.ok(b.d.size > 0 && inside(b, f), "decor inside the floor");
      assert.ok(b.y >= f.y + f.head, "decor below the header band");
      assert.ok(b.y + b.h < f.walkY - 4, "decor clear of the walkway above the door");
      for (const s of f.sections) {
        assert.ok(!overlap(b, s), `${b.d.type} on section ${s.dept}`);
        for (const d of s.desks) assert.ok(!overlap(b, d), `${b.d.type} on desk ${d.id}`);
        // the aisle a worker walks up, left of its section, from the walkway to the section
        assert.ok(!overlap(b, { x: s.x - 16, y: s.y, w: 16, h: f.y + f.h - s.y }), `${b.d.type} in the aisle of ${s.dept}`);
      }
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i], boxes[j]), "decor items apart");
  }
}
const solo = (n, dept, project = "p", from = 0) => Array.from({ length: n }, (_, i) => mk(from + i, project, dept));

// The bug: one crowded department grew down past the canvas because pod rows were capped at 3 desks
{
  const rect = { x: 0, y: 0, w: 1200, h: 700 };
  const cases = {
    alone: solo(60, "qa"),
    withOthers: [...solo(60, "qa"), mk(100, "p", "docs"), mk(101, "p", "frontend"), mk(102, "p", "ops"), mk(103, "p", "research")],
    twoBig: [...solo(40, "backend"), ...solo(20, "qa", "p", 200)],
    twoFloors: [...solo(60, "qa"), mk(100, "p", "docs"), mk(101, "q", "frontend"), mk(102, "q", "ops"), mk(103, "q", "research")],
  };
  for (const [name, ag] of Object.entries(cases)) {
    const t = layoutOffice(ag, rect);
    assert.equal(allDesks(t).length, ag.length, name);
    checkRoom(t, rect);
    const big = t.floors[0].sections.reduce((a, b) => (a.desks.length > b.desks.length ? a : b));
    assert.ok(new Set(big.desks.map((d) => d.x)).size > 3, `${name}: the crowded section grows wider than 3 desks`);
    assert.ok(t.desk >= 50, `${name}: desk ${t.desk} uses the room`);
  }
  assert.ok(layoutOffice(cases.alone, rect).desk >= 60, "60 in one section (and a spare seat): 2x art (the lead office takes a row of its own below them)");
}

// The demo: two projects, ~16 sections, in a 1000 x 650 office and in the app's usual rect
{
  const deptsT = ["frontend", "data", "research", "frontend", "qa", "review", "docs", "frontend", "frontend", "backend", "security", "review", "ops", "frontend", "qa", "docs", "review"];
  const deptsW = ["backend", "data", "qa", "ops", "security", "docs", "research", "backend", "qa", "research", "data"];
  const demo = [...deptsT.map((d, i) => mk(i, "todo-app", d)), ...deptsW.map((d, i) => mk(50 + i, "weather-api", d))];
  for (const rect of [{ x: 0, y: 0, w: 1000, h: 650 }, { x: 12, y: 60, w: 1176, h: 560 }, { x: 12, y: 60, w: 1416, h: 740 }]) {
    for (const ag of [demo, demo.filter((a, i) => i % 3 !== 2)]) {
      const t = layoutOffice(ag, rect);
      assert.equal(allDesks(t).length, ag.length);
      checkRoom(t, rect);
      const sec = t.floors.flatMap((f) => f.sections), ds = allDesks(t);
      for (let i = 0; i < sec.length; i++) for (let j = i + 1; j < sec.length; j++) assert.ok(!overlap(sec[i], sec[j]), "demo sections apart");
      for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) assert.ok(!overlap(ds[i], ds[j]), "demo desks apart");
    }
  }
}

// Few agents: the largest desks, sections sized to their content (not the whole floor)
{
  const t = layoutOffice([mk(1, "p", "qa"), mk(2, "p", "docs")], RECT);
  assert.ok(t.desk >= 100, "3x art");
  checkRoom(t, RECT);
  for (const s of t.floors[0].sections) assert.ok(s.w < t.floors[0].w / 2 && s.h < t.floors[0].h / 2, "a one-desk section stays small");
  assert.ok(t.floors[0].decor.length >= 2, "free floor gets some furniture");
}

// Every geometry check from above also holds for the earlier offices
for (const ag of [one, two]) checkRoom(layoutOffice(ag, RECT), RECT);
checkRoom(layoutOffice(many, RECT), RECT);

// A crowded section growing next to small ones keeps earlier desks put while the desk size holds,
// and the desks only ever shrink
{
  const others = [mk(900, "p", "docs"), mk(901, "p", "frontend"), mk(902, "p", "ops"), mk(903, "p", "research")];
  let last = null;
  for (let n = 1; n <= 70; n++) {
    const cur = layoutOffice([...others, ...solo(n, "qa")], { x: 0, y: 0, w: 1200, h: 700 }, { prev: last });
    const qa = last && last.floors[0].sections.find((s) => s.dept === "qa");
    if (last && last.desk === cur.desk && qa.seats >= n) for (const d of allDesks(last)) assert.deepEqual([cur.byId[d.id].desk.x, cur.byId[d.id].desk.y], [d.x, d.y], `qa=${n} moved ${d.id}`);
    if (last) assert.ok(cur.desk <= last.desk, `qa=${n}: desk grew from ${last.desk} to ${cur.desk}`);
    last = cur;
  }
}

assert.ok(stableChecks > 0, "some arrivals found a free seat and were checked for stability");

// ---------------------------------------------------------------------------------------------
// Readability: big enough desks for 2x art, aisles that hold name plates, a focus view

const deptsT = ["frontend", "data", "research", "frontend", "qa", "review", "docs", "frontend", "frontend", "backend", "security", "review", "ops", "frontend", "qa", "docs", "review"];
const deptsW = ["backend", "data", "qa", "ops", "security", "docs", "research", "backend", "qa", "research", "data"];
const demoAll = [...deptsT.map((d, i) => mk(i, "todo-app", d)), ...deptsW.map((d, i) => mk(50 + i, "weather-api", d))];
// the demo's opening crew (12 + 7), its full roster, and deterministic mixes of who is in today
const demoSets = [[...deptsT.slice(0, 12).map((d, i) => mk(i, "todo-app", d)), ...deptsW.slice(0, 7).map((d, i) => mk(50 + i, "weather-api", d))], demoAll];
for (let k = 2; k <= 6; k++) demoSets.push(demoAll.filter((a, i) => i % k !== k - 1));

// Plates: about 0.35 desk + 6 tall. Between pod rows the aisle holds a bottom-row plate (hanging
// half below its desk) and the next pod's top-row plate (reaching 0.8 above its desk); the last row's
// plates stay inside the section; top-row plates stay below the sign band.
function checkPlates(o) {
  const plateH = Math.max(26, Math.round(o.desk * 0.35 + 6));     // an 18px bold name: 18 + 6 padding + its edge
  assert.ok(o.plateH >= plateH, `plate height ${o.plateH} for desk ${o.desk}`);
  assert.ok(o.aisle >= o.plateH, `aisle ${o.aisle} holds a ${o.plateH}px plate`);
  for (const f of o.floors) for (const s of f.sections) {
    const ys = [...new Set(s.desks.map((d) => d.y))].sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) {
      const gap = ys[i] - (ys[i - 1] + o.desk);
      assert.ok(gap === 0 || gap >= 1.3 * o.plateH, `${s.dept}: ${gap}px between pod rows, plates need ${1.3 * o.plateH}`);
    }
    for (const d of s.desks) {
      if (d.facing === "up") assert.ok(d.y + d.h + o.plateH / 2 <= s.y + s.h, `${d.id}: bottom plate inside its section`);
      else assert.ok(d.y - 0.8 * o.plateH >= s.y + s.band - 1e-9, `${d.id}: top plate clear of the sign`);
    }
  }
}
// Everything stays inside the rect: floors, sections, desks, plates, windows and decor
function checkInside(o, rect) {
  for (const f of o.floors) {
    assert.ok(inside(f, rect), `floor ${f.project} inside rect`);
    for (const s of f.sections) {
      assert.ok(inside(s, rect), `section ${s.dept} inside rect`);
      for (const d of s.desks) assert.ok(inside(d, s), `desk ${d.id} inside its section`);
    }
    for (const w of f.windows) assert.ok(inside(w, rect), "window inside rect");
    for (const d of f.decor) assert.ok(inside({ x: d.x - d.size / 2, y: d.y - d.size / 2, w: d.size, h: d.size }, rect), "decor inside rect");
  }
}
// The header band holds an 18-20px project plaque
const checkHeader = (o) => { for (const f of o.floors) assert.ok(f.head >= 50 && f.plate.h >= 30 && f.plate.w >= 60, `header ${f.head} / plate ${f.plate.h}`); };

// 1440 x 900 with the 340px side panel and a 60px top bar: every mix of the demo gets 2x art
for (const rect of [{ x: 0, y: 60, w: 1100, h: 840 }, { x: 12, y: 84, w: 1076, h: 790 }]) {
  for (const ag of demoSets) {
    const t = layoutOffice(ag, rect);
    assert.ok(t.desk >= 60, `${ag.length} demo agents in ${rect.w}x${rect.h}: desk ${t.desk} < 60`);
    assert.equal(allDesks(t).length, ag.length);
    checkRoom(t, rect); checkInside(t, rect); checkPlates(t); checkHeader(t);
  }
}
// Few agents: no sign wraps
for (const f of layoutOffice(one, RECT).floors) assert.ok(f.sections.every((s) => s.signLines.length === 1), "no wrapped signs when there is room");

// 1000 x 700, and 60 agents in one department: nothing outside the rect
{
  const rect = { x: 0, y: 0, w: 1000, h: 700 };
  for (const ag of [...demoSets, solo(60, "qa"), [...solo(60, "qa"), mk(100, "p", "docs"), mk(101, "p", "ops")], [...solo(60, "backend", "a"), ...deptsW.map((d, i) => mk(300 + i, "b", d))]]) {
    const t = layoutOffice(ag, rect);
    assert.equal(allDesks(t).length, ag.length);
    checkRoom(t, rect); checkInside(t, rect); checkPlates(t); checkHeader(t);
  }
}
// Plates and aisles hold at every desk size, including the smallest
for (const ag of [one, two, many, solo(60, "qa")]) checkPlates(layoutOffice(ag, RECT));
{
  const crowd = []; for (let i = 0; i < 30; i++) crowd.push(mk(i, "p" + (i % 2), DEPT_ORDER[i % 5 === 0 ? 0 : 1 + (i % 7)]));
  checkPlates(layoutOffice(crowd, { x: 0, y: 0, w: 300, h: 260 }));
}

// Focus: one project's floor fills the whole rect, with only its agents
{
  const rect = { x: 12, y: 84, w: 1076, h: 790 };
  const all = layoutOffice(demoAll, rect), f = layoutOffice(demoAll, rect, { focus: "weather-api" });
  assert.equal(f.floors.length, 1); assert.equal(f.focus, "weather-api");
  assert.deepEqual([f.floors[0].x, f.floors[0].y, f.floors[0].w, f.floors[0].h], [rect.x, rect.y, rect.w, rect.h], "focused floor fills the rect");
  assert.equal(f.floors[0].project, "weather-api");
  const mine = demoAll.filter((a) => a.project === "weather-api");
  assert.deepEqual(Object.keys(f.byId).sort(), mine.map((a) => a.id).sort(), "only the focused project's agents");
  assert.ok(f.desk >= all.desk, `focus desk ${f.desk} at least the office's ${all.desk}`);
  checkRoom(f, rect); checkInside(f, rect); checkPlates(f); checkHeader(f);
  assert.equal(JSON.stringify(f), JSON.stringify(layoutOffice([...demoAll].reverse(), rect, { focus: "weather-api" })), "focus is deterministic");
  // unknown project or no focus: the whole office, as without opts
  assert.equal(JSON.stringify(layoutOffice(demoAll, rect, { focus: "nope" }).floors), JSON.stringify(all.floors));
  assert.equal(JSON.stringify(layoutOffice(demoAll, rect, {}).floors), JSON.stringify(all.floors));
  assert.equal(all.focus, null);
}

// Decor and windows are deterministic too
assert.deepEqual(JSON.stringify(layoutOffice(two, RECT).floors.map((f) => [f.windows, f.decor])), JSON.stringify(layoutOffice([...two].reverse(), RECT).floors.map((f) => [f.windows, f.decor])));

// ---------------------------------------------------------------------------------------------
// The lead's office, floor materials and section furniture

const FLOORING = { research: "wood", docs: "wood", review: "carpet", frontend: "carpet", backend: "tile", data: "tile", security: "tile", qa: "tile", ops: "concrete", general: "carpet" };
const PROPS = { research: "bookshelf", docs: "bookshelf", frontend: "moodboard", backend: "rack", data: "chartboard", security: "locker", qa: "whiteboard", review: "longtable", ops: "shelving", general: "plant" };
const decorBoxes = (f) => f.decor.map((d) => ({ x: d.x - d.size / 2, y: d.y - d.size / 2, w: d.size, h: d.size, type: d.type }));
// the aisle a worker walks up, left of its section, from the walkway to the section
const aisleOf = (f, s) => ({ x: s.x - 16, y: s.y, w: 16, h: f.y + f.h - s.y });
function checkLead(o, { aisles = true } = {}) {
  for (const f of o.floors) {
    const L = f.lead;
    assert.ok(L && L.w > 0 && L.h > 0, `${f.project}: a lead office`);
    assert.ok(inside(L, f), `${f.project}: lead office inside its floor`);
    assert.ok(L.y >= f.y + f.head, `${f.project}: lead office below the header band`);
    const sign = { x: L.x, y: L.y - 30, w: L.w, h: 30 };     // the LEAD sign above its glass
    assert.ok(sign.y >= f.y + f.head - 1e-9, `${f.project}: LEAD sign below the header band`);
    for (const s of f.sections) assert.ok(!overlap(sign, s), `${f.project}: LEAD sign on section ${s.dept}`);
    assert.ok(L.y + L.h < f.walkY - 4, `${f.project}: lead office clear of the walkway above the door`);
    assert.ok(L.y + L.h > f.y + f.h * 0.5, `${f.project}: lead office by the front wall`);
    for (const s of f.sections) {
      assert.ok(!overlap(L, s), `${f.project}: lead office on section ${s.dept}`);
      if (aisles) assert.ok(!overlap(L, aisleOf(f, s)), `${f.project}: lead office in the aisle of ${s.dept}`);
    }
    for (const b of decorBoxes(f)) assert.ok(!overlap(L, b), `${f.project}: ${b.type} in the lead office`);
    assert.ok(inside(L.desk, L) && L.desk.w === o.desk && L.desk.h === o.desk, "lead desk inside its office, desk sized");
    assert.ok(L.seatX >= L.desk.x && L.seatX <= L.desk.x + L.desk.w && L.seatY >= L.desk.y && L.seatY <= L.desk.y + L.desk.h && L.facing === "down", "lead seat");
    assert.ok(inside(L.plate, L) && L.plate.y >= L.desk.y + L.desk.h && L.plate.h >= 20, "LEAD plate under the desk");
    assert.ok(L.door.y === L.y + L.h && L.door.x > L.x && L.door.x < L.x + L.w, "lead door on its front wall");
    // the floor's door is right beside the lead's office
    const gap = Math.max(L.x - f.door.x, f.door.x - (L.x + L.w));
    assert.ok(gap > 0 && gap <= 15 * Math.max(1, Math.round(o.desk / 40)) + 8, `${f.project}: door ${f.door.x} beside the lead office ${L.x}-${L.x + L.w}`);
    assert.ok(f.door.y === f.y + f.h, "door in the near wall");
  }
}
function checkProps(o) {
  const plateH = o.plateH;
  for (const f of o.floors) for (const s of f.sections) {
    assert.equal(s.floor, FLOORING[s.dept], `${s.dept} floor material`);
    assert.ok(Array.isArray(s.props) && s.props.length >= 1 && s.props.length <= 2, `${s.dept}: 1-2 props`);
    assert.equal(s.props[0].type, PROPS[s.dept], `${s.dept}: its own furniture first`);
    const deskRight = Math.max(...s.desks.map((d) => d.x + d.w));
    for (const p of s.props) {
      assert.ok(p.w > 0 && p.h > 0 && inside(p, s), `${s.dept} ${p.type} inside its section`);
      assert.ok(p.y >= s.y + s.band, `${s.dept} ${p.type} below the sign`);
      assert.ok(p.x >= deskRight, `${s.dept} ${p.type} clear of the desk columns, their pod aisles and walking lanes`);
      for (const d of s.desks) {
        assert.ok(!overlap(p, d), `${p.type} on desk ${d.id}`);
        assert.ok(!(d.seatX >= p.x && d.seatX <= p.x + p.w && d.seatY >= p.y && d.seatY <= p.y + p.h), `${p.type} on seat ${d.id}`);
        const plate = d.facing === "down" ? { x: d.x, y: d.y - 0.8 * plateH, w: d.w, h: 0.8 * plateH + d.h } : { x: d.x, y: d.y, w: d.w, h: d.h + plateH };
        assert.ok(!overlap(p, plate), `${p.type} on the plate of ${d.id}`);
      }
      // (an aisle from a section further back may run on through this section: its walkers cross it
      // whatever stands there, so props are only kept off this section's own aisle, outside it)
      assert.ok(!overlap(p, aisleOf(f, s)), `${p.type} in the aisle of ${s.dept}`);
      for (const t of f.sections) if (t !== s) assert.ok(!overlap(p, t), `${p.type} of ${s.dept} in ${t.dept}`);
      for (const b of decorBoxes(f)) assert.ok(!overlap(p, b), `${b.type} on ${p.type}`);
      assert.ok(!overlap(p, f.lead), `${p.type} in the lead office`);
    }
    for (let i = 1; i < s.props.length; i++) assert.ok(!overlap(s.props[i - 1], s.props[i]), "props apart");
  }
}
{
  const offices = [];
  for (const rect of [{ x: 0, y: 60, w: 1100, h: 840 }, { x: 12, y: 84, w: 1076, h: 790 }, { x: 0, y: 0, w: 1000, h: 700 }, RECT]) {
    for (const ag of demoSets) offices.push([layoutOffice(ag, rect), rect, ag]);
    offices.push([layoutOffice(demoAll, rect, { focus: "weather-api" }), rect, demoAll]);
  }
  for (const ag of [one, two, many, solo(60, "qa"), [...solo(60, "qa"), mk(100, "p", "docs"), mk(101, "p", "ops")], [mk(1, "p", "qa")]]) offices.push([layoutOffice(ag, RECT), RECT, ag]);
  for (const [t, rect] of offices) { checkLead(t); checkProps(t); checkRoom(t, rect); checkInside(t, rect); checkPlates(t); }
  // 1440 x 900 (the app's rect beside the side panel) keeps 2x art with the lead office and furniture
  for (const ag of demoSets) for (const rect of [{ x: 0, y: 60, w: 1100, h: 840 }, { x: 12, y: 84, w: 1076, h: 790 }]) assert.ok(Math.round(layoutOffice(ag, rect).desk / 40) >= 2, "2x art at 1440x900");
  // too crowded for the rect: the lead office still has a place that is no section's
  const crowd = []; for (let i = 0; i < 30; i++) crowd.push(mk(i, "p" + (i % 2), DEPT_ORDER[i % 5 === 0 ? 0 : 1 + (i % 7)]));
  for (const f of layoutOffice(crowd, { x: 0, y: 0, w: 300, h: 260 }).floors) {
    assert.ok(f.lead && inside(f.lead, f), "forced: lead office inside its floor");
    for (const s of f.sections) assert.ok(!overlap(f.lead, s), "forced: lead office on no section");
  }
}
// Lead ids: the lead most of a floor's agents report to, ties to the first to arrive; null without
{
  const ag = [mk(1, "p", "qa"), mk(2, "p", "qa"), mk(3, "p", "docs"), mk(4, "q", "ops"), mk(5, "q", "ops"), mk(6, "r", "ops")];
  Object.assign(ag[0], { lead: "lead:s2" }); Object.assign(ag[1], { lead: "lead:s1" }); Object.assign(ag[2], { lead: "lead:s1" });
  Object.assign(ag[3], { lead: "lead:s3" }); Object.assign(ag[4], { lead: "lead:s4" });
  const t = layoutOffice(ag, RECT), byP = Object.fromEntries(t.floors.map((f) => [f.project, f.lead.id]));
  assert.deepEqual(byP, { p: "lead:s1", q: "lead:s3", r: null });
  assert.equal(JSON.stringify(t), JSON.stringify(layoutOffice([...ag].reverse(), RECT)), "lead ids deterministic");
}
// Determinism of the new parts, and arrivals with a free seat leave the lead office and props put
assert.equal(JSON.stringify(layoutOffice(demoAll, RECT).floors.map((f) => [f.lead, f.door, f.sections.map((s) => [s.floor, s.props])])),
  JSON.stringify(layoutOffice([...demoAll].reverse(), RECT).floors.map((f) => [f.lead, f.door, f.sections.map((s) => [s.floor, s.props])])));
{
  const before = layoutOffice(two, RECT);
  for (const a of two) {
    const after = layoutOffice([...two, mk(999, a.project, a.dept)], RECT, { prev: before });
    if (after.desk !== before.desk || !freeSeat(before, a)) continue;
    assert.deepEqual(after.floors.map((f) => [f.lead, f.door]), before.floors.map((f) => [f.lead, f.door]), "lead office moved on an arrival");
    assert.deepEqual(after.floors.map((f) => f.sections.map((s) => s.props)), before.floors.map((f) => f.sections.map((s) => s.props)), "props moved on an arrival");
  }
}

// ---------------------------------------------------------------------------------------------
// Sticky layouts (opts.prev) and sizes in the app's real rects

// The app's office rect at 1440 x 900 and 1600 x 1000 (360px side panel, 44px bar, legend below),
// and at 1440 x 900 in large text (420px panel)
const APP_RECTS = { "1440x900": { x: 12, y: 68, w: 1056, h: 679 }, "1600x1000": { x: 12, y: 68, w: 1216, h: 779 }, "1440x900 large": { x: 12, y: 76, w: 996, h: 660 } };
const posOf = (o) => Object.fromEntries(Object.values(o.byId).map((r) => [r.desk.id, [r.desk.x, r.desk.y]]));
const movedIds = (a, b) => { const pa = posOf(a), pb = posOf(b); return Object.keys(pa).filter((id) => pb[id] && (pa[id][0] !== pb[id][0] || pa[id][1] !== pb[id][1])); };
function checkAll(t, rect) { checkRoom(t, rect); checkInside(t, rect); checkPlates(t); checkHeader(t); checkLead(t); checkProps(t); }
function checkSeats(t) {
  for (const f of t.floors) for (const s of f.sections) {
    const seats = s.desks.map((d) => d.seat);
    assert.ok(seats.every((k) => Number.isInteger(k) && k >= 0 && k < s.seats), `${s.dept}: seats within the section`);
    assert.equal(new Set(seats).size, seats.length, `${s.dept}: one agent a seat`);
  }
}

// Sizes: every mix of the demo gets 2x art (desk >= 60) and 18px plates in the app's rects
for (const [name, rect] of Object.entries(APP_RECTS)) for (const ag of demoSets) {
  const t = layoutOffice(ag, rect);
  assert.ok(t.desk >= 60, `${name}, ${ag.length} demo agents: desk ${t.desk} < 60`);
  assert.ok(t.plateH >= 26, `${name}: plate ${t.plateH}px holds an 18px name`);
  assert.equal(allDesks(t).length, ag.length);
  checkAll(t, rect); checkSeats(t);
}
// A spare seat in every section where that still gives 2x art
for (const ag of demoSets.slice(0, 1)) for (const rect of Object.values(APP_RECTS).slice(0, 2)) {
  const t = layoutOffice(ag, rect);
  assert.equal(t.spare, 1, "the opening crew has spare seats");
  for (const f of t.floors) for (const s of f.sections) assert.ok(s.seats > s.desks.length, `${f.project}/${s.dept}: a spare seat`);
}
// One-row sections face one way and keep their plates inside
{
  const t = layoutOffice(demoAll, APP_RECTS["1440x900"]);
  for (const f of t.floors) for (const s of f.sections) if (s.rows === 1) assert.ok(s.desks.every((d) => d.facing === "down"), `${s.dept}: a single row faces down`);
}

// Without prev, or with a prev for another rect or focus, the result is the fresh layout
{
  const rect = APP_RECTS["1440x900"], fresh = JSON.stringify(layoutOffice(demoAll, rect));
  assert.equal(JSON.stringify(layoutOffice(demoAll, rect, { prev: null })), fresh);
  assert.equal(JSON.stringify(layoutOffice(demoAll, rect, { prev: layoutOffice(demoAll, { ...rect, w: rect.w - 40 }) })).replace('"sticky":false', ""), fresh.replace('"sticky":false', ""));
  assert.equal(JSON.stringify(layoutOffice(demoAll, rect, { prev: layoutOffice(demoAll, rect, { focus: "todo-app" }) })), fresh);
  // and with prev of itself: the same office again
  const o = layoutOffice(demoAll, rect), again = layoutOffice(demoAll, rect, { prev: o });
  assert.ok(again.sticky); assert.deepEqual(movedIds(o, again), []);
  assert.equal(JSON.stringify(again.floors.map((f) => [f.x, f.y, f.w, f.h, f.lead.x, f.lead.y, f.door, f.sections.map((s) => [s.dept, s.x, s.y, s.w, s.h])])),
    JSON.stringify(o.floors.map((f) => [f.x, f.y, f.w, f.h, f.lead.x, f.lead.y, f.door, f.sections.map((s) => [s.dept, s.x, s.y, s.w, s.h])])));
}

// One arrival into a department that is already there moves nobody; one departure moves nobody
{
  let arrivals = 0, arrivalMoves = 0;
  for (const [name, rect] of Object.entries(APP_RECTS)) for (const ag of demoSets) {
    const before = layoutOffice(ag, rect);
    if (before.spare === 1) for (const f of before.floors) for (const s of f.sections) assert.ok(s.seats > s.desks.length, `${name}: ${f.project}/${s.dept} has a spare seat`);
    for (const f of before.floors) for (const s of f.sections) {
      const after = layoutOffice([...ag, mk(999, f.project, s.dept)], rect, { prev: before });
      arrivals++;
      const moved = movedIds(before, after);
      if (s.seats > s.desks.length) assert.deepEqual(moved, [], `${name}: an arrival in ${f.project}/${s.dept} (a free seat) moved ${moved}`);
      else if (moved.length) arrivalMoves++;
      checkAll(after, rect); checkSeats(after);
    }
    for (const a of ag) {
      const after = layoutOffice(ag.filter((x) => x !== a), rect, { prev: before });
      assert.ok(after.sticky && after.desk === before.desk, `${name}: a departure keeps the desk size`);
      assert.deepEqual(movedIds(before, after), [], `${name}: ${a.id} leaving moved others`);
      checkAll(after, rect);
    }
  }
  // (a section is only ever full when a spare seat in each would cost 2x art: then spare seats go
  // only where they cost no room, and an arrival in a full section may shift its floor)
  assert.ok(arrivalMoves <= arrivals * 0.25, `arrivals rarely move anything: ${arrivalMoves} of ${arrivals}`);
}

// A department whose last agent left keeps its room; the next one in sits there and nobody moves
{
  const rect = APP_RECTS["1440x900"], ag = demoSets[0], before = layoutOffice(ag, rect);
  const lone = ag.find((a) => ag.filter((x) => x.project === a.project && x.dept === a.dept).length === 1);
  const gone = layoutOffice(ag.filter((x) => x !== lone), rect, { prev: before });
  const room = gone.floors.find((f) => f.project === lone.project).sections.find((s) => s.dept === lone.dept);
  assert.ok(room && room.desks.length === 0, "the emptied department keeps its room");
  const old = before.byId[lone.id].section;
  assert.deepEqual([room.x, room.y, room.w, room.h], [old.x, old.y, old.w, old.h], "in the same place");
  checkAll(gone, rect);
  const back = layoutOffice([...ag.filter((x) => x !== lone), mk(998, lone.project, lone.dept)], rect, { prev: gone });
  assert.deepEqual(movedIds(gone, back), []);
  assert.deepEqual([back.byId["agent-998"].desk.x, back.byId["agent-998"].desk.y], [before.byId[lone.id].desk.x, before.byId[lone.id].desk.y], "the newcomer takes the empty desk");
  // a fresh layout (no prev) has no empty rooms
  assert.ok(layoutOffice(ag.filter((x) => x !== lone), rect).floors.every((f) => f.sections.every((s) => s.desks.length > 0)));
}

// Floors keep their order and places when the earliest agent leaves
{
  const rect = APP_RECTS["1600x1000"], ag = [mk(1, "b", "qa"), ...solo(6, "docs", "a", 10), ...solo(4, "qa", "b", 30)];
  const before = layoutOffice(ag, rect);
  assert.deepEqual(before.floors.map((f) => f.project), ["b", "a"]);
  const after = layoutOffice(ag.slice(1), rect, { prev: before });
  assert.deepEqual(after.floors.map((f) => f.project), ["b", "a"], "floor order kept");
  assert.deepEqual(after.floors.map((f) => [f.x, f.y, f.w, f.h]), before.floors.map((f) => [f.x, f.y, f.w, f.h]));
  assert.deepEqual(movedIds(before, after), []);
  assert.deepEqual(layoutOffice(ag.slice(1), rect).floors.map((f) => f.project), ["a", "b"], "fresh: by earliest agent");
}

// The demo's churn: people leave and arrive (from its rosters) one at a time. Laid out from the
// last office, the floors are rarely repacked, sections in a kept floor never move (unless they
// outgrew their room), and everyone else keeps their desk.
for (const [name, rect] of Object.entries(APP_RECTS).slice(0, 2)) {
  const rosters = { "todo-app": deptsT, "weather-api": deptsW };
  let seed = 11, id = 0;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let ag = [...deptsT.slice(0, 12).map((d) => mk(id++, "todo-app", d)), ...deptsW.slice(0, 7).map((d) => mk(id++, "weather-api", d))];
  let o = layoutOffice(ag, rect), repacks = 0, steps = 200, moves = 0, oldMoves = 0;
  for (let k = 0; k < steps; k++) {
    if (rnd() < 0.5 && ag.length > 12) ag = ag.filter((_, i) => i !== Math.floor(rnd() * ag.length));
    else { const p = rnd() < 0.6 ? "todo-app" : "weather-api"; ag = [...ag, mk(1000 + id++, p, rosters[p][Math.floor(rnd() * rosters[p].length)])]; }
    if (ag.length > 30) ag = ag.slice(1);
    const n = layoutOffice(ag, rect, { prev: o });
    assert.ok(n.desk >= 60, `${name} churn: desk ${n.desk}`);
    checkAll(n, rect); checkSeats(n);
    if (!n.sticky) repacks++;
    else for (const f of n.floors) {
      const pf = o.floors.find((x) => x.project === f.project);
      if (f.placed === "packed") { repacks++; continue; }
      if (f.placed !== "kept") continue;
      for (const s of f.sections) {
        const ps = pf.sections.find((x) => x.dept === s.dept);
        if (ps && s.desks.length <= ps.seats) assert.deepEqual([s.x, s.y], [ps.x, ps.y], `${name} churn: ${f.project}/${s.dept} moved in a kept floor`);
      }
    }
    moves += movedIds(o, n).length;
    oldMoves += movedIds(layoutOffice(ag.filter((a) => o.byId[a.id]), rect), layoutOffice(ag, rect)).length;   // the same step without prev
    o = n;
  }
  assert.ok(repacks <= steps * 0.12, `${name} churn: ${repacks} repacks in ${steps} steps`);
  assert.ok(moves * 3 < oldMoves, `${name} churn: ${moves} desk moves with prev, ${oldMoves} without`);
}

// ---------------------------------------------------------------------------------------------
// Blender art (opts.art): desk cells are the cubicle sprite at a whole-number zoom

// public/art/furniture.json when it is there, else the same numbers written out
const FURN = new URL("./public/art/furniture.json", import.meta.url);
const ART = (existsSync(FURN) && artFromFurniture(JSON.parse(readFileSync(FURN, "utf8")))) || {
  cubicle: { w: 84, h: 85, ax: 42, ay: 64, ox: 4, seatDown: [0, -7.9], seatUp: [0, 9.7] },
  lead: { w: 112, h: 120, top: 64, tile: 56, deskAx: 56, deskAy: 36, front: 14, seat: [0, -18] },
  props: { bookshelf: { w: 60, h: 73, ax: 30, ay: 65 }, moodboard: { w: 58, h: 73, ax: 29, ay: 65 }, rack: { w: 40, h: 88, ax: 20, ay: 75 }, chartboard: { w: 46, h: 70, ax: 23, ay: 63 },
    locker: { w: 50, h: 78, ax: 25, ay: 68 }, whiteboard: { w: 78, h: 75, ax: 39, ay: 65 }, longtable: { w: 128, h: 47, ax: 64, ay: 34 }, shelving: { w: 66, h: 79, ax: 33, ay: 69 },
    plant: { w: 31, h: 56, ax: 14, ay: 48 }, water: { w: 28, h: 64, ax: 12, ay: 56 }, printer: { w: 59, h: 58, ax: 22, ay: 46 }, sofa: { w: 92, h: 55, ax: 46, ay: 43 } },
  wall: { h: 70 },
};
// artFromFurniture reads the sheet's metadata; anything else is null (and lays out the old way)
assert.equal(artFromFurniture(null), null); assert.equal(artFromFurniture({}), null); assert.equal(artFromFurniture({ sprites: {} }), null);
assert.equal(ART.cubicle.w, 84, "cubicle pitch = cub_shell footprint"); assert.equal(ART.cubicle.h, 85, "row pitch = cub_shell height");
assert.ok(ART.lead.w % ART.lead.tile === 0 && ART.lead.w >= 2 * ART.lead.tile, "the lead's glass office is whole glass_wall pieces");
for (const t of ["bookshelf", "moodboard", "rack", "chartboard", "locker", "whiteboard", "shelving", "plant", "water", "printer", "sofa"]) assert.ok(ART.props[t], `prop size for ${t}`);
// no art, null art, or art without a cubicle: exactly the old layout (plus the new fields)
{
  const strip = (o) => JSON.stringify(o.floors);
  const old = layoutOffice(demoAll, RECT);
  for (const art of [undefined, null, {}, { cubicle: { w: 0, h: 0 } }, { lead: ART.lead }]) assert.equal(strip(layoutOffice(demoAll, RECT, { art })), strip(old));
  assert.equal(old.zoom, 0, "no zoom without art"); assert.ok(allDesks(old).every((d) => d.zoom === undefined && !d.anchor)); assert.equal(old.deskW, old.desk); assert.equal(old.deskH, old.desk); assert.equal(old.art, null);
}

// The demo's real payload: its opening crew (12 + 7, the depts roles.js gives the demo's tasks),
// the same with 4 hires, and deterministic mixes of who is in, up to 24 people
const crew = demoSets[0];
const hires = [mk(200, "todo-app", "frontend"), mk(201, "weather-api", "backend"), mk(202, "todo-app", "qa"), mk(203, "weather-api", "docs")];
const artSets = [crew, [...crew, ...hires], ...demoSets.slice(2).filter((s) => s.length <= 24)];

function checkArt(o, rect, ag, A = ART) {
  const z = o.zoom, c = A.cubicle;
  assert.ok(Number.isInteger(z) && z >= 1, `whole-number zoom ${z}`);
  assert.ok(!o.forced, `${ag.length} agents fit in ${rect.w}x${rect.h} at zoom ${z}`);
  assert.equal(o.deskW, c.w * z); assert.equal(o.deskH, c.h * z); assert.equal(o.desk, 40 * z, "artScale(office.desk) is the zoom");
  assert.equal(allDesks(o).length, ag.length); assert.equal(Object.keys(o.byId).length, ag.length);
  checkInside(o, rect); checkHeader(o); checkSeats(o);
  for (let i = 0; i < o.floors.length; i++) for (let j = i + 1; j < o.floors.length; j++) assert.ok(!overlap(o.floors[i], o.floors[j]), "floors apart");
  for (const f of o.floors) {
    const secs = f.sections;
    for (let i = 0; i < secs.length; i++) for (let j = i + 1; j < secs.length; j++) assert.ok(!overlap(secs[i], secs[j]), "sections apart");
    for (const s of secs) {
      assert.ok(inside(s, f), `section ${s.dept} inside its floor`);
      assert.ok(s.y >= f.y + f.head && s.y + s.h <= f.y + f.h, `${s.dept}: below the header band (with its wall), above the walkway`);
      for (const d of s.desks) {
        assert.equal(d.w, o.deskW); assert.equal(d.h, o.deskH); assert.equal(d.zoom, z);
        assert.ok(inside(d, s), `${d.id} inside ${s.dept}`);
        // the cubicle sprite's outer walls overhang the cell; they stay inside the section
        assert.ok(d.x - c.ox * z >= s.x && d.x + d.w + c.ox * z <= s.x + s.w, `${d.id}: cubicle walls inside the section`);
        assert.deepEqual(d.anchor, { x: d.x + Math.round(c.ax * z), y: d.y + Math.round(c.ay * z) }, "anchor = cub_shell origin");
        const sp = d.facing === "down" ? c.seatDown : c.seatUp;
        assert.deepEqual([d.seatX, d.seatY], [Math.round(d.anchor.x + sp[0] * z), Math.round(d.anchor.y + sp[1] * z)], "seat from the desk sprite");
        assert.ok(d.seatX > d.x && d.seatX < d.x + d.w && d.seatY > d.y && d.seatY < d.y + d.h, "seat in its cubicle");
      }
      // cubicles tile: same pitch across a row (no gaps, no overlaps), pod rows abut, pods an aisle apart
      const x0 = s.x + Math.min(...s.desks.map((d) => d.x).concat([Infinity]));
      for (const d of s.desks) assert.equal((d.x - s.desks[0].x) % o.deskW, 0, `${s.dept}: columns on the cubicle pitch`);
      const ys = [...new Set(s.desks.map((d) => d.y))].sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++) {
        const gap = ys[i] - (ys[i - 1] + o.deskH);
        assert.ok(gap === 0 || (gap >= 24 && gap === o.aisle), `${s.dept}: rows abut in a pod, pods an aisle (${gap}) apart`);
      }
      for (const d of s.desks) {
        // plates sit on the desk's own front edge: only the walking lane is kept round the cubicles
        assert.ok(d.y >= s.y + s.band + 6 && d.y + d.h + 6 <= s.y + s.h, `${d.id}: clear of the sign and the section's edge`);
      }
      // furniture: the sprite at zoom, inside the section, on no cubicle
      for (const p of s.props) {
        const spr = A.props[p.type];
        assert.ok(spr, `prop ${p.type} has a sprite`);
        assert.deepEqual([p.w, p.h], [spr.w * z, spr.h * z], `${p.type} at zoom`);
        assert.ok(inside(p, s) && p.y >= s.y + s.band, `${s.dept}: ${p.type} inside the section, below its sign`);
        for (const d of s.desks) assert.ok(!overlap(p, { x: d.x - c.ox * z, y: d.y, w: d.w + 2 * c.ox * z, h: d.h }), `${p.type} on ${d.id}`);
      }
      void x0;
    }
    const ds = f.sections.flatMap((s) => s.desks);
    for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) assert.ok(!overlap(ds[i], ds[j]), "cubicles never overlap");
    // the lead's glass office: whole glass pieces, its back glass (lead.wallH above it) and the front
    // inside the floor and clear of every section; the lead desk and seat inside it; door on the front
    const L = f.lead, top = { x: L.x, y: L.y - L.wallH, w: L.w, h: L.h + L.wallH };
    assert.equal(L.tile, A.lead.tile * z); assert.equal(L.w, L.tiles * L.tile); assert.equal(L.h, A.lead.h * z); assert.equal(L.wallH, A.lead.top * z);
    assert.ok(inside(top, f), `${f.project}: lead office (and its back glass) inside the floor`);
    for (const s of f.sections) assert.ok(!overlap(top, s), `${f.project}: lead office clear of ${s.dept}`);
    assert.deepEqual(L.desk.anchor, { x: Math.round(L.x + A.lead.deskAx * z), y: Math.round(L.y + A.lead.deskAy * z) });
    assert.ok(L.seatX > L.x && L.seatX < L.x + L.w && L.seatY > L.y - L.wallH && L.seatY < L.y + L.h, "lead seat in the office");
    assert.ok(L.plate.h >= o.plateH && L.plate.y + L.plate.h <= L.y + L.h, "LEAD plate inside, full height");
    assert.equal(L.door.y, L.y + L.h); assert.equal((L.door.x - L.x - L.tile / 2) % L.tile, 0, "door in one glass piece");
    // the floor's door sprite (56 x 71 art px): on no desk in a fresh layout, and never behind decor
    const dbox = { x: f.door.x - 28 * z, y: f.y + f.h - 71 * z, w: 56 * z, h: 71 * z };
    if (!o.sticky) for (const d of ds) assert.ok(!overlap(dbox, d), `${f.project}: the door stands on ${d.id}`);
    for (const it of f.decor) {
      if (!it.w) continue;
      assert.ok(!overlap({ x: it.x - it.w / 2, y: it.y + it.size / 2 - it.h, w: it.w, h: it.h }, dbox), `decor ${it.type} off the door`);
      assert.deepEqual([it.w, it.h], [A.props[it.type].w * z, A.props[it.type].h * z], `decor ${it.type} at zoom`);
      const ib = { x: it.x - it.w / 2, y: it.y + it.size / 2 - it.h, w: it.w, h: it.h };
      for (const s of f.sections) assert.ok(!overlap(ib, s), `decor ${it.type} off ${s.dept}`);
      assert.ok(!overlap(ib, top), `decor ${it.type} off the lead's office and its sign`);
    }
  }
}

// 1440 x 900 (the app's rect) and 1000 x 700: every demo payload fits at a whole-number zoom
for (const rect of [APP_RECTS["1440x900"], { x: 0, y: 0, w: 1000, h: 700 }, APP_RECTS["1600x1000"]]) for (const ag of artSets) {
  const o = layoutOffice(ag, rect, { art: ART });
  checkArt(o, rect, ag);
  assert.equal(JSON.stringify(o), JSON.stringify(layoutOffice([...ag].reverse(), rect, { art: ART })), "deterministic");
}
// The opening crew keeps its furniture and the whole wall at 1600 x 1000
{
  const o = layoutOffice(crew, APP_RECTS["1600x1000"], { art: ART });
  assert.equal(o.props, "full"); assert.ok(o.wall);
  assert.ok(o.floors.every((f) => f.sections.every((s) => s.props.length >= 1)), "every section has its piece");
}
// Few agents: zoom 2 (the 2x sheets); a focused floor never gets a smaller zoom than the office
{
  const rect = APP_RECTS["1440x900"], few = [mk(1, "p", "qa"), mk(2, "p", "docs")];
  const o = layoutOffice(few, rect, { art: ART });
  assert.ok(o.zoom >= 2, `few agents: zoom ${o.zoom}`); checkArt(o, rect, few);
  const all = layoutOffice(crew, rect, { art: ART }), foc = layoutOffice(crew, rect, { art: ART, focus: "weather-api" });
  assert.ok(foc.zoom >= all.zoom); checkArt(foc, rect, crew.filter((a) => a.project === "weather-api"));
}
// A focused floor is meaningfully bigger: the demo's 12-desk floor reaches zoom 2 at 1440 x 900
// (its lead office beside the last rows; app.js scrolls a focused floor up to 1.5x the window)
for (const rect of [{ x: 12, y: 70, w: 1056, h: 920 }, { x: 12, y: 76, w: 1056, h: 1000 }]) for (const p of ["todo-app", "weather-api"]) {
  const o = layoutOffice(crew, rect, { art: ART, focus: p });
  assert.ok(o.zoom >= 2, `${p} focused at 1440x900: zoom ${o.zoom}`); checkArt(o, rect, crew.filter((a) => a.project === p));
}
// A small window with a few agents: the door still stands clear of the desks
for (const n of [2, 3, 4, 5, 6]) for (const w of [560, 676, 700, 900]) {
  const ag = ["research", "frontend", "qa", "docs", "backend", "ops"].slice(0, n).map((d, i) => mk(i, "p", d)), rect = { x: 0, y: 0, w, h: 560 };
  const o = layoutOffice(ag, rect, { art: ART }); if (!o.forced) checkArt(o, rect, ag);
}
// Sticky with art: arrivals with a free seat and departures move nobody; a change of art (or the
// art arriving after the old layout) lays out afresh; fewer people can step the zoom up
{
  const rect = APP_RECTS["1440x900"];
  for (const ag of artSets) {
    const before = layoutOffice(ag, rect, { art: ART });
    const again = layoutOffice(ag, rect, { art: ART, prev: before });
    assert.ok(again.sticky); assert.deepEqual(movedIds(before, again), []);
    for (const f of before.floors) for (const s of f.sections) {
      if (!(s.seats > s.desks.length)) continue;
      const add = [...ag, mk(999, f.project, s.dept)], after = layoutOffice(add, rect, { art: ART, prev: before });
      assert.equal(after.zoom, before.zoom); assert.deepEqual(movedIds(before, after), [], `art: an arrival in ${f.project}/${s.dept} moved someone`);
      checkArt(after, rect, add);
    }
    for (const a of ag.slice(0, 6)) {
      const rest = ag.filter((x) => x !== a), after = layoutOffice(rest, rect, { art: ART, prev: before });
      assert.ok(after.sticky); assert.deepEqual(movedIds(before, after), [], `art: ${a.id} leaving moved others`);
      checkArt(after, rect, rest);
    }
  }
  const plainO = layoutOffice(crew, rect), withArt = layoutOffice(crew, rect, { art: ART, prev: plainO });
  assert.ok(!withArt.sticky, "art arriving lays out afresh"); assert.equal(withArt.deskW, ART.cubicle.w * withArt.zoom);
  assert.ok(!layoutOffice(crew, rect, { prev: withArt }).sticky, "art going away lays out afresh");
  const big = layoutOffice(crew, rect, { art: ART }), small = layoutOffice(crew.slice(0, 2), rect, { art: ART, prev: big });
  assert.ok(small.zoom > big.zoom, "room for a bigger zoom: the office steps up");
}
// Too crowded even at zoom 1: zoom 1, floors grow, nothing overlaps
{
  const crowd = solo(60, "qa"), o = layoutOffice(crowd, { x: 0, y: 0, w: 600, h: 400 }, { art: ART });
  assert.ok(o.forced && o.zoom === 1 && o.deskW === ART.cubicle.w);
  const ds = allDesks(o);
  for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) assert.ok(!overlap(ds[i], ds[j]));
}

// ---------------------------------------------------------------------------------------------
// The lounge strip (lounge and playground) and the user's own sections
{
  const { LOUNGE_ITEMS } = await import(new URL("./public/layout-lounge.js", import.meta.url));
  const crowd = Array.from({ length: 45 }, (_, i) => mk(i, "p" + (i % 3), DEPT_ORDER[(i * 7) % DEPT_ORDER.length]));
  const lay = (ag, rect, o = {}) => layoutOffice(ag, rect, { art: ART, lounge: true, ...o });

  // the furniture table is the one the art was rendered with
  const sheet = new URL("./public/art/lounge.json", import.meta.url);
  if (existsSync(sheet)) for (const [k, e] of Object.entries(JSON.parse(readFileSync(sheet, "utf8")).sprites)) {
    const p = LOUNGE_ITEMS[k]; if (!p) continue;
    for (const [a, b] of [[p.w, e.w], [p.h, e.h], [p.ax, e.anchor[0]], [p.ay, e.anchor[1]], [p.fp[0], e.footprint.px[0]], [p.fp[1], e.footprint.px[1]]]) assert.ok(Math.abs(a - b) <= 2, `${k}: ${a} in the layout, ${b} in lounge.json`);
  }

  // the segment p-q (level or upright) cuts into box b
  const cuts = (p, q, b) => overlap({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x) + 0.01, h: Math.abs(p.y - q.y) + 0.01 }, { x: b.x + 1, y: b.y + 1, w: b.w - 2, h: b.h - 2 });
  function checkLounge(o, rect, name) {
    const L = o.lounge, z = L.zoom, R = L.rooms, solid = L.items.filter((i) => !i.flat && !i.hang);
    assert.ok(Number.isInteger(z) && z >= 1, `${name}: whole zoom`);
    assert.ok(L.x === rect.x && L.w === rect.w, `${name}: as wide as the rect`);
    for (const f of o.floors) assert.ok(!overlap(f, L) && f.y + f.h <= L.y, `${name}: below the floors`);
    assert.equal(o.bottom, L.y + L.h, `${name}: bottom`);
    assert.ok(R.lounge.x === L.x && R.play.x === R.lounge.x + R.lounge.w && R.play.x + R.play.w === L.x + L.w && [R.lounge, R.play].every((r) => r.y === L.y && r.h === L.h && r.w > 0), `${name}: the rooms tile the strip`);
    assert.ok(L.door.y === L.y + L.h && L.door.x - 28 * z >= R.lounge.x && L.door.x + 28 * z <= R.play.x, `${name}: the door in the hall`);
    const door = { x: L.door.x - 28 * z, y: L.door.y - 71 * z, w: 56 * z, h: 71 * z };
    for (const k of ["lounge", "play"]) {
      assert.ok(inside(R[k].sign, R[k]) && R[k].sign.y + R[k].sign.h <= R[k].wallY, `${name}: ${k} sign on its wall`);
      for (const l of L.lanes.filter((l) => l.room === k)) assert.ok(l.x0 < l.x1 && l.y > R[k].wallY && l.y < L.y + L.h, `${name}: lane`);
    }
    for (const it of L.items) {
      const p = LOUNGE_ITEMS[it.kind];
      assert.deepEqual([it.w, it.h], [p.w * z, p.h * z], `${name}: ${it.id} size`);
      assert.ok(it.foot.x >= R[it.room].x && it.foot.x + it.foot.w <= R[it.room].x + R[it.room].w && it.foot.y + it.foot.h <= L.y + L.h, `${name}: ${it.id} in its room`);
      assert.ok(it.y >= L.y - 1, `${name}: ${it.id} under the top of the strip`);
      if (!it.flat) assert.ok(!overlap(it, door), `${name}: ${it.id} at the door`);
    }
    for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) assert.ok(!overlap(solid[i].foot, solid[j].foot), `${name}: ${solid[i].id} in ${solid[j].id}`);
    assert.equal(new Set(L.spots.map((s) => s.id)).size, L.spots.length, `${name}: spot ids`);
    const body = (s) => ({ x: s.x - 10 * z, y: s.y - 12 * z, w: 20 * z, h: 12 * z });
    for (const s of [...L.spots, ...L.standing]) {
      assert.ok(inside({ x: s.x, y: s.y, w: 0, h: 0 }, R[s.room]) && !overlap(body(s), door), `${name}: ${s.id} in its room, not in the door`);
      assert.ok(["up", "down", "left", "right"].includes(s.facing));
      const own = s.item == null ? null : L.items[s.item]; if (s.pose !== "stand") assert.ok(own && own.room === s.room, `${name}: ${s.id} has its furniture`);
      const P = s.path; assert.ok(P[0].x === L.door.x && P[P.length - 1].x === s.x && P[P.length - 1].y === s.y, `${name}: path from door to ${s.id}`);
      for (let i = 1; i < P.length; i++) {
        assert.ok(P[i].x === P[i - 1].x || P[i].y === P[i - 1].y, "square path");
        for (const it of solid) if (it !== own && it !== L.items[s.seat]) assert.ok(!cuts(P[i - 1], P[i], it.foot), `${name}: the way to ${s.id} runs through ${it.id}`);
      }
    }
    for (let i = 0; i < L.spots.length; i++) for (let j = i + 1; j < L.spots.length; j++) assert.ok(!overlap(body(L.spots[i]), body(L.spots[j])), `${name}: ${L.spots[i].id} on ${L.spots[j].id}`);
    const games = L.spots.filter((s) => s.pose === "pingpong");
    for (const t of new Set(games.map((s) => s.item))) { const two = games.filter((s) => s.item === t).sort((a, b) => a.x - b.x); assert.deepEqual(two.map((s) => s.facing), ["right", "left"], `${name}: a pair at the table`); }
  }

  // every window size, few and many people, with and without the Blender art, large text (a smaller rect)
  const rects = [...Object.values(APP_RECTS), [351, 560], [290, 400], [420, 700], [676, 560], [800, 500], [1000, 700], [1280, 620], [1840, 900], [2476, 1290], [3400, 1700]].map((r) => (Array.isArray(r) ? { x: 12, y: 60, w: r[0], h: r[1] } : r));
  for (const rect of rects) for (const [n, ag] of [["0", []], ["1", crew.slice(0, 1)], ["crew", crew], ["45", crowd]]) for (const art of [ART, null]) {
    if (!art && rects.indexOf(rect) % 3) continue;
    const name = `${n} in ${rect.w}x${rect.h}${art ? "" : " plain"}`, o = lay(ag, rect, { art }); const staff = ag;
    checkLounge(o, rect, name);
    assert.equal(allDesks(o).length, staff.length, name); assert.equal(Object.keys(o.byId).length, ag.length, name);
    // the floors are drawn as big as without the lounge
    const bare = layoutOffice(staff, rect, { art });
    if (staff.length) { assert.ok(o.floors.length === bare.floors.length && Math.max(1, Math.round(o.desk / 40)) >= Math.max(1, Math.round(bare.desk / 40)), `${name}: floors keep their size`); assert.equal(o.forced, bare.forced); }
    if (art && n !== "45") assert.equal(JSON.stringify(lay([...ag].reverse(), rect, { art })), JSON.stringify(o), `${name}: deterministic`);
  }
  for (const rect of Object.values(APP_RECTS)) {
    const o = lay(crew, rect), L = o.lounge, count = (k) => L.spots.filter((s) => s.room === k).length;
    assert.ok(count("lounge") >= 8 && count("play") >= 6, `${count("lounge")} lounge and ${count("play")} play spots`);
    for (const p of ["sofa", "nap", "coffee", "pingpong", "arcade", "read", "game", "paint", "robot", "blocks"]) assert.ok(L.spots.some((s) => s.act === p), "a spot to " + p);
    assert.ok(L.y < rect.y + rect.h, "the strip can be seen without scrolling");
    const f = lay(crew, rect, { focus: "@lounge" });
    checkLounge(f, rect, "focus"); assert.equal(f.focus, "@lounge"); assert.equal(f.floors.length, 0); assert.ok(inside(f.lounge, rect) && f.lounge.h > rect.h - 4 && f.lounge.zoom >= 2, "the lounge fills the view at 2x");
    assert.ok(f.lounge.spots.some((s) => s.pose === "tv") || rect.w < 1200, "a tv when there is room");
    for (const p of ["dance", "cat"]) assert.ok(f.lounge.spots.some((s) => s.act === p), "in the lounge view, a spot to " + p);
  }
  // too narrow, or not asked for: no lounge
  assert.equal(lay(crew, { x: 0, y: 0, w: 200, h: 400 }).lounge, null);
  assert.doesNotThrow(() => { lay(crew, { x: 0, y: 0, w: 0, h: 0 }); lay([], { x: 0, y: 0, w: 900, h: 0 }); });

  // Nobody jumps: staff come and go, one at a time
  for (const rect of Object.values(APP_RECTS)) {
    let ag = [...crew], o = lay(ag, rect), seed = 5, jumps = 0;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let k = 0; k < 40; k++) {
      const staff = ag, a = staff[Math.floor(rnd() * staff.length)], leave = rnd() < 0.5 && staff.length > 12;
      ag = leave ? ag.filter((x) => x !== a) : [...ag, mk(2000 + k, a.project, a.dept)];
      const n = lay(ag, rect, { prev: o });
      checkLounge(n, rect, "staff churn");
      if (leave && n.sticky) assert.deepEqual(movedIds(o, n), [], "a departure moved somebody");
      if (n.sticky) assert.deepEqual([n.lounge.y, n.lounge.zoom], [o.lounge.y, o.lounge.zoom]); else jumps++;
      o = n;
    }
    assert.ok(jumps <= 5, `floors laid out afresh ${jumps} times in 40 steps`);
  }

  // The user's own sections
  const own = [{ id: "c-mkt", label: "Marketing", icon: "star", project: null }, { id: "c-game", label: "Game Night", icon: "moon", project: "weather-api" }], rect = APP_RECTS["1600x1000"];
  for (const art of [ART, null]) {
    const before = lay(crew, rect, { art }), o = lay(crew, rect, { art, sections: own, prev: before }), room = (o, p, d) => o.floors.find((f) => f.project === p).sections.find((s) => s.dept === d);
    for (const p of ["todo-app", "weather-api"]) {
      const s = room(o, p, "c-mkt");
      assert.ok(s && s.custom && s.icon === "star" && s.label === "Marketing" && s.project === p, "on every floor");
      assert.equal(s.desks.length, 1); assert.ok(s.desks[0].empty && s.desks[0].id === null && s.desks[0].dept === "c-mkt" && inside(s.desks[0], s), "one empty desk");
    }
    assert.ok(room(o, "weather-api", "c-game") && !room(o, "todo-app", "c-game"), "only on its project's floor");
    for (const f of o.floors) for (const s of f.sections) { assert.ok(inside(s.sign, s) && s.sign.w === s.w, "the sign box"); for (const t of f.sections) if (s !== t) assert.ok(!overlap(s, t), "rooms apart"); }
    assert.equal(Object.keys(o.byId).length, crew.length); checkLounge(o, rect, "sections");
    // somebody moves in: the same desk, nobody else moves; renamed and removed
    const in1 = lay([...crew, mk(950, "todo-app", "c-mkt")], rect, { art, sections: own, prev: o }), d = in1.byId["agent-950"], was = room(o, "todo-app", "c-mkt").desks[0];
    assert.ok(in1.sticky && d.section.dept === "c-mkt" && d.section.desks.length === 1 && d.desk.x === was.x && d.desk.y === was.y); assert.deepEqual(movedIds(o, in1), []);
    const named = lay(crew, rect, { art, sections: [{ ...own[0], label: "Press & Marketing" }, own[1]], prev: o });
    assert.equal(room(named, "todo-app", "c-mkt").signLines.join(" "), "Press & Marketing");
    const less = lay([...crew, mk(950, "todo-app", "c-mkt")], rect, { art, sections: [], prev: in1 });
    assert.ok(less.floors.every((f) => f.sections.every((s) => !s.custom))); assert.equal(less.byId["agent-950"].section.dept, "general");
  }
  // with nobody in: the floors of those sections, with a lead's office and a lounge
  const none = lay([], rect, { sections: own });
  assert.deepEqual(none.floors.map((f) => f.project), ["weather-api"]); assert.equal(none.floors[0].sections.length, 2); checkLounge(none, rect, "empty sections");
  assert.deepEqual(lay([], rect, { sections: own.slice(0, 1) }).floors.map((f) => f.project), ["Office"]);
}

// Floors opened from the page are there with nobody in: one General room with a desk to hire for
{
  const R = { x: 12, y: 60, w: 1400, h: 820 }, two = layoutOffice([{ id: "n1", project: "busy", dept: "qa", born: 1 }], R, { floors: ["fresh", "busy"], lounge: true });
  assert.deepStrictEqual(two.floors.map((f) => f.project), ["busy", "fresh"]);
  const d = two.floors[1].sections[0].desks; assert.strictEqual(two.floors[1].sections[0].dept, "general"); assert.ok(d.length === 1 && d[0].empty && d[0].id === null);
  const one = layoutOffice([], R, { floors: ["fresh"], lounge: true }); assert.strictEqual(one.floors.length, 1); assert.ok(one.lounge);
  const in1 = layoutOffice([{ id: "n2", project: "fresh", dept: "qa", born: 2 }], R, { floors: ["fresh"], lounge: true, prev: one }); assert.ok(in1.byId.n2);
}
// Pages of floors
{
  const { pageOf, turnTo } = await import(new URL("./public/pages.js", import.meta.url)), L = ["a", "b", "c", "d", "e"];
  assert.deepStrictEqual(pageOf(L, 0, "c"), { page: 0, pages: 1, shown: L }); assert.deepStrictEqual(pageOf(L, 6, "c").shown, L); assert.deepStrictEqual(pageOf([], 2, null).shown, []);
  assert.deepStrictEqual(pageOf(L, 2, "c"), { page: 1, pages: 3, shown: ["c", "d"] }); assert.deepStrictEqual(pageOf(L, 2, "e").shown, ["e"]); assert.deepStrictEqual(pageOf(L, 1, "b").shown, ["b"]);
  assert.deepStrictEqual(pageOf(L, 2, "gone", 2).shown, ["e"]); assert.deepStrictEqual(pageOf(L, 4, "gone", 9).shown, ["e"]);
  assert.strictEqual(turnTo(L, 2, "d", 1), "e"); assert.strictEqual(turnTo(L, 2, "e", 1), "a"); assert.strictEqual(turnTo(L, 2, "a", -1), "e");
}
console.log("layout tests passed");
