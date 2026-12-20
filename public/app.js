// Agent Office: every agent is a worker at a desk, desks sit in department sections, one floor per project.
// Under the floors is the lounge with the playground (life.js: breaks, the cat).
// Draw order per frame: cached static layer, lights, decor, room highlight, doors and cabinets, then desks,
// people and lounge furniture sorted by y, lounge lights, papers, vignette, then name plates and UI
// (bubbles) so the vignette never dims a label. All motion is computed from time, never from frame counts.
// This file: bootstrap, layout and the static layer, the render loop and the draw order. Motion is in
// motion.js, link animations in linkfx.js, the side panel in panel.js, buttons and input in controls.js.
import { layoutOffice, artFromFurniture, LOUNGE } from "./layout.js";
import * as A from "./art.js";
import * as S from "./sprites.js";
import * as LG from "./sprites/lounge.js";
import { setSections, DEPTS } from "./kinds.js";
import { st, $, cv, ctx, still, workers, routes, papers, linkLog, names, easeOutCubic, easeInOutSine, clamp01, clock, kind, color, doing, clip, isLead, leadIn, leadOf, projectName, resting, castStaff, isIdle, ownFloors } from "./state.js";
import { FLY, MIX, spot, fxFor, doorOpen, drawerOpen, mixK, flashOf, step, syncWorkers, calmDown } from "./motion.js";
import * as LFX from "./linkfx.js";
import * as FX from "./fx.js";
const { leadFloor, ingestLinks, lineAge, drawLinks, drawCarried, drawFlights } = LFX;
import { stats, side, pick, pickSection } from "./panel.js";
import { setFocus, initControls, projects, floorsInView, pagerUi } from "./controls.js";
import { syncLife, stepLife, lifeItems, loungeAt, loungeWorkers, pastime, drawLifeUnder, drawLifeOver } from "./life.js";
import { initCommand } from "./command.js";
import { initMixer } from "./mixer.js";
import { musicOn } from "./sound.js";

// worker sprites draw the flail/run/carry frames themselves (workers.js), so fx.js skips its arms and box
const FX_FRAMES = S.WORKER_FX_FRAMES === true;
const CALM_FPS = 10, VOID = "#080c13", FOCUS_T = 0.45;
// W x H: the canvas; VIEW_H: the part of it on screen. A floor plan taller than the window scrolls
// (the #plan box) instead of being cut off; the canvas is then taller than VIEW_H.
const plan = $("plan"), SCROLL_MAX = 1.5;       // a focused floor may be this much taller than the window to reach 2x art
let page = "", crowd = { agents: [], sections: [], floors: [] };    // what the layout gets: everybody, or only the floors on the open page
let W = 0, H = 0, VIEW_H = 0, DPR = 1, layoutKey = "", staticCv = null, laidFocus = null;


// ---------- sizing, layout and the cached static layer ----------
function size() {
  // offsetWidth: the scroll bar, when there is one, covers the empty margin and changes no size
  DPR = devicePixelRatio || 1; W = plan.offsetWidth; VIEW_H = plan.offsetHeight;
  layoutKey = ""; relayout(); markDirty();
}
function fitCanvas(h) {
  const cw = Math.max(1, Math.round(W * DPR)), ch = Math.max(1, Math.round(h * DPR));
  H = h;
  if (cv.style.height !== h + "px" || cv.style.width !== W + "px") { cv.style.width = W + "px"; cv.style.height = h + "px"; }
  if (cv.width === cw && cv.height === ch) return;
  cv.width = cw; cv.height = ch; cleared = true;
  ctx.imageSmoothingEnabled = false;            // a resize resets context state
}
if (typeof ResizeObserver === "function") new ResizeObserver(size).observe(plan); else addEventListener("resize", size);
// devicePixelRatio can change with no change in CSS size (window moved to another display, or into a
// streamed one): watch the current resolution and re-arm the query after every change
function watchDpr() {
  const mq = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
  const on = () => { mq.removeEventListener("change", on); if (typeof S.clearCaches === "function") S.clearCaches(); size(); watchDpr(); };
  mq.addEventListener("change", on);
}
watchDpr();

