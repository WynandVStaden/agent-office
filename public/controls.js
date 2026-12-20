// Top-bar buttons and input: floor focus and the break room ("lounge" in the code), the View menu (links, text size,
// legend), pointer hover and clicks on the canvas, keyboard shortcuts, the right-click menus, toasts and the New task
// dialog. The floor dropdown itself is floors.js.
import { KIND, DEPTS, DEPT_ORDER, STATE_COLOR } from "./kinds.js";
import * as S from "./sprites.js";
import { st, $, cv, still, store, workers, clock, el, isLead, leadIn, projectName, ownFloors, isIdle, freeStaff } from "./state.js";
import { linkColor } from "./linkfx.js";
import { spot } from "./motion.js";
import { loungeWorkers } from "./life.js";
import { LOUNGE } from "./layout.js";
import { pick, pickSection, pickLounge, back, side, askFire, canFire, sectionForm, panelFocused } from "./panel.js";
import { writeTo } from "./command.js";
import { nextStation } from "./sound.js";
import { post } from "./api.js";
import { pageOf, turnTo, PER_PAGE } from "./pages.js";
import { openStaff, keepAgent, staffOf } from "./staff.js";
import { floorsUi, initFloors } from "./floors.js";
import { relayout, markDirty } from "./app.js";

// ---------- legend: monitor colours with their glyphs, department colours, plate states ----------
// 5x5 glyphs (1 = lit). sprites.js may export GLYPH in the same shape; then the legend uses its exact bitmaps.
export const OWN_GLYPH = {
  think: ["00000", "00000", "10101", "00000", "00000"],
  read: ["11111", "00000", "11110", "00000", "11100"],
  edit: ["00011", "00111", "01110", "11100", "10000"],
  run: ["10000", "11000", "11100", "11000", "10000"],
  test: ["00000", "00001", "00010", "10100", "01000"],
  git: ["11110", "10011", "11111", "10001", "11111"],
  web: ["01110", "10101", "11111", "10101", "01110"],
  report: ["11111", "11011", "10101", "10001", "11111"],
};
export const glyphRows = (k) => { const g = S.GLYPH && S.GLYPH[k]; return Array.isArray(g) && g.length && typeof g[0] === "string" ? g : OWN_GLYPH[k]; };
export function glyphSvg(k, col) {
  let r = "";
  (glyphRows(k) || []).forEach((row, y) => [...row].forEach((c, x) => { if (c !== "0" && c !== "." && c !== " ") r += `<rect x="${x}" y="${y}" width="1" height="1"/>`; }));
  return `<svg class="gl" viewBox="-1 -1 7 7" width="21" height="21" shape-rendering="crispEdges" aria-hidden="true"><rect x="-1" y="-1" width="7" height="7" fill="#0c121a"/><g fill="${col}">${r}</g></svg>`;
}
$("key").innerHTML = `<button type="button">Close</button>`
  + `<div><b>Screens</b>${Object.entries(KIND).map(([k, d]) => `<span>${glyphSvg(k, d.color)}${d.label}</span>`).join("")}</div>`
  + `<div><b>Plates</b><span><i class="edge" style="border-color:${STATE_COLOR.done}"></i>finished</span><span><i class="edge" style="border-color:${STATE_COLOR.quiet}"></i>quiet</span></div>`
  + `<div><b>Links</b>${[["assign", "Lead assigns work"], ["file", "used a file another agent edited"], ["message", "direct message"], ["report", "reports to the Lead"], ["hired", "you hired"], ["fired", "you fired"]]
    .map(([k, t]) => `<span><i class="ln" style="border-color:${linkColor(k)}"></i>${t}</span>`).join("")}</div>`;

// The legend opens over the office, from the View menu; a click or Escape closes it
export function setKeyOpen(on) {
  const b = $("key").querySelector("button"), had = document.activeElement === b;
  document.body.classList.toggle("keyOpen", on); if (on) b.focus(); else if (had) $("viewBtn").focus();
}
const keyOpen = () => document.body.classList.contains("keyOpen");
$("key").addEventListener("click", () => setKeyOpen(false));

