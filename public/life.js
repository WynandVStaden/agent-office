// Life around the desks: breaks in the lounge and the playground, the office cat (cat.js), and messages,
// confetti and paper planes in the air (mail.js). motion.js owns everybody inside an office floor; once
// somebody has left through the floor door for a break (phase "away") the trip goes on here: in at the
// lounge door, to a free spot, its pose, now and then on to another spot, and back out again. All positions come from the page clock.
//
//   syncLife(now)            after every server message (after syncWorkers and ingestLinks)
//   stepLife(now)            every frame; true while something still moves (the reduced-motion loop asks)
//   lifeItems(now)           [{ k, life(ctx, now) }] to y-sort with desks and workers: lounge people, the cat, letters on desks
//   loungeWorkers(now)       [{ id, agent, x, y, pose, frame, facing, y0 }]; loungeAt(id, now) for one of them, or null
//   drawLifeUnder / drawLifeOver(ctx, now)   under and over the sorted items
//   cheer(id)                confetti and a happy hop (the Praise button)
import { st, still, workers, clamp01, clock } from "./state.js";
import * as M from "./motion.js";
import * as WK from "./sprites/workers.js";
import { stepCat, catItem, catSpot, catInBed } from "./cat.js";
import { syncMail, stepMail, mailItems, drawMail, drawDeskMail, throwConfetti } from "./mail.js";

const RISE = 0.1, BYE = 1.1;                                       // s to get up, s to wave goodbye
const STAY = 35, LONGER = 45;                                        // s at one activity: at least, and up to so much more
const hash = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h >>> 0; };
const agentOf = (id) => st.byId[id] || { id };

export const loungeZoom = () => (st.office.lounge && st.office.lounge.zoom) || st.office.zoom || st.sc || 1;
// The layout gives every spot its path from the door; kept per spot object, so per layout
const ways = new WeakMap();
export function wayTo(s) {
  let w = ways.get(s); if (!w) ways.set(s, w = { ...M.polyline(s.path), seat: s, facing: s.facing || "down" });
  return w;
}

// ---------- spots ----------
function taken(id) { const t = new Set(); for (const [o, w] of workers) if (o !== id && w.lg && w.lg.spot) t.add(w.lg.spot.id); return t; }
// A free spot in either room: the other end of a ping-pong table where somebody waits, else one by the
// hash of who, when and how often they moved, so it is another one next time; when all are taken, standing
// room. The cat's sofa only when nothing else is left, petting only while the cat is in its bed.
function pickSpot(id, turn = 0, not = null) {
  const L = st.office.lounge, a = agentOf(id);
  const t = taken(id), cat = catSpot(), ok = L.spots.filter((s) => !t.has(s.id) && s.act !== not && (s.act !== "cat" || catInBed()));
  const from = [ok.filter((s) => s.id !== cat), ok, L.standing.filter((s) => !t.has(s.id)), L.standing, L.spots].find((l) => l.length);
  return from.find((s) => s.pose === "pingpong" && L.spots.some((o) => o !== s && o.pose === "pingpong" && o.item === s.item && t.has(o.id)))
    || from[hash(id + ((a.break && a.break.since) || "") + "/" + turn) % from.length];
}