function artScaleNow() {
  if (st.office.zoom >= 1) return st.office.zoom;                   // Blender art: the layout picks a whole zoom
  const d = st.office.floors[0] && st.office.floors[0].sections[0] && st.office.floors[0].sections[0].desks[0];
  if (!d) return 1;
  let s = S.artScale(d); if (!(s >= 1)) s = S.artScale(st.office.desk);
  return Math.max(1, Math.floor(s) || 1);
}

// The layout only changes when the agent list or the canvas size does, not every frame
export function relayout() { layOut(); repaint(); }
// A resized canvas is blank: fill it at once, not on the next frame, so it never flashes black
let cleared = false;
function repaint() { if (cleared) { cleared = false; draw(clock()); } }
function inView() {
  const list = projects(), shown = floorsInView(), all = shown.length === list.length || st.focus, has = (p) => all || shown.includes(p);
  page = all ? "" : JSON.stringify(shown);
  crowd = { agents: all ? st.data.agents : st.data.agents.filter((a) => has(projectName(a))), sections: (st.data.sections || []).filter((s) => !s.project || has(s.project)), floors: ownFloors().filter(has) };
}
function layOut() {
  const top = $("bar").offsetHeight, bottom = 12;
  const fj = A.state.furniture ? A.furnitureJson() : null, art = fj ? artFromFurniture(fj) : null;   // null until the furniture has loaded
  const was = page; inView();
  const key = [W, VIEW_H, DPR, top, bottom, art ? "art" : "", st.focus || "", JSON.stringify(crowd.sections), JSON.stringify(crowd.floors), page, ...crowd.agents.map((a) => [a.id, a.project, a.dept].join("|"))].join(",");
  if (key === layoutKey) return; layoutKey = key;
  if (page !== was) st.office = { desk: 0, floors: [], byId: {} };      // another page: laid out afresh
  st.office = fitOffice({ x: 12, y: top, w: Math.max(0, W - 24), h: Math.max(0, VIEW_H - top - bottom) }, art);
  fitCanvas(Math.max(VIEW_H, Math.ceil((st.office.bottom || 0) + bottom)));
  if (laidFocus !== st.focus + "|" + page) { laidFocus = st.focus + "|" + page; plan.scrollTop = 0; }
  st.sc = artScaleNow(); routes.clear(); plateRoom(); buildStatic(); markDirty();
}
// The office for this window. When the floors do not fit (or a focused floor would only be drawn at
// 1x art), the lowest taller rect in which they do: the page then scrolls.
let tall = "", crew = 0;                        // the window and head count that last needed a taller rect
function fitOffice(rect, art) {
  const was = st.office, sig = [rect.w, rect.h, st.focus, page].join(), n = crowd.agents.length;
  const key = (o) => { tall = o.rect && o.rect.h > rect.h ? sig : ""; crew = o.sticky && tall ? Math.max(crew, n) : n; return o; };
  if (art && tall === sig && n >= crew - Math.floor(crew / 10)) {       // about as many people: it did not fit before and will not now, so nobody moves
    const o = layoutOffice(crowd.agents, was.rect, { focus: st.focus, sections: crowd.sections, floors: crowd.floors, lounge: true, prev: was, art });
    if (o.sticky && !o.forced && o.narrow === 1 && o.zoom >= was.zoom) return key(o);
  }
  return key(searchFit(rect, art));
}
function searchFit(rect, art) {
  const prev = st.office, at = (h, p, lounge = false) => layoutOffice(crowd.agents, { ...rect, h }, { focus: st.focus, sections: crowd.sections, floors: crowd.floors, lounge, prev: p, art });
  const base = at(rect.h, prev, true), full = (o) => (o.lounge ? o : at(o.rect.h, null, true));   // heights are tried without the lounge, which goes below
  if (!art || !base.floors.length || rect.h < 1) return base;
  const lowest = (ok, top) => {
    if (prev.rect && prev.rect.h > rect.h && prev.rect.h <= top) { const o = at(prev.rect.h, prev, true); if (o.sticky && ok(o)) return o; }   // nobody moves
    let lo = rect.h, hi = Math.min(top, Math.round(rect.h * 1.5)), best = at(hi);
    while (!ok(best)) { if (hi >= top) return null; lo = hi; hi = Math.min(top, Math.round(hi * 1.5)); best = at(hi); }
    while (hi - lo > 24) { const mid = (lo + hi) >> 1, o = at(mid); if (ok(o)) { hi = mid; best = o; } else lo = mid; }
    return best;
  };
  if ((st.focus || (page && st.perPage === 1)) && base.zoom < 2) { const o = lowest((o) => !o.forced && o.zoom >= 2, Math.round(rect.h * SCROLL_MAX)); if (o) return full(o); }
  // (and wide enough for its signs: a narrower section's sign would run over its neighbour)
  const big = (base.forced || base.narrow < 1) && lowest((o) => !o.forced && o.narrow === 1, 12000);
  return big ? full(big) : base;
}
// Scrolls what was picked into view when the plan is taller than the window: a person (at a desk, in the
// lounge, or the lead), a section's room or the lounge. room: free px wanted above it (for a speech bubble)
function show(b, room) {
  if (!b || H <= VIEW_H) return;
  const lo = b.y + b.h + 20 - VIEW_H, hi = b.y - st.office.rect.y - room;
  if (plan.scrollTop < lo || plan.scrollTop > hi) plan.scrollTo({ top: Math.max(0, Math.round(lo > hi ? hi : (lo + hi) / 2)), behavior: still.matches ? "auto" : "smooth" });
}
export function reveal(id) {
  if (!id) return;
  const at = loungeAt(id, clock()), L = st.office.byId[id], lf = !L && st.office.floors.find((f) => f.lead && f.lead.id === id);
  show(at ? { y: at.top, h: at.y - at.top } : L ? L.desk : lf && lf.lead, 70);
}
const roomOf = (s) => { const f = s && st.office.floors.find((o) => o.project === s.project); return (f && f.sections.find((o) => o.dept === s.dept)) || null; };
addEventListener("office:pick", () => { if (st.section) show(roomOf(st.section), 10); else if (st.lounge && st.focus !== LOUNGE) show(st.office.lounge, 10); });
// Widest a desk's name plate may be: its own width, plus the free room on both sides when it ends
// a row (up to the section edge and a little into the gap), so short sections don't cut names to a stub
const plateW = new Map();
function plateRoom() {
  plateW.clear();
  for (const f of st.office.floors) for (const s of f.sections) for (const d of s.desks) {
    const row = s.desks.filter((o) => o !== d && Math.abs(o.y - d.y) < 2);
    const left = row.some((o) => Math.abs(o.x + o.w - d.x) < 2) ? 0 : d.x - s.x + 6;
    let right = row.some((o) => Math.abs(d.x + d.w - o.x) < 2) ? 0 : s.x + s.w + 6 - (d.x + d.w);
    const pr = (s.props || []).find((p) => p.y < d.y + d.h + 40 && p.y + p.h > d.y - 10 && p.x >= d.x + d.w);
    if (pr) right = Math.min(right, pr.x - (d.x + d.w) - 2);                 // not over the furniture column
    plateW.set(d.id, { w: d.w - 2 + 2 * Math.max(0, Math.min(left, right)), top: s.y + (s.band || 28) - 2 });   // top: never over the sign
  }
}
function buildStatic() {
  if (!staticCv) staticCv = document.createElement("canvas");
  staticCv.width = cv.width; staticCv.height = cv.height;
  const g = staticCv.getContext("2d", { alpha: false });
  g.setTransform(DPR, 0, 0, DPR, 0, 0); g.imageSmoothingEnabled = false;
  g.fillStyle = VOID; g.fillRect(0, 0, W, H);
  if (st.office.desk) S.drawStatic(g, st.office);
  // each floor's glass lead office is static too (drawStatic leaves it to this call)
  if (st.office.desk && typeof S.drawLeadOffice === "function") for (const f of st.office.floors) if (f.lead) { g.save(); S.drawLeadOffice(g, f); g.restore(); }
}
// The lead as drawWorker sees it: seated at a cubicle-sized desk around its seat, so it gets the same
// art scale as everyone else; typing while its main transcript is changing, otherwise idle (never "quiet")
function leadDesk(lead) {
  if (lead.desk && lead.desk.anchor) return { ...lead.desk, id: lead.id, facing: "down" };
  const s = st.office.desk || 40;
  return { id: lead.id, x: lead.seatX - s / 2, y: lead.seatY - Math.round(s * 0.3), w: s, h: s, seatX: lead.seatX, seatY: lead.seatY, facing: "down" };
}
function leadAgent(lead) {
  const l = leadOf(lead.id) || { id: lead.id, name: "Lead", state: "quiet", text: "" }, working = l.state === "working";
  return { ...l, id: lead.id, name: l.name || "Lead", role: "lead", dept: "general", state: working ? "working" : "idle", kind: working ? "edit" : "read" };
}