// Show links: keep the last minute of interaction lines on screen (remembered)
export function setShowLinks(on) { st.showLinks = on; store.set("agentOffice.links", on ? "1" : null); markDirty(); }

// ---------- floor focus (VR): one floor, or the lounge, fills the view so everything gets much bigger ----------
export const byBorn = (a, b) => (a.born || 0) - (b.born || 0) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
// Floors with somebody on them, with an own section or opened from the page, in order, for keys 1-9
export function projects() {
  return [...new Set([...[...st.data.agents].sort(byBorn).map(projectName), ...(st.data.sections || []).map((s) => s.project).filter(Boolean), ...ownFloors()])];
}
const shownFloor = () => { const a = st.section || st.byId[st.picked] || st.leadById[st.picked]; return a && !a.idle ? projectName(a) : null; };   // of what is in the panel
export function setFocus(p) {
  p = p || null; if (p === st.focus) return;
  snap(); if (p && p !== LOUNGE) keepPage(p);                       // leaving this floor leads back to its page
  st.focus = p; store.set("agentOffice.focus", st.focus); st.hover = st.hoverRoom = null; focusUi();
  relayout(); markDirty();
  if (p === LOUNGE) pickLounge();
  else if (st.lounge || (p && shownFloor() && shownFloor() !== p)) pick(null);   // what the panel showed is out of view
  else side();
}
function snap() {                                                    // the old view, to crossfade from
  if (!still.matches && cv.width > 1 && st.office.desk) {          // capture the old view to crossfade from
    if (!st.fadeCv) st.fadeCv = document.createElement("canvas");
    st.fadeCv.width = cv.width; st.fadeCv.height = cv.height;
    st.fadeCv.getContext("2d").drawImage(cv, 0, 0); st.fadeT0 = clock();
  } else st.fadeCv = null;
}

// ---------- floors in view: all of them, or a few at a time with pages (View menu) ----------
const keepPage = (p) => { st.pageAt = p; store.set("agentOffice.page", p); };
// The projects on the open page; the layout draws only these
export function floorsInView() {
  const r = pageOf(projects(), st.perPage, st.pageAt, st.page); st.page = r.page;
  if (r.pages > 1 && !r.shown.includes(st.pageAt)) st.pageAt = r.shown[0];
  return r.shown;
}
// To the page with this project. Does nothing when it is in view
export function showFloor(p) {
  if (!projects().includes(p) || floorsInView().includes(p)) return;
  snap(); keepPage(p); st.hover = st.hoverRoom = null; relayout(); pagerUi(); markDirty();
  if (shownFloor() && !floorsInView().includes(shownFloor())) pick(null);       // what the panel showed is out of view
}
export function setPerPage(n) {
  if (n === st.perPage) return;
  snap(); const at = (st.focus !== LOUNGE && st.focus) || shownFloor() || floorsInView()[0]; st.perPage = n; store.set("agentOffice.floors", String(n)); if (at) keepPage(at);
  if (st.focus) setFocus(null); else { relayout(); markDirty(); }
  focusUi();
}
// Next or previous page; from one floor that fills the view, the next or previous floor
function turn(dir) {
  const list = projects(); if (list.length < 2) return;
  if (st.focus && st.focus !== LOUNGE) return setFocus(turnTo(list, 1, st.focus, dir));
  if (st.focus || !st.perPage || list.length <= st.perPage) return;
  showFloor(turnTo(list, st.perPage, st.pageAt, dir));
}
// From the floor dropdown: one floor at a time goes to it, with more in view it fills the view; null: every floor
export function goToFloor(p) {
  if (!p) { if (st.focus) setFocus(null); if (st.perPage) setPerPage(0); return; }
  if (st.perPage !== 1) return setFocus(p);
  if (st.focus) setFocus(null);
  showFloor(p);
}
let alone = null;
export function pagerUi() {
  const one = st.focus && st.focus !== LOUNGE, shown = one ? [st.focus] : floorsInView(), only = st.focus !== LOUNGE && shown.length === 1 ? shown[0] : null;
  if (only !== alone) { alone = only; if (only) dispatchEvent(new CustomEvent("office:floor", { detail: only })); }   // the message bar follows
  floorsUi();
}
// Back in the panel, or Escape, from the lounge that fills the view: back to every floor
addEventListener("office:pick", (e) => { if (!e.detail && st.focus === LOUNGE) setFocus(null); });
export function focusUi() {
  pagerUi(); $("loungeBtn").setAttribute("aria-pressed", String(st.focus === LOUNGE));
}
$("loungeBtn").addEventListener("click", () => setFocus(st.focus === LOUNGE ? null : LOUNGE));
$("addSection").addEventListener("click", () => sectionForm({ project: st.focus === LOUNGE ? null : st.focus }));
// The project plaque at the top left of each floor, or its whole header band when the layout gives no plate
export function plaqueAt(x, y) {
  for (const f of st.office.floors) {
    const p = f.plate || { x: f.x, y: f.y, w: f.w, h: f.head || 28 };
    if (x >= p.x - 4 && x <= p.x + p.w + 4 && y >= p.y - 4 && y <= p.y + p.h + 4) return f.project;
  }
  return null;
}

