// The floor dropdown in the top bar: which floor is in view, a list you can search, and a way to delete one.
// Deleting takes a floor out of the office; the server never touches the folder, and says no while somebody works there.
import { st, $, el, projectName } from "./state.js";
import { patch, h } from "./panel-dom.js";
import { post } from "./api.js";
import { LOUNGE } from "./layout.js";
import { projects, floorsInView, goToFloor, toast } from "./controls.js";
import { projectForm } from "./panel.js";

const BIN = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/></svg>';
const ALL = "";                  // the row for every floor
let box, search, list, at = 0, rows = [], asking = null, busy = false, seen = null;

const open = () => !!box && !box.hidden;
const inView = () => (st.focus && st.focus !== LOUNGE ? [st.focus] : floorsInView());
const onFloor = (p) => st.data.agents.filter((a) => projectName(a) === p && a.state !== "done" && !a.fired);
const stuck = (p) => st.data.agents.find((a) => projectName(a) === p && !a.fired && (a.state === "working" || a.hired && a.state !== "done"));

// what the button says
export function floorsUi() {
  const b = $("floorBtn"), F = projects(), shown = inView(), one = shown.length === 1;
  const text = !F.length ? "No floors" : one ? shown[0] : shown.length === F.length ? "All floors" : `${shown[0]} and ${shown.length - 1} more`;
  if (b.firstChild.textContent !== text) { b.firstChild.textContent = text; b.title = `${text}. Click to go to another floor`; }
  b.setAttribute("aria-expanded", String(open()));
}
function draw() {
  seen = st.data;
  const F = projects(), W = search.value.toLowerCase().split(/\s+/).filter(Boolean), shown = inView();
  rows = F.filter((p) => W.every((w) => p.toLowerCase().includes(w))); if (!W.length && F.length > 1 && st.perPage !== 1) rows.unshift(ALL);
  at = Math.max(0, Math.min(at, rows.length - 1)); if (asking && !F.includes(asking)) asking = null;
  patch(list, rows.length ? rows.map((p, i) => {
    if (p && p === asking) {
      const who = stuck(p);
      return h("ask:" + p, "div", { cls: "ask", attrs: { role: "group" } },
        h("q", "p", { text: who ? `${who.name} is still working in ${p}. Wait until they are done, or fire them first.` : `Delete ${p} from the office? The folder and its files stay.` }),
        who ? null : h("yes", "button", { cls: "danger", text: busy ? "Deleting" : "Delete", attrs: { type: "button" }, click: () => remove(p) }),
        h("no", "button", { text: who ? "Close" : "Cancel", attrs: { type: "button" }, click: () => { asking = null; draw(); search.focus(); } }));
    }
    const n = onFloor(p).length;
    return h("f:" + p, "div", { cls: "floorRow" },
      h("go", "div", { cls: "go", attrs: { role: "option", id: "floorOpt" + i, "aria-selected": String(i === at), "aria-current": p ? shown.length === 1 && shown[0] === p ? "true" : null : null }, click: () => choose(p) },
        h("n", "b", { text: p || "All floors" }), h("w", "span", { text: p ? (n ? `${n} at work` : "nobody at work") : `${F.length} floors` })),
      p ? h("del", "button", { cls: "del", html: BIN, attrs: { type: "button", "aria-label": `Delete ${p}`, title: "Delete this floor" }, click: () => { asking = p; draw(); list.querySelector(".ask button:last-child")?.focus(); } }) : null);
  }) : [h("none", "p", { cls: "none", text: F.length ? "No floor by that name." : "No floors yet. Press New project." })]);
  search.setAttribute("aria-activedescendant", rows.length ? "floorOpt" + at : "");
}
function choose(p) { close(true); goToFloor(p || null); }
async function remove(p) {
  if (busy) return; busy = true; draw();
  const r = await post("project", { op: "remove", project: p }); busy = false; asking = null;
  toast(r.ok ? `${p} is deleted from the office. The folder is still there.` : r.error || "That did not work.", !r.ok);
  if (open()) { draw(); search.focus(); }
}
function place() {
  const b = $("floorBtn").getBoundingClientRect(); box.style.left = Math.max(8, Math.min(b.left, innerWidth - box.offsetWidth - 8)) + "px"; box.style.top = b.bottom + 6 + "px";
  list.style.maxHeight = Math.max(140, Math.min(460, innerHeight - b.bottom - 170)) + "px";
}
function show() {
  box.hidden = false; search.value = ""; asking = null; at = 0; draw(); at = Math.max(0, rows.indexOf(inView().length === 1 ? inView()[0] : ALL)); draw(); place(); floorsUi();
  document.getElementById("floorOpt" + at)?.scrollIntoView({ block: "nearest" }); search.focus();
}
function close(back) { if (!open()) return; box.hidden = true; asking = null; floorsUi(); if (back) $("floorBtn").focus({ preventScroll: true }); }
function key(e) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (e.key === "Escape") { if (asking) { asking = null; draw(); search.focus(); } else close(true); }
  else if (e.target !== search) return;
  else if (step) { at = (at + step + rows.length) % Math.max(1, rows.length); draw(); document.getElementById("floorOpt" + at)?.scrollIntoView({ block: "nearest" }); }
  else if (e.key === "Enter") { if (!e.isComposing && rows.length) choose(rows[at]); }
  else return;
  e.preventDefault(); e.stopPropagation();
}
export function initFloors() {
  box = el("div", null, "floorBox"); box.hidden = true; box.id = "floorBox";
  search = el("input"); search.type = "text"; search.placeholder = "Find a floor"; search.autocomplete = "off"; search.spellcheck = false;
  for (const [k, v] of Object.entries({ role: "combobox", "aria-label": "Find a floor", "aria-expanded": "true", "aria-controls": "floorList" })) search.setAttribute(k, v);
  list = el("div", null, "floorList"); list.id = "floorList"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Floors");
  const add = el("button", "New project", "add"); add.type = "button"; add.addEventListener("click", () => { close(); projectForm(); });
  box.append(search, list, add); document.body.append(box);
  $("floorBtn").addEventListener("click", () => (open() ? close(true) : show()));
  search.addEventListener("input", () => { at = 0; asking = null; draw(); }); box.addEventListener("keydown", key);
  addEventListener("pointerdown", (e) => { if (open() && !box.contains(e.target) && !$("floorBtn").contains(e.target)) close(); }, true);
  addEventListener("resize", () => { if (open()) place(); });
  setInterval(() => { if (open() && !document.hidden && seen !== st.data) draw(); }, 400);
  floorsUi();
}