// ---------- data in ----------
export function sync() {
  const now = clock(), calm = still.matches;
  setSections(st.data.sections);
  castStaff(); if (isIdle(st.picked) && !st.idle.some((a) => a.id === st.picked)) st.picked = st.figures.get(st.picked.slice(6)) || null;      // they got a job: stay with them
  st.byId = {}; for (const a of [...st.data.agents, ...st.idle]) { st.byId[a.id] = a; names.set(a.id, a.name); }
  st.leads = Array.isArray(st.data.leads) ? st.data.leads : []; st.leadById = {}; for (const l of st.leads) if (l && l.id) st.leadById[l.id] = l;
  stats();                                     // the stat line can change the bar height: update it before measuring
  if (st.focus && st.focus !== LOUNGE && !projects().includes(st.focus)) setFocus(null);   // its floor emptied
  if (st.section && !DEPTS[st.section.dept]) pickSection(null);                            // removed
  pagerUi();                                   // also before measuring
  layOut();
  syncWorkers(now, calm);
  ingestLinks(now);
  syncLife(now);
  if (st.picked && !st.byId[st.picked] && !st.leadById[st.picked]) st.picked = null;
  st.first = false; side(); repaint(); markDirty();
}

// ---------- drawing ----------
let drawNow = 0, artWait = true;            // artWait: an empty floor, not the old pixel art, until the Blender sheets are in
const busyWith = (a) => (a.break?.state === "on" ? pastime(a.id) || "on a break" : resting(a) && pastime(a.id) ? (a.staff ? "free, " : "finished, ") + pastime(a.id) : doing(a));
function glowFor(id) {
  const a = st.byId[id]; if (!a || a.state === "done") return null;
  const w = workers.get(id);
  const alpha = 0.55 * (a.state === "quiet" ? 0.35 : 1);
  if (!w) return { color: kind(a).color, alpha };
  // base colours plus a mix factor, so sprites.js reuses cached glows instead of a gradient per frame
  return { from: w.from, to: w.to, k: mixK(w, drawNow), alpha, flash: flashOf(w, drawNow) };
}