// ---------- large text (VR): bigger page text, remembered ----------
const big = () => document.body.classList.contains("big");
export function setBig(on) {
  document.body.classList.toggle("big", on); store.set("agentOffice.bigText", on ? "1" : null);
  relayout(); markDirty();                                        // the bar changes height
}

// ---------- what is under the pointer ----------
const inBox = (b, x, y, m = 0) => !!b && x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m;
// Somebody at a desk, walking, or the lead in its glass office
function personAt(x, y, now) {
  const rad = 10 * st.sc, z = st.office.zoom;
  for (const [id, w] of workers) {
    if (w.phase === "seated" || w.phase === "gone" || w.phase === "away") continue;
    const at = st.byId[id] && spot(id, w, now); if (!at || at.inSeat) continue;
    // Blender figures: the whole body, about 48 art px up from the feet
    if (Math.hypot(at.x - x, at.y - y) < rad || (z >= 1 && Math.abs(at.x - x) < 14 * z && y < at.y + 4 && y > at.y - 48 * z)) return id;
  }
  for (const f of st.office.floors) for (const s of f.sections) for (const d of s.desks) {
    if (!d.empty && (inBox(d, x, y) || ((workers.get(d.id) || {}).phase === "seated" && Math.hypot(d.seatX - x, d.seatY - y) < rad))) return d.id;
  }
  for (const f of st.office.floors) {
    const l = f.lead; if (!l || l.seatX == null || !leadIn(f)) continue;
    const wall = l.desk && l.desk.anchor ? l.wallH || 0 : 0;
    if (Math.hypot(l.seatX - x, l.seatY - y) < rad * 1.3 || inBox({ x: l.x, y: l.y - wall, w: l.w, h: l.h + wall }, x, y)) return l.id;
  }
  return null;
}
// People first, then floor names, signs and rooms, then people in the lounge, then the lounge itself:
// { id } | { floor } | { section, hire? } | { id } | { lounge: "lounge"|"play", jukebox? } | null
export function target(x, y, now = clock()) {
  const id = personAt(x, y, now); if (id) return { id };
  const floor = plaqueAt(x, y); if (floor) return { floor };
  for (const f of st.office.floors) for (const s of f.sections) {
    if (!inBox(s, x, y) && !inBox(S.signBox(s), x, y, 4)) continue;
    return { section: { project: s.project || f.project, dept: s.dept }, hire: s.desks.some((d) => d.empty && inBox(d, x, y)) };
  }
  const L = st.office.lounge; if (!inBox(L, x, y)) return null;
  const z = L.zoom, here = loungeWorkers(now).filter((p) => Math.abs(p.x - x) < 14 * z && y < p.y + 4 && y > p.top).sort((a, b) => b.y - a.y)[0];
  if (here) return { id: here.id };
  return { lounge: inBox(L.rooms.play, x, y) ? "play" : "lounge", jukebox: L.items.some((i) => i.kind === "jukebox" && inBox(i, x, y)) };
}
// A double click (a habit, and easy to do in a headset) counts as one: the second half must not undo the
// first, or press what has just come up under the pointer. Slower clicks in a row all count.
let lastClick = 0, quick = false;
const twice = (e) => quick && e.detail > 1;
addEventListener("click", (e) => {
  quick = e.timeStamp - lastClick < 320; if (e.detail) lastClick = e.timeStamp;
  if (twice(e) && e.target.closest?.("#who button, #loungeBtn, #floorBtn, #viewBtn, #soundBtn, #command .to, #command .mic")) { e.stopPropagation(); e.preventDefault(); }
}, true);
const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const roomKey = (r) => (!r ? "" : r.lounge || r.section.project + "/" + r.section.dept);