// ---------- a trip: w.lg = { mode: "in" | "at" | "move" | "out", t0, d0, spot, way, room, after, turn, hop } ----------
// One at a time through the door: a whole section sent on a break comes in as a line, not as a heap (DOOR_GAP s apart)
const DOOR_GAP = 0.55; let lastIn = 0;
export function enterLounge(id, w, now, seated) {
  const walks = !(seated || still.matches || !st.office.lounge); if (walks) lastIn = Math.max(now, lastIn + DOOR_GAP);
  w.lg = { mode: walks ? "in" : "at", t0: walks ? lastIn : now, d0: 0, up: 0, turn: 0, spot: null, way: null, room: null, after: null, out: { pose: "stand" } };
  fit(id, w);
}
// The break goes on (or starts again on the way to the door)
export function stayInLounge(id, w, now) {
  const g = w.lg; if (!g) return enterLounge(id, w, now, true);
  if (g.mode !== "out") return;
  Object.assign(g, { d0: along(g, now), mode: g.way ? "in" : "at", t0: now, up: 0, after: null });
}
// after: "desk" (back to work) or "gone" (it finished, so it waves and leaves)
export function leaveLounge(id, w, now, after) {
  const g = w.lg; if (!g) { home(id, w, now, after); return; }
  if (g.mode === "out") { g.after = after; return; }
  if (still.matches || !st.office.lounge || !fit(id, w)) { home(id, w, now, after); return; }
  if (g.mode === "move") turnBack(g, now);
  const at = g.mode === "at";
  Object.assign(g, { d0: at ? g.way.total : along(g, now), mode: "out", t0: now, up: at ? (after === "gone" ? BYE : RISE) : 0, after });
}
// On to another activity: back along the own way as far as the two ways meet, then up the other one
function moveOn(id, w, now) {
  const g = w.lg, s = pickSpot(id, ++g.turn, g.spot.act), from = g.way, to = wayTo(s); g.t0 = now;
  if (s === g.spot || s.pose === "stand") return;
  const a = from.seat.path, b = s.path, lane = a[1].y === b[1].y ? 2 : 1;
  Object.assign(g, { mode: "move", up: RISE, spot: s, way: to, hop: { ...M.polyline([...a.slice(lane)].reverse().concat(b.slice(lane))), seat: s, facing: to.facing, from } });
}
const hopped = (g, now) => Math.max(0, M.distIn(g.hop.total, now - g.t0 - g.up));
// Every point between two spots lies on the way to one of them: carry on from there as on a plain way in or out
function turnBack(g, now) {
  const h = g.hop, d = hopped(g, now), p = M.pointAt(h, d, false), q = h.from.total - d, o = q > 0 && M.pointAt(h.from, q, false);
  const own = o && Math.hypot(o.x - p.x, o.y - p.y) < 2; if (own) { g.way = h.from; g.spot = h.from.seat; }
  Object.assign(g, { mode: "in", t0: now, up: 0, d0: own ? q : g.way.total - (h.total - d), hop: null });
}
function home(id, w, now, after) {
  w.lg = null;
  if (after !== "desk") w.phase = "gone";
  else if (still.matches) Object.assign(w, { phase: "fadein", t0: now });
  else M.startIn(id, w, now);
}
// Spot and way for this layout; after a relayout the same spot by its id, the same share of the way
function fit(id, w) {
  const g = w.lg, L = st.office.lounge; if (!L || !L.spots.length) return false;
  if (g.room === L) return true;
  if (g.mode === "move") turnBack(g, clock());
  const s = g.spot && [...L.spots, ...L.standing].find((o) => o.id === g.spot.id), old = g.way, stood = s && s.pose === "stand";   // standing room: look for a seat again
  g.room = L; g.spot = s && !stood && !taken(id).has(s.id) ? s : pickSpot(id); g.way = wayTo(g.spot);
  if (old && old.total) g.d0 *= g.way.total / old.total;
  return true;
}
// How far along the way from the door it is now
function along(g, now) {
  if (!g.way) return 0;
  const T = g.way.total, t = Math.max(0, now - g.t0);
  return g.mode === "at" ? T : g.mode === "in" ? g.d0 + M.distIn(T - g.d0, t) : g.d0 - (t > g.up ? M.distOut(g.d0, t - g.up) : 0);
}