function draw(now) {
  const calm = still.matches, tt = calm ? 0 : now;              // reduced motion: sprite time is frozen
  drawNow = now;
  if (typeof S.setDpr === "function") S.setDpr(DPR);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  if (staticCv && staticCv.width === cv.width && staticCv.height === cv.height) ctx.drawImage(staticCv, 0, 0);
  else { ctx.fillStyle = VOID; ctx.fillRect(0, 0, cv.width, cv.height); }
  if (artWait) { ctx.fillStyle = VOID; ctx.fillRect(0, 0, cv.width, cv.height); return; }
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.imageSmoothingEnabled = false;
  if (!st.office.desk) { S.drawVignette(ctx, W, H); drawFade(now); return; }

  ctx.save(); S.drawLights(ctx, st.office, glowFor, tt); ctx.restore();
  if (typeof S.drawDecor === "function") { ctx.save(); S.drawDecor(ctx, st.office, tt, calm); ctx.restore(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; }
  if (typeof S.drawProp === "function") {                          // department furniture (bookshelves, racks...)
    for (const f of st.office.floors) for (const s of f.sections) for (const p of s.props || []) { ctx.save(); S.drawProp(ctx, p, tt, { still: calm, dept: s.dept }); ctx.restore(); }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  }

  // the section or lounge room that is picked, and the one under the pointer
  const L = st.office.lounge, lo = { still: calm, music: musicOn() };
  const room = (r, mode, k) => {
    if (r.lounge) { if (L && st.focus !== LOUNGE) S.drawRoomHighlight(ctx, L.rooms[r.lounge], mode, { k }); return; }
    const s = roomOf(r.section); if (s) { S.drawRoomHighlight(ctx, s, mode, { k }); S.drawSignEdge(ctx, s, mode === "pick", k); }
  };
  const same = (a, b) => a && b && a.project === b.project && a.dept === b.dept;
  if (st.section) room(st, "pick", 1);
  if (st.hoverRoom && !same(st.hoverRoom.section, st.section)) room(st.hoverRoom, "hover", calm ? 1 : clamp01((now - st.hoverT0) / 0.12));
  LG.drawLoungeBack(ctx, L, tt, lo);
  drawLifeUnder(ctx, now);

  for (const f of st.office.floors) {
    const fx = fxFor(f.project);
    S.drawDoor(ctx, f, calm ? 0 : doorOpen(fx, now));
    ctx.save(); ctx.beginPath(); ctx.rect(f.x, f.y, f.w, f.h); ctx.clip();      // a low back wall: never above its floor
    S.drawCabinet(ctx, f, calm ? 0 : drawerOpen(fx, now), calm ? fx.stack : 0); ctx.restore();
  }

  // y-sorted desks and workers: a desk sorts by its middle, a worker by its feet line, so a worker
  // facing down (top row seat) is drawn before its desk and one facing up after it
  const spots = new Map(), items = [];
  for (const [id, w] of workers) { const a = st.byId[id], at = a && spot(id, w, now); if (at) { spots.set(id, at); items.push({ k: at.y, id, a, at }); } }
  for (const f of st.office.floors) for (const s of f.sections) for (const d of s.desks) { const a = st.byId[d.id]; if (a) items.push({ k: d.anchor ? d.seatY + (d.facing === "up" ? -0.5 : 0.5) : d.y + d.h / 2, d, a }); }   // Blender: a down-facing desk hides its worker's legs
  for (const f of st.office.floors) if (f.lead && f.lead.seatX != null) {
    const ld = leadDesk(f.lead), la = leadAgent(f.lead);
    if (leadIn(f)) items.push({ k: f.lead.seatY, lead: f.lead, ld, a: la });
    if (typeof S.drawLeadDesk === "function") items.push({ k: f.lead.seatY + 0.01, leadFront: f, a: la });
  }
  if (L) for (const g of L.items) if (!g.flat && !g.hang) items.push({ k: g.anchor.y, furniture: g });
  for (const it of lifeItems(now)) items.push(it);                 // people in the lounge, the cat, letters on desks
  items.sort((p, q) => p.k - q.k);
  for (const it of items) {
    if (it.life) it.life(ctx, now);
    else if (it.furniture) LG.drawLoungeItem(ctx, it.furniture, tt, lo);
    else if (it.lead) S.drawWorker(ctx, it.lead.seatX, it.lead.seatY, it.ld, it.a, tt, { pose: "sit", still: calm, hover: st.hover === it.a.id });
    else if (it.leadFront) S.drawLeadDesk(ctx, it.leadFront, it.a, tt, { still: calm, selected: st.picked === it.a.id });
    else if (it.d) {
      const w = workers.get(it.d.id), at = spots.get(it.d.id);
      S.drawDesk(ctx, it.d, it.a, tt, {
        flash: w ? flashOf(w, now) : 0,
        mix: w ? { from: w.from, to: w.to, k: mixK(w, now) } : { from: kind(it.a).color, to: kind(it.a).color, k: 1 },
        empty: !(w && at && at.inSeat), still: calm,               // empty: its worker is away (walking or gone)
        ...(typeof FX.deskFx === "function" && FX.deskFx(it.d.id, now) || {}),
      });
    } else {
      const seat = st.office.byId[it.id]; if (!seat) continue;
      const at = it.at;
      S.drawWorker(ctx, at.x, at.y, seat.desk, it.a, tt, { pose: at.pose, facing: at.facing, walkT: calm ? 0 : at.walkT, dip: calm ? 0 : at.dip, alpha: at.alpha, still: calm, empty: !at.inSeat, fire: at.fire, box: at.box, carry: at.carry, cheer: at.cheer, hover: st.hover === it.id });
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  }

  if (L) { LG.drawLoungeDoor(ctx, L, calm ? 0 : doorOpen(fxFor(LOUNGE), now)); LG.drawLoungeLights(ctx, L, tt, lo); }

  for (const p of papers) {
    const L = st.office.byId[p.id]; if (!L) continue;
    const k = (now - p.t0) / FLY; if (k < 0 || k >= 1) continue;
    const e = easeOutCubic(k), d = L.desk, c = L.floor.cabinet, x0 = d.x + d.w / 2, y0 = d.y + d.h / 2;
    const mx = (x0 + c.x) / 2, my = Math.max(L.floor.y + 8, (y0 + c.y) / 2 - Math.max(24, 0.35 * Math.hypot(c.x - x0, c.y - y0))), u = 1 - e;   // arc stays inside its floor
    const x = u * u * x0 + 2 * u * e * mx + e * e * c.x, y = u * u * y0 + 2 * u * e * my + e * e * c.y;
    S.drawPaper(ctx, Math.round(x / st.sc) * st.sc, Math.round(y / st.sc) * st.sc, e * 1.25 * Math.PI * 2, 1 - 0.15 * e);
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  drawLinks(now, calm);
  if (!calm) { drawCarried(spots); drawFlights(now); }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  if (typeof FX.drawFx === "function") { ctx.save(); FX.drawFx(ctx, now, spots, calm, { fxFrames: FX_FRAMES }); ctx.restore(); }
  drawLifeOver(ctx, now);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";

  S.drawVignette(ctx, W, H);

  // Labels after the vignette so it never dims them; their boxes keep link chips off them
  const labelBoxes = [];
  for (const f of st.office.floors) for (const s of f.sections) labelBoxes.push({ x: s.x, y: s.y - 4, w: Math.min(s.w, 260), h: (s.band || 28) + 6 });
  for (const f of st.office.floors) for (const s of f.sections) for (const d of s.desks) {
    const a = st.byId[d.id]; if (!a) continue;
    const box = S.drawPlate(ctx, d, a, { selected: d.id === st.picked, hover: d.id === st.hover, maxW: (plateW.get(d.id) || {}).w, top: (plateW.get(d.id) || {}).top, plateH: st.office.plateH });
    if (box && Number.isFinite(box.x)) labelBoxes.push(box);
  }
  st.labelBoxes = labelBoxes;
  if (L) {
    const here = loungeWorkers(now), moves = (p) => p.moving || p.pose === "walk";
    S.drawTags(ctx, here.filter((p) => !moves(p) && p.alpha >= 1 && st.byId[p.id]).map((p) => ({ ...p, selected: p.id === st.picked, hover: p.id === st.hover })), L.zoom, { passing: here.filter(moves) });
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  if (typeof LFX.drawLinkChips === "function") { ctx.save(); LFX.drawLinkChips(); ctx.restore(); }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";

  // UI: hover shows name and activity; the followed agent shows its latest words
  const headTop = (x, y, desk, a, o) => { const h = typeof S.workerHead === "function" ? S.workerHead(ctx, x, y, desk, a, tt, o) : null; return h ? h.top - 4 : y - 12 * st.sc; };
  const tip = (id, text) => {
    const a = st.byId[id], L = st.office.byId[id], away = loungeAt(id, now); if (!a || !L || a.fired) return;
    if (away) { S.drawBubble(ctx, Math.round(away.x), Math.round(away.top - 4), text, color(a)); return; }
    const at = spots.get(id) || { x: L.desk.seatX, y: L.desk.seatY };
    S.drawBubble(ctx, Math.round(at.x), Math.round(headTop(at.x, at.y, L.desk, a, { pose: at.pose || "sit", facing: at.facing, still: calm, empty: at.inSeat === false })), text, color(a));
  };
  const leadTip = (id) => {
    const lf = leadFloor(id); if (!lf || !lf.office) return;
    const l = leadOf(id) || {}, lead = lf.f.lead;
    S.drawBubble(ctx, Math.round(lead.seatX), Math.round(headTop(lead.seatX, lead.seatY, leadDesk(lead), leadAgent(lead), { pose: "sit", still: calm })), `${l.name || "Lead"}: ${l.text ? clip(l.text, 70) : l.state === "working" ? "working" : "quiet"}`, "#cfe7e2");
  };
  if (st.picked && st.picked !== st.hover && st.byId[st.picked]) { const a = st.byId[st.picked]; tip(st.picked, a.said && a.break?.state !== "on" ? clip(a.said, 70) : `${a.name}: ${busyWith(a)}`); }
  else if (st.picked && st.picked !== st.hover && isLead(st.picked)) leadTip(st.picked);
  if (st.hover && st.byId[st.hover]) { const a = st.byId[st.hover]; tip(st.hover, `${a.name}: ${busyWith(a)}`); }
  else if (st.hover && isLead(st.hover)) leadTip(st.hover);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  drawFade(now);
}
// Floor focus switch: the old view, captured just before the relayout, fades out over the new one
function drawFade(now) {
  if (!st.fadeCv) return;
  const k = (now - st.fadeT0) / FOCUS_T;
  if (k >= 1 || k < 0 || st.fadeCv.width !== cv.width || st.fadeCv.height !== cv.height || still.matches) { st.fadeCv = null; return; }
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1 - easeInOutSine(k); ctx.drawImage(st.fadeCv, 0, 0); ctx.restore();
}

// ---------- loop: one rAF, paused while hidden; reduced motion redraws on change only, at most 10 fps ----------
let raf = 0, dirty = true, lastDraw = -1;
function animating(now) {
  if (st.fadeCv) return true;
  if (typeof FX.fxAnimating === "function" && FX.fxAnimating(now)) return true;
  for (const e of linkLog) if (lineAge(e, now) >= 0) return true;
  for (const w of workers.values()) if (w.phase === "fadein" || w.phase === "fadeout" || (w.mixT0 >= 0 && now - w.mixT0 < MIX)) return true;
  return false;
}
// The one you picked goes to the lounge or comes back: keep them in view
let followed = null, wasAway = false;
function follow() {
  const away = (workers.get(st.picked) || {}).phase === "away";
  if (st.picked === followed && away !== wasAway) reveal(st.picked);
  followed = st.picked; wasAway = away;
}
function frame(ms) {
  raf = 0;
  const now = ms / 1000; step(now); const alive = stepLife(now); follow();
  if (!still.matches) { draw(now); dirty = false; lastDraw = now; schedule(); return; }
  if (dirty || alive || animating(now)) {
    if (now - lastDraw >= 1 / CALM_FPS) { draw(now); dirty = false; lastDraw = now; }
    schedule();
  }
}
export function schedule() { if (!raf && !document.hidden) raf = requestAnimationFrame(frame); }
export function markDirty() { dirty = true; schedule(); }
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; } else markDirty();
});
still.addEventListener("change", () => {
  if (still.matches) calmDown();
  side(true); markDirty();
});

// the Blender sheets arrive after the first frame: lay the office out again with them, then redraw
const onArt = () => { const was = st.office; relayout(); if (was === st.office) buildStatic(); markDirty(); };   // the same plan, with sheets it was drawn without
const artDone = () => { if (artWait) { artWait = false; cleared = true; onArt(); } };
A.ready.then(artDone, artDone); setTimeout(artDone, 5000);          // failed or very slow: the pixel art after all
A.onArtLoad(onArt); document.addEventListener("office:art", markDirty);
document.addEventListener("office:static", () => { buildStatic(); markDirty(); });
initControls(); initCommand(); document.querySelector(".bar .tools").append(initMixer()); size(); side(true);
const es = new EventSource("/events");
es.onmessage = (e) => { offline(false); st.data = JSON.parse(e.data); st.offset = Date.now() - st.data.now; sync(); };
es.onerror = () => offline(true);
// Without the server the office stands still: say so over the plan, not just in the bar (a short hiccup is not worth it)
let lost = 0;
function offline(on) {
  if (!on) { clearTimeout(lost); lost = 0; $("offline").hidden = true; document.body.classList.remove("offline"); return; }
  if (lost) return;
  lost = setTimeout(() => {
    $("offline").firstChild.textContent = es.readyState === EventSource.CLOSED ? "The office does not let this page in any more. Open the link it printed when it started." : "The office server is not answering. What you see is from before. Trying again.";
    $("offline").hidden = false; document.body.classList.add("offline");
  }, 1200);
}