function hover(t) {
  const id = (t && t.id) || null, room = t && (t.section || t.lounge) ? t : null;
  cv.style.cursor = t ? "pointer" : "default";
  if (id === st.hover && roomKey(room) === roomKey(st.hoverRoom)) return;
  if (roomKey(room) !== roomKey(st.hoverRoom)) st.hoverT0 = clock();
  st.hover = id; st.hoverRoom = room; markDirty();
}
let mouse = null;                                                  // people walk and the plan scrolls under a pointer that stands still
cv.addEventListener("pointermove", (e) => { mouse = e; hover(target(...local(e))); });
cv.addEventListener("pointerleave", () => { mouse = null; hover(null); });
$("plan").addEventListener("scroll", () => mouse && hover(target(...local(mouse))), { passive: true });
cv.addEventListener("click", (e) => {
  if (twice(e) && !(target(...local(e)) || {}).jukebox) return;
  const t = target(...local(e)) || {};
  if (t.floor) setFocus(st.focus === t.floor ? null : t.floor);
  else if (t.id) pick(t.id, false);
  else if (t.hire) openHire(t.section);
  else if (t.section) pickSection(t.section, false);
  else if (t.jukebox) { const name = nextStation(); if (name) toast("Now playing: " + name); }
  else if (t.lounge || st.focus === LOUNGE) pickLounge(false);
  else pick(null, false);
});
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (modalOpen()) return;                                         // dialogs and the menus handle their own keys
  const k = e.key.toLowerCase();
  if (k === "escape") { if (keyOpen()) setKeyOpen(false); else if (!back(panelFocused()) && st.focus) setFocus(null); }
  else if (k === "0") setFocus(null);
  else if (/^[1-9]$/.test(k)) { const p = projects()[+k - 1]; if (p) setFocus(p); }
  else if (k === "arrowright" || k === "arrowleft") turn(k === "arrowright" ? 1 : -1);
  else if (k === "l") setFocus(st.focus === LOUNGE ? null : LOUNGE);
  else if (k === "h") { e.preventDefault(); openHire(); }
  else if (k === "f" && canFire(st.byId[st.picked])) { e.preventDefault(); askFire(st.picked); }
});

// Remembered large text, and the focus buttons, on load (app.js calls this before the first layout)
export function initControls() {
  if (store.get("agentOffice.bigText") === "1") document.body.classList.add("big");
  initFloors(); focusUi();
}
// The bar can wrap onto another line (stat text, floor name, large text): the office below must move
if (typeof ResizeObserver === "function") new ResizeObserver(() => { relayout(); markDirty(); }).observe($("bar"));


// ---------- toasts: short status lines at the bottom, errors stay longer ----------
export function toast(text, bad) {
  const box = $("toasts"); if (!box) return;
  const t = el("div", text, "toast" + (bad ? " bad" : "")); if (bad) t.setAttribute("role", "alert");
  box.append(t); while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), still.matches ? 0 : 350); }, bad ? 8000 : 5000);
}