// Where somebody in the lounge is: { x, y, pose, facing, walkT, alpha, top } or null. The object is reused.
export function loungeAt(id, now = clock()) {
  const w = workers.get(id), L = st.office.lounge; if (!w || !L) return null;
  if (w.phase === "fire" && w.fire && w.fire.lounge) { const p = M.fireSpot(w, now); if (p) { p.top = p.y - 46 * loungeZoom(); p.zoom = loungeZoom(); } return p; }
  if (w.phase !== "away" || !w.lg || !fit(id, w)) return null;
  const g = w.lg, o = g.out, s = g.spot, t = now - g.t0, z = loungeZoom();
  o.zoom = z; o.walkT = 0; o.alpha = 1; o.x = s.x; o.y = s.y; o.facing = s.facing || "down";
  const rests = o.rests = g.mode === "at" || (g.mode !== "in" && t < g.up);
  if (rests && g.mode === "move") { const q = g.hop.from.seat; o.x = q.x; o.y = q.y; o.facing = q.facing || "down"; }
  if (rests) {
    const c = (now - (w.cheerT0 || -9)) / M.CHEER_T;
    o.pose = c >= 0 && c < 1 && !still.matches ? "cheer" : g.mode === "at" ? poseAt(g, s, now) : g.mode === "out" && g.after === "gone" ? "wave" : "stand";
    if (g.mode === "at" && still.matches) o.alpha = clamp01(t / M.FADE);
  } else {
    const hop = g.mode === "move", d = hop ? hopped(g, now) : along(g, now), p = M.pointAt(hop ? g.hop : g.way, d, false), len = hop ? g.hop.total : g.mode === "in" ? g.way.total - g.d0 : g.d0;
    // in a lane people keep to their own side: the ones going home nearer to us, and nobody in quite the same line
    const all = hop ? g.hop.total : g.way.total, apart = clamp01(Math.min(d, all - d) / (26 * z)) * ((g.mode === "out" ? 3 : -3) + hash(id) % 5 - 2);
    o.x = Math.round(p.x / z) * z; o.y = Math.round(p.y / z + apart) * z; o.pose = "walk"; o.walkT = Math.max(0, t - g.up) * Math.min(2, M.walkSpeed(len) / (M.SPEED * st.sc));
    o.facing = g.mode === "out" ? { left: "right", right: "left", up: "down", down: "up" }[p.facing] : p.facing;
    if (!hop) o.alpha = clamp01(d / (8 * z));                                  // fades through the doorway
    if (hop) settle(o, g.hop.from.seat, d, z);
    settle(o, s, all - d, z);
  }
  if (rests && !SITS.has(o.pose)) settle(o, rests && g.mode === "move" ? g.hop.from.seat : s, 0, z);
  o.top = o.y - (o.pose === "beanbag" ? 34 : SEATED.has(o.pose) ? 40 : 46) * z;
  return o;
}
// Nobody climbs on the furniture: the last steps (left: px to go) to a sofa, armchair or beanbag, and the first ones
// up from it, they stand right in front of it with their back to it. On the sofa before the TV they back in behind it.
const FRONT = 10, sitsSoon = (s, len) => (s.seat != null && s.facing !== "up" ? Math.min(0.45, 2.4 * M.easeLen(len) / M.walkSpeed(len)) : 0);   // s to cut off the standing
function settle(o, s, left, z) {
  if (s.seat == null || left >= FRONT * z) return;
  o.facing = s.facing || "down"; if (o.facing !== "down") return;
  o.x = s.x; o.y = s.y + FRONT * z; if (o.pose === "walk") o.pose = "stand";
}
// Dancing is more than one move, and nobody plays table tennis alone
const DANCE = ["cheer", "stretch", "cheer", "wave"];
function poseAt(g, s, now) {
  if (s.act === "dance" && !still.matches) return DANCE[Math.floor((now - g.t0) / 2.6) % DANCE.length];
  if (s.pose === "pingpong" && !(st.office.lounge.items[s.item] || {}).busy) return "stand";
  return s.pose === "stand" ? "coffee" : s.pose || "stand";              // no seat left: a cup in the hand
}
// What somebody in the lounge is busy with, in words for the page; "" while walking or at their desk
const WORDS = { sofa: "on the sofa", nap: "taking a nap", read: "reading", coffee: "having coffee", tv: "watching TV", arcade: "at the arcade game", pingpong: "playing table tennis", dance: "dancing", cat: "stroking the cat", game: "playing a game", paint: "painting", robot: "driving the robot", blocks: "stacking blocks" };
export function pastime(id) {
  const g = workers.get(id)?.lg; if (!g || g.mode !== "at") return "";
  if (g.spot.pose === "stand") return WORDS.coffee;
  return g.spot.pose === "pingpong" && !st.office.lounge?.items[g.spot.item]?.busy ? "waiting for a game" : WORDS[g.spot.act] || "";
}
// Somebody goes through the lounge door now: motion.js keeps it open (doorOpen(fxFor("@lounge"), now))
export function atLoungeDoor(now) {
  if (!st.office.lounge) return false;
  const near = 14 * loungeZoom();
  for (const w of workers.values()) {
    if (w.phase === "away" && w.lg && w.lg.way && (w.lg.mode === "in" || w.lg.mode === "out") && along(w.lg, now) < near) return true;
    const f = w.phase === "fire" && w.fire && w.fire.lounge ? w.fire : null;
    if (f && Math.abs((now - f.runT0) * f.v - f.doorAt) < 2 * near) return true;
  }
  return false;
}
const SEATED = new Set(["sofa", "read", "tv"]), SITS = new Set([...SEATED, "sleep", "beanbag"]);
const isHere = (w) => w.phase === "away" ? !!w.lg : w.phase === "fire" && !!(w.fire && w.fire.lounge);
export function loungeWorkers(now = clock()) {
  const out = [];
  for (const [id, w] of workers) { const p = isHere(w) && loungeAt(id, now); if (p) out.push({ id, agent: agentOf(id), x: p.x, y: p.y, pose: p.pose, frame: now, facing: p.facing, y0: p.y, top: p.top, walkT: p.walkT, alpha: p.alpha, moving: p.rests === false }); }
  return out;
}