// ---------- dialogs: native <dialog> (modal, Esc closes), focus kept inside, focus restored after ----------
const FOCUSABLE = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const opener = new Map();
export const modalOpen = () => !!document.querySelector("dialog.dlg[open]") || !$("ctxMenu").hidden;
function openDlg(d, first, back) {
  closeMenu(false);
  opener.set(d, back && typeof back.focus === "function" ? back : document.activeElement);
  if (typeof d.showModal === "function") { if (!d.open) d.showModal(); } else d.setAttribute("open", "");
  (first || d.querySelector(FOCUSABLE))?.focus();
}
function closeDlg(d) {
  if (typeof d.close === "function" && d.open) d.close(); else d.removeAttribute("open");
}
for (const d of document.querySelectorAll("dialog.dlg")) {
  d.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!d.dataset.busy) closeDlg(d); return; }
    if (e.key !== "Tab") return;
    const f = [...d.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null); if (!f.length) return;
    const a = f[0], z = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === a || !d.contains(document.activeElement))) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && (document.activeElement === z || !d.contains(document.activeElement))) { e.preventDefault(); a.focus(); }
  });
  d.addEventListener("cancel", (e) => { if (d.dataset.busy) e.preventDefault(); });
  d.addEventListener("close", () => { const o = opener.get(d); opener.delete(d); if (o && o.isConnected && typeof o.focus === "function") o.focus(); });
  d.addEventListener("mousedown", (e) => { if (e.target === d && e.detail < 2 && !d.dataset.busy) { e.preventDefault(); closeDlg(d); } });   // beside the dialog
}
function busy(d, on, btns) { if (on) d.dataset.busy = "1"; else delete d.dataset.busy; for (const b of btns) b.disabled = on; }