// ---------- burning in the lounge: the same slapstick, out of the lounge door ----------
export function escapeLounge(id, w, now) {
  const at = loungeAt(id, now), g = w.lg; if (!at || !g.way) return null;
  if (g.mode === "move") turnBack(g, now);
  return run([{ x: at.x, y: at.y }, ...M.ahead(g.way, along(g, now), true)], at.facing, g.spot.id);
}
function run(pts, facing, spot) {
  const z = loungeZoom(), door = pts[pts.length - 1], way = M.polyline(pts), path = M.polyline([...pts, { x: door.x, y: door.y + M.FIRE_OFF * z }]);
  return { at: pts[0], facing, wasSeated: false, path, doorAt: way.total, door, spot };
}
// The page was laid out again during the run: from the same spot, the same share of the way
export function refitBurn(id, w, now) {
  const f = w.fire, L = st.office.lounge, s = L && (L.spots.find((o) => o.id === f.spot) || L.spots[0]); f.office = st.office;
  if (!s) { w.phase = "gone"; f.end = Math.min(f.end, now); return; }
  const k = now < f.runT0 ? 0 : clamp01(((now - f.runT0) * f.v) / f.path.total);
  const r = run([...wayTo(s).pts].reverse(), f.facing, s.id), v = M.fireSpeed(r.doorAt), runT0 = now < f.runT0 ? f.runT0 : now - (k * r.path.total) / v;
  Object.assign(f, r, { v, runT0, doorT: runT0 + r.doorAt / v, end: runT0 + r.path.total / v });
}
// drawWorker wants a desk: a stand-in far away, so nothing of it shows
const desks = new Map();
export function deskFor(id) {
  const z = loungeZoom(); let d = desks.get(z); if (!d) desks.set(z, d = { zoom: z, x: -9e4, y: -9e4, w: 75 * z, h: 74 * z, seatX: -9e4, seatY: -9e4, facing: "down" });
  d.id = id; return d;
}