// ---------- small menus: the View button, and a right click on a person or a room ----------
const menu = $("ctxMenu");
export function closeMenu(refocus) {
  if (menu.hidden) return;
  menu.hidden = true; menu.replaceChildren();
  if (menu._from && menu._from.hasAttribute("aria-expanded")) menu._from.setAttribute("aria-expanded", "false");
  if (refocus && menu._from && menu._from.isConnected) menu._from.focus();
}
// items: [text, run, { danger, off, on, pick }]; on = a switch with that state, pick = one of a few choices; just a text is a heading
function openMenu(items, x, y, from = document.activeElement) {
  closeMenu(false);
  for (const [text, run, o = {}] of items.filter(Boolean)) {
    if (!run) { const h = el("div", text, "menuHead"); h.setAttribute("role", "presentation"); menu.append(h); continue; }
    const b = el("button", text, o.danger ? "danger" : ""); b.type = "button"; b.tabIndex = -1; b.disabled = !!o.off;
    b.setAttribute("role", o.on == null ? "menuitem" : o.pick ? "menuitemradio" : "menuitemcheckbox"); if (o.on != null) b.setAttribute("aria-checked", String(o.on));
    b.addEventListener("click", () => { closeMenu(o.on != null); run(); }); menu.append(b);
  }
  menu._from = from; menu.hidden = false;
  menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4)) + "px";
  menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4)) + "px";
  (menu.querySelector("button:not([disabled])") || menu.firstChild).focus();
}
$("viewBtn").addEventListener("click", (e) => {
  const b = e.currentTarget, r = b.getBoundingClientRect(); if (!menu.hidden && menu._from === b) { closeMenu(true); return; }
  openMenu([["Large text", () => setBig(!big()), { on: big() }], ["Show links", () => setShowLinks(!st.showLinks), { on: st.showLinks }], ["What the colours mean", () => setKeyOpen(!keyOpen()), { on: keyOpen() }],
    ["Floors in view"], ...PER_PAGE.map((n) => [n ? String(n) : "All", () => setPerPage(n), { on: st.perPage === n, pick: true }])], r.left, r.bottom + 6, b);
  b.setAttribute("aria-expanded", "true");
});
async function giveBreak(who, on) { const r = await post("break", { ...who, on, ...(on ? { minutes: 10 } : {}) }); if (!r.ok) toast(r.error || "That did not work.", true); }
const breakItem = (people, who) => { const off = people.some((a) => a.break); return [off ? "Back to work" : "Take a break", () => giveBreak(who, !off), { off: !people.some((a) => a.state !== "done" && !a.fired) }]; };
function personMenu(id) {
  const a = isLead(id) ? st.leadById[id] : st.byId[id]; if (!a) return null;
  const free = freeStaff().some((s) => s.id === a.staff) && st.figures.get(a.staff) === id, job = ["Give a job", () => openStaff(a.staff, { project: st.focus === LOUNGE ? null : st.focus || floorsInView()[0] })];
  if (isIdle(id)) return [[`Open ${a.name}`, () => pick(id, false)], job, ["Staff profile", () => openStaff(a.staff)]];
  return [[`Open ${a.name || "Lead"}`, () => pick(id, false)], staffOf(a) ? ["Staff profile", () => openStaff(a.staff)] : !isLead(id) && !a.fired && ["Make permanent", () => keepAgent(a)], free && job, ["Message", () => { pick(id, false); writeTo(id); }, { off: a.canMessage === false }], breakItem([a], { id }),
    isLead(id) ? null : [a.fired ? "Was fired" : "Fire", () => askFire(id), { danger: true, off: !canFire(a) }]];
}
function roomMenu(s) {
  const own = (st.data.sections || []).find((c) => c.id === s.dept), here = st.data.agents.filter((a) => projectName(a) === s.project && a.dept === s.dept);
  return [[`Open ${(DEPTS[s.dept] || DEPTS.general).label}`, () => pickSection(s, false)], ["New task here", () => openHire(s)], breakItem(here, s), own ? ["Edit section", () => sectionForm(own)] : null];
}
cv.addEventListener("contextmenu", (e) => {
  const t = target(...local(e)) || {}, items = t.id ? personMenu(t.id) : t.section ? roomMenu(t.section) : null;
  if (!items) { closeMenu(false); return; }
  e.preventDefault(); openMenu(items, e.clientX, e.clientY);
});
menu.addEventListener("keydown", (e) => {
  const items = [...menu.querySelectorAll("button:not([disabled])")], i = items.indexOf(document.activeElement);
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
  else if (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  else if (e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
});
addEventListener("pointerdown", (e) => { if (!menu.hidden && !menu.contains(e.target) && !(menu._from === $("viewBtn") && menu._from.contains(e.target))) closeMenu(false); }, true);
addEventListener("blur", () => closeMenu(false));
addEventListener("resize", () => closeMenu(false));

// ---------- hire ----------
// Floors a hire can go to: view().projects [{ project, hasCwd }] when the server sends it, else every
// floor on screen (the server still checks it knows that project's folder)
export function hireProjects() {
  const P = Array.isArray(st.data.projects) ? st.data.projects : null;
  if (P) return P.filter((p) => p && p.project && p.hasCwd !== false).map((p) => p.project);
  return [...new Set(st.data.agents.map((a) => a.project).filter(Boolean))];
}
const NAME_RE = /^[A-Za-z0-9 -]{1,24}$/;
const fill = (sel, list, want) => {                                // list: [value, text]
  sel.replaceChildren(...list.map(([v, text]) => { const o = el("option", text); o.value = v; return o; }));
  const v = want.find((w) => list.some(([k]) => k === w)); if (v != null) sel.value = v;
};
// Every section this floor can have, the user's own ones included
const fillDepts = (want) => fill($("hireDept"), DEPT_ORDER.filter((k) => !DEPTS[k].project || DEPTS[k].project === $("hireProject").value).map((k) => [k, DEPTS[k].label]), [want, "general"]);
function fillHire(o) {
  const list = hireProjects(), a = st.byId[st.picked] || {}, s = st.section || {};
  fill($("hireProject"), list.map((p) => [p, p]), [o.project, s.project, st.focus, a.project, st.perPage === 1 ? floorsInView()[0] : null, $("hireProject").value]);
  fillDepts(o.dept || (o.project ? null : s.dept));
  const none = !list.length;
  $("hireForm").classList.toggle("none", none); $("hireCancel").textContent = none ? "Close" : "Cancel"; $("hireProject").disabled = none; $("hireGo").disabled = none;
  $("hireNote").textContent = none ? "No floor on screen has a known project folder yet, so there is nowhere to work. Press New project first."
    : st.data.demo ? "Demo: only for show. Nothing real is started."
    : "Starts a real Claude Code run in that project's folder. It works on its own, in auto permission mode.";
  fillWho();
}
// Who does it: somebody free in the break room, unless the user wants somebody new
const FREE = "", NEW = "+";
function fillWho() {
  const S = freeStaff(), was = $("hireWho").value;
  fill($("hireWho"), [[FREE, S.length ? "Whoever is free in the break room" : "Somebody new (nobody is free)"], ...S.map((s) => [s.id, `${s.name}, ${(DEPTS[s.dept] || DEPTS.general).label}`]), ...(S.length ? [[NEW, "Somebody new"]] : [])], [was, FREE]);
  nameRow();
}
const isNew = () => $("hireWho").value === NEW || !freeStaff().length && $("hireWho").value === FREE;
const many = () => Math.round(+$("hireMany").value) || 1;
// a name is for one new person; several come from whoever is free, then new people
const nameRow = () => { const one = $("hireWho").value === FREE || $("hireWho").value === NEW; $("hireManyRow").hidden = !one; $("hireNameRow").hidden = !isNew() || many() > 1; };
$("hireMany").addEventListener("input", nameRow);
$("hireWho").addEventListener("change", () => { const s = freeStaff().find((x) => x.id === $("hireWho").value); if (s) fillDepts(s.dept); nameRow(); });     // they sit in their own section, unless the user says otherwise
// o: { project, dept } picked beforehand
export function openHire(o = {}) {
  $("hireWho").value = FREE; $("hireMany").value = "1"; fillHire(o); $("hireErr").textContent = ""; countTask();
  openDlg($("hireDlg"), $("hireProject").disabled ? $("hireCancel") : $("hireTask"));
}
$("hireProject").addEventListener("change", () => fillDepts($("hireDept").value));
function countTask() { $("hireCount").textContent = `${$("hireTask").value.length} / 2000`; }
$("hireTask").addEventListener("input", countTask);
$("hireBtn").addEventListener("click", () => openHire());
$("staffBtn").addEventListener("click", () => openStaff());
$("hireCancel").addEventListener("click", () => closeDlg($("hireDlg")));
$("hireForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const d = $("hireDlg"); if (d.dataset.busy) return;
  const project = $("hireProject").value, dept = $("hireDept").value, task = $("hireTask").value.trim(), who = $("hireWho").value, n = $("hireManyRow").hidden ? 1 : many(), name = isNew() && n === 1 ? $("hireName").value.trim() : "";
  const err = (m, f) => { $("hireErr").textContent = m; if (f) f.focus(); };
  if (!project) return err("Pick a floor.", $("hireProject"));
  if (!DEPTS[dept]) return err("Pick a section.", $("hireDept"));
  if (!task) return err("Write down what should be done.", $("hireTask"));
  if (task.length > 2000) return err("The task is too long (2000 characters at most).", $("hireTask"));
  if (!(n >= 1 && n <= 6)) return err("How many: 1 to 6. At most 6 hires work at once.", $("hireMany"));
  if (name && !NAME_RE.test(name)) return err("A name may only have letters, digits, spaces and dashes (24 at most).", $("hireName"));
  err("");
  const btns = [$("hireGo"), $("hireCancel")];
  busy(d, true, btns); $("hireGo").textContent = "Starting";
  const body = { project, dept, task }; if (name) body.name = name; if (who === NEW) body.fresh = true; else if (who) body.staff = who;
  // several: one after another, so each free employee is taken once; one line each when there is a line per person
  const lines = task.split("\n").map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, "").trim()).filter(Boolean), each = n > 1 && lines.length === n ? lines : null, R = [];
  for (let i = 0; i < n; i++) { const r = await post("hire", { ...body, task: each ? each[i] : task }); R.push(r); if (!r.ok) break; }
  busy(d, false, btns); $("hireGo").textContent = "Start";
  const good = R.filter((r) => r.ok), bad = R.find((r) => !r.ok), why = bad && (bad.error || "The office refused this. Reload the page and try again.");
  if (!good.length) { err(why); fillWho(); return; }
  closeDlg(d); $("hireTask").value = ""; $("hireName").value = ""; countTask();
  const r = good[0];
  if (n === 1) toast(r.fresh ? `${r.name} is new on the staff and starts in ${project}.` : `${r.name} leaves the break room and starts in ${project}.`);
  else toast(`${good.length} of ${n} start in ${project}: ${good.map((x) => x.name).join(", ")}.`);
  if (bad) toast(`${n - good.length} could not start: ${why}`, true);
  markDirty();
});