// ---------- drawing ----------
function drawPerson(ctx, id, now) {
  const p = loungeAt(id, now), z = loungeZoom(), a = agentOf(id), calm = still.matches, tt = calm ? 0 : now; if (!p) return;
  const own = p.pose !== "walk" && p.pose !== "stand" && typeof WK.drawPose === "function";
  const b = own && WK.drawPose(ctx, p.x, p.y, a, p.pose, tt, { zoom: z, facing: p.facing, alpha: p.alpha, still: calm });
  if (b) { if (b.cup) steam(ctx, b.cup, z, calm ? 0.4 : now); return; }
  WK.drawWorker(ctx, p.x, p.y, deskFor(id), a, tt, { pose: p.pose === "walk" ? "walk" : "stand", facing: p.facing, walkT: calm ? 0 : p.walkT, alpha: p.alpha, still: calm, empty: true, fire: p.fire });
}
function steam(ctx, { x, y }, z, now) {                              // two wisps off the cup
  ctx.fillStyle = "#e8eef2";
  for (let i = 0; i < 2; i++) for (let j = 0; j < 4; j++) {
    const k = (now * 0.7 + i * 0.5 + j * 0.07) % 1;
    ctx.globalAlpha = 0.6 * Math.sin(k * Math.PI);
    ctx.fillRect(Math.round(x / z + i * 2 + Math.sin(k * 7 + i * 2) * 1.3) * z, Math.round(y / z - k * 11) * z, z, z);
  }
  ctx.globalAlpha = 1;
}
const pool = new Map(), list = [];                                   // the same objects every frame
export function lifeItems(now = clock()) {
  list.length = 0;
  for (const [id, w] of workers) {
    const p = isHere(w) && loungeAt(id, now); if (!p) continue;
    let it = pool.get(id); if (!it) pool.set(id, it = { k: 0, id, life: (ctx, t) => drawPerson(ctx, id, t) });
    it.k = p.y + 0.1; list.push(it);
  }
  const c = catItem(now); if (c) list.push(c);
  mailItems(list, now);
  return list;
}
export function drawLifeUnder(ctx, now) { drawDeskMail(ctx, now, false); }
export function drawLifeOver(ctx, now) { drawDeskMail(ctx, now, true); drawMail(ctx, now); }

// ---------- data and time ----------
export function syncLife(now = clock()) {
  syncMail(now);
  for (const id of pool.keys()) if (!workers.has(id)) pool.delete(id);
}
export function stepLife(now = clock()) {
  const L = st.office.lounge; let busy = false;
  if (L) for (const it of L.items || []) { it.busy = false; it.one = null; }   // a table tennis table is busy with two at it
  for (const [id, w] of workers) {
    const g = w.lg; if (!g || w.phase !== "away") continue;
    const here = fit(id, w), t = now - g.t0;
    if (!here) { if (g.mode === "out") home(id, w, now, g.after); continue; }       // the lounge is out of view: no walk
    if (g.mode === "in" && t >= M.walkTime(g.way.total - g.d0) - sitsSoon(g.spot, g.way.total - g.d0)) Object.assign(g, { mode: "at", t0: now });
    else if (g.mode === "out" && t >= g.up + M.walkTime(g.d0)) { home(id, w, now, g.after); continue; }
    else if (g.mode === "move" && t >= g.up + M.walkTime(g.hop.total) - sitsSoon(g.spot, g.hop.total)) Object.assign(g, { mode: "at", t0: now, hop: null });
    else if (g.mode === "at" && !still.matches && restless(id, g, t)) moveOn(id, w, now);
    if (g.mode === "at") { const it = L.items[g.spot.item], s = g.spot; if (it && (s.pose !== "pingpong" || it.one && it.one !== s.id) && (s.act !== "cat" || catInBed())) it.busy = true; if (it) it.one = s.id; if (still.matches && t < M.FADE) busy = true; }
  }
  stepCat(now);
  return stepMail(now) || busy || !still.matches;
}
// Done with this: after a while, or when the cat has left
const restless = (id, g, t) => t > STAY + hash(id + g.turn) % LONGER || (g.spot.act === "cat" && t > 2 && !catInBed());
export function cheer(id) {
  const now = clock(), w = workers.get(id);
  if (w) w.cheerT0 = now;
  throwConfetti(id, now);
}
