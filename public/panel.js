// The side panel. One view at a time: the overview (floors), a floor (its sections), a section (people,
// finished tasks, updates), a person, a lead, the break room ("lounge" in the code), or the form for an own section. This file is
// also the only place that changes what is picked (st.picked, st.section, st.lounge, st.target); it then
// fires "office:pick" on window.
// Views return plain descriptions that patch() applies in place. While the mouse is in the panel lists
// keep their rows and order (text still updates) and count what is waiting as "3 new", so nothing moves
// under the pointer. The buttons sit in a dock at the bottom.
import { st, $, el, linkLog, short, mins, dept, isLead, leadOf, nameOf, projectName, resting, ownFloors, isIdle, freeStaff } from "./state.js";
import { DEPTS, DEPT_ORDER } from "./kinds.js";
import { DEPT_ICON } from "./pixels.js";
import * as Controls from "./controls.js";
import { markDirty, reveal } from "./app.js";
import { post } from "./api.js";
import { cheer, loungeAt, pastime } from "./life.js";
import { writeTo, drafting } from "./command.js";
import { patch, h } from "./panel-dom.js";
import { openStaff, keepAgent, staffOf } from "./staff.js";

export const aside = document.querySelector("aside"), who = $("who"), feed = $("feed");
if (feed) feed.hidden = true;
const BREAK_MIN = 10, PRAISE = "Nice work, thank you. Carry on.";
const FIRST = { updates: 10, steps: 8, people: 8, finished: 3, news: 6, messages: 3 };

export const panelFocused = () => { const f = document.activeElement; return !!f && f !== document.body && aside.contains(f); };
const serverNow = () => Date.now() - st.offset;
const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const tally = (A) => parts(A).map((t) => t.replaceAll(" ", "\u00a0")).join(", ");
const parts = (A) => {
  const b = A.filter((a) => a.break?.state === "on").length, w = A.filter((a) => a.state === "working").length - b, d = A.filter((a) => a.state === "done").length, q = A.length - w - b - d;
  return [w > 0 || !A.length ? `${w} working` : "", b && `${b} on a break`, d && `${d} finished`, q > 0 && `${q} quiet`].filter(Boolean);
};
const atWork = (a) => a.state !== "done" && !a.fired;
const customs = () => st.data.sections || [];
const sectionLabel = (id) => (customs().find((s) => s.id === id) || DEPTS[id] || { label: "Section" }).label;
const labelOf = (a) => customs().find((s) => s.id === a.dept)?.label || dept(a).label;
const inSection = (s) => (a) => projectName(a) === s.project && a.dept === s.dept;
const sameSection = (a, b) => !!a && !!b && a.project === b.project && a.dept === b.dept;

let statText = null;
export function stats() {
  const A = st.data.agents, P = parts(A);
  if (P.join("|") !== statText) { statText = P.join("|"); $("stat").replaceChildren(...P.map((t) => el("span", t))); }     // every update, mostly the same: no new nodes then
  $("empty").hidden = A.length > 0 || ownFloors().length > 0;
}

// ---------- what is picked ----------
let came = null;                 // the section (or "lounge") a person was opened from: Back goes there
let formFrom = null;              // the button that opened the section form
let form = null, ask = null;     // the open section form; the question open in the dock ("fire", "remove")
function go({ picked = null, section = null, lounge = false } = {}, viaKeyboard, land = []) {
  Object.assign(st, { picked, section, lounge }); if (st.target && st.target.id !== picked && !drafting()) st.target = null;   // a half-written message keeps its receiver
  form = ask = null; if (!picked && /^[pl]:/.test(view)) view = "";      // left on purpose: side() must not go back by itself
  const home = isIdle(picked) ? null : section ? section.project : st.byId[picked] || leadOf(picked) ? projectName(st.byId[picked] || leadOf(picked)) : null;
  if (st.focus && home && st.focus !== home && !(st.focus === "@lounge" && loungeAt(picked))) Controls.setFocus(st.focus === "@lounge" ? null : home);   // they are on another floor: go there
  else if (!st.focus && home && !(picked && loungeAt(picked))) Controls.showFloor(home);             // or on another page
  side(); reveal(picked); markDirty();
  if (viaKeyboard) (land.map(find).find(Boolean) || who.querySelector("button"))?.focus();
  dispatchEvent(new CustomEvent("office:pick", { detail: picked ? { id: picked } : section ? { section } : lounge ? { lounge } : null }));
}
export function pick(id, viaKeyboard) {
  if (id) came = st.lounge ? "lounge" : st.section || (st.picked ? came : null);
  go({ picked: id }, viaKeyboard);
}
export function pickSection(s, viaKeyboard) { go({ section: s ? { project: s.project, dept: s.dept } : null }, viaKeyboard); }
export function pickLounge(viaKeyboard) { go({ lounge: true }, viaKeyboard); }
// One step back; false when already at the overview
export function back(viaKeyboard) {
  if (ask) { const k = ask; ask = null; side(); if (viaKeyboard) find(k)?.focus(); return true; }
  if (form) { form = null; side(); if (viaKeyboard) (formFrom?.isConnected ? formFrom : find(formFrom?.dataset.k) || who.querySelector("button"))?.focus(); return true; }
  const id = st.picked, s = st.section;
  if (id) { go(came === "lounge" ? { lounge: true } : { section: came }, viaKeyboard, [id]); came = null; return true; }
  if (s || st.lounge) { go({}, viaKeyboard, s ? ["s:" + s.dept, "f:" + s.project] : ["lounge"]); return true; }
  return false;
}
const find = (k) => [...who.querySelectorAll("button")].find((b) => b.dataset.k === k);

// ---------- what the sections did: kept here, because the server forgets people some time after they leave ----------
const past = new Map();          // agent id -> { a: last seen, steps: Map(key -> log entry) }
const PAST_MAX = 400;
function remember() {
  for (const a of st.data.agents) {
    const p = past.get(a.id) || { a: null, steps: new Map() }, same = p.a && p.a.last === a.last;
    p.a = a; past.set(a.id, p); if (same) continue;
    for (const l of a.log || []) if (l.kind === "edit" || l.kind === "test" || l.kind === "git") p.steps.set(l.t + l.kind + l.text, l);
  }
  if (past.size > PAST_MAX) for (const id of past.keys()) { if (!st.byId[id]) past.delete(id); if (past.size <= PAST_MAX) break; }
}
const SAME_MS = 3 * 60e3;
// "editing app.js" as something that happened; under --private the step is only the word
const didWhat = ({ kind, file, text }) => (kind === "edit" ? "changed " + (file || text.replace(/^editing ?/, "") || "a file")
  : kind === "test" ? (/^testing ./.test(text) ? text.replace("testing", "tested") : text === "testing" ? "ran tests" : "ran tests: " + text)
  : /^saving work/.test(text) ? text.replace("saving", "saved") : "saved work: " + text);
// Newest first: { k, id, name, text, more, t }. big = only comings and goings, for the overview
function updates(want, big) {
  const out = [];
  for (const { a, steps } of past.values()) {
    if (!want(a)) continue;
    const add = (k, t, text, more) => out.push({ k: a.id + k, id: a.id, name: a.name, t, text, more });
    if (a.fired) add("fired", a.firedAt || a.last, "was fired");
    else if (a.state === "done") add("done", a.last, a.task ? "finished: " + a.task : "finished", big ? "" : a.said);
    if (a.hired) add("hired", a.born, (staffOf(a) || {}).jobs > 1 ? "started a new job" : "was hired");
    if (big) { if (a.state === "quiet") add("quiet", a.last, "has gone quiet"); continue; }
    const open = new Map();                            // the same thing again within a few minutes is one row, which keeps its place
    for (const l of steps.values()) {
      const failed = l.ok === false; if (l.kind === "edit" && failed) continue;
      const what = l.kind + (l.file || l.text); let r = open.get(what);
      if (!r || l.t - r.t > SAME_MS) { r = { k: a.id + what + l.t, id: a.id, name: a.name, t: l.t, n: 0 }; open.set(what, r); out.push(r); }
      r.text = didWhat(l) + (++r.n > 1 ? `, ${r.n} times` : "") + (failed ? ". Ended with an error" : "");
    }
  }
  return out;
}
const newest = (rows) => rows.sort((p, q) => q.t - p.t);

// ---------- messages from the user ----------
const STATE = { waiting: "waiting for the next step", delivered: "delivered", resumed: "started work again with this", failed: "could not be delivered" };
function stateText(list) {
  if (list.length > 1) { const n = list.filter((m) => m.state === "delivered" || m.state === "resumed").length; return n === list.length ? "delivered to everyone" : `delivered to ${n} of ${list.length}`; }
  const m = list[0]; if (m.state === "failed") return STATE.failed + (m.note ? ": " + m.note : "");
  const a = st.byId[m.agentId || m.to?.id] || leadOf(m.to?.id);
  return m.state === "waiting" && a && a.state !== "working" ? "waiting until they next work" : STATE[m.state] || m.state;
}
// One row per message; a message to a whole section has a copy for each person there
function sent(want) {
  const rows = [];
  for (const m of st.data.messages || []) {
    if (!want(m)) continue;
    const r = m.group && rows.find((x) => x.group === m.group);
    if (r) { r.list.push(m); continue; }
    rows.push({ k: "m" + m.id, t: m.at, text: m.text, group: m.group, list: [m] });
  }
  return rows.map((r) => ({ k: r.k, t: r.t, name: "You", text: r.text ? "“" + r.text + "”" : "sent a message", more: stateText(r.list) }));
}
const sentTo = (id) => sent((m) => m.agentId === id || m.to?.id === id);
const sentToSection = (s) => sent((m) => (m.to?.project === s.project && m.to?.dept === s.dept) || ((a) => a && inSection(s)(a))(past.get(m.agentId || m.to?.id)?.a));

// ---------- lists that hold still under the mouse ----------
let hold = false, view = "", kept = {}, limit = {};
// rows: newest data, in order (what you just sent always shows at once). Returns what to draw: while held, the rows of before with today's text
function steady(name, rows, refresh) {
  const was = kept[name], byKey = new Map(rows.map((r) => [r.k, r]));
  if (!hold || !was || name === "messages") { kept[name] = { rows, known: new Set(byKey.keys()) }; return { rows, fresh: 0 }; }
  was.rows = was.rows.map((r) => byKey.get(r.k) || (refresh && refresh(r)) || r);
  return { rows: was.rows, fresh: rows.filter((r) => !was.known.has(r.k)).length };
}
const thaw = (change) => { if (change) change(); kept = {}; side(); };
function list(name, title, all, draw, { none, refresh } = {}) {
  const { rows, fresh } = steady(name, all, refresh), n = limit[name] || FIRST[name];
  if (!rows.length && !none) return null;           // a list that was not there waits too
  return h("list:" + name, "section", {},
    h("head", "div", { cls: "head" }, h("t", "h3", { text: title }), fresh ? btn("new", `${fresh} new`, () => thaw(), { cls: "link" }) : null),
    ...rows.slice(0, n).map(draw),
    rows.length ? null : h("none", "p", { cls: "none", text: none }),
    rows.length > n ? btn("more", rows.length - n > 15 ? "Show more" : `Show ${rows.length - n} more`, () => thaw(() => { limit[name] = n + 15; }), { cls: "link more" }) : null);
}

// ---------- pieces ----------
const btn = (k, text, run, { cls, title, off, kids = [] } = {}) => h(k, "button", { cls, text, attrs: { type: "button", title: title || null, "aria-disabled": off ? "true" : null }, click: off ? null : run }, ...kids);
const p = (k, text, cls) => h(k, "p", { text, cls });
const heading = (title, place, backTo) => h("top", "header", {}, backTo ? btn("back", "Back", backTo, { title: "Back (Esc)" }) : null, h("title", "h2", { text: title }), place ? p("place", place) : null);
const goBack = (e) => back(e.detail === 0);
const open = (id) => (e) => (st.byId[id] || leadOf(id) ? pick(id, e.detail === 0) : Controls.toast("They have left the office."));
const dock = (...kids) => h("dock", "footer", {}, ...kids);
function row(r, now) {
  const here = r.id && (st.byId[r.id] || isLead(r.id)), kids = [
    h("x", "span", { cls: "x" }, r.name ? h("n", "b", { text: r.name }) : null, h("w", "span", { text: (r.name ? " " : "") + r.text }), r.more ? h("more", "span", { cls: "more", text: r.more }) : null),
    h("t", "time", { text: mins(now - r.t) })];
  return here ? btn(r.k, null, open(r.id), { cls: "row", kids }) : h(r.k, "div", { cls: "row" }, ...kids);
}
const breakLine = (a, now) => (a.break.state === "on" ? `${pastime(a.id) || "on a break"}, back in ${mins(Math.max(0, a.break.until - now))}` : "takes a break after this step");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function nowLine(a, now) {
  return a.fired ? "was fired" : a.state === "done" ? `${a.idle ? "free" : "finished after " + mins(a.last - a.born)}${resting(a) && pastime(a.id) ? ", now " + pastime(a.id) : ""}` : a.break ? breakLine(a, now) : a.state === "quiet" ? `quiet for ${mins(now - a.last)}` : a.text || "working";
}
const person = (now) => ({ a }) => btn(a.id, null, open(a.id), { cls: "person", kids: [h("n", "b", { text: a.name }), a.task ? h("task", "span", { cls: "task", text: a.task }) : null, h("now", "span", { cls: "now", text: cap(nowLine(a, now)) })] });
const people = (A) => A.map((a) => ({ k: a.id, a }));
const freshPerson = (r) => st.byId[r.k] && { k: r.k, a: st.byId[r.k] };

// ---------- asking the server ----------
const busy = new Set();
async function send(k, what, body, done, call = () => post(what, body)) {
  if (busy.has(k)) return;
  busy.add(k); side();
  const r = await call();
  busy.delete(k);
  if (r.ok) done?.(r); else Controls.toast(r.error || "That did not work.", true);
  side();
}
const ACT = (k, text, run, o = {}) => btn(k, text, run, { ...o, off: o.off || busy.has(k) });
// Break, or back to work, for one person or lead, or for a whole section
function breakButton(A, body, one) {
  const off = A.filter((a) => a.break).length, on = !off, can = A.some(atWork);
  return ACT("break", off ? (one ? "Back to work" : "Call back") : "Break", () => send("break", "break", { ...body, on, ...(on ? { minutes: BREAK_MIN } : {}) }),
    { off: !can, title: can ? (off ? "End the break" : `${BREAK_MIN} minutes off, after the step they are on. It costs no tokens.`) : "Nobody here is working" });
}
// A question in the dock. The safe answer sits where the pointer already is, so a double click does no harm
function question(text, yes, run, k) {
  return dock(p("q", text), ACT("yes", busy.has(k) ? "One moment" : yes, run, { cls: "danger", off: busy.has(k) }), btn("no", "Cancel", goBack));
}
function asking(k) { ask = k; side(); find("no")?.focus({ preventScroll: true }); }

// ---------- overview and floor ----------
const rowLink = (k, name, text, run, title) => btn(k, null, run, { cls: "line", title, kids: [h("n", "b", { text: name }), h("w", "span", { text })] });
function overview(now) {
  const floor = st.focus && st.focus !== "@lounge" ? st.focus : null, A = st.data.agents.filter((a) => !floor || projectName(a) === floor), group = new Map();
  const by = floor ? (a) => a.dept : projectName;
  for (const a of A) group.set(by(a), [...(group.get(by(a)) || []), a]);
  if (floor) for (const s of customs()) if ((!s.project || s.project === floor) && !group.has(s.id)) group.set(s.id, []);
  if (floor) for (const d of DEPT_ORDER) if (group.has(d)) { const A = group.get(d); group.delete(d); group.set(d, A); }   // the order of the rooms
  if (!floor) for (const f of ownFloors()) if (!group.has(f)) group.set(f, []);
  const lines = steady("lines", [...group].map(([k, who]) => ({ k, who })), (r) => ({ k: r.k, who: [] })).rows.map(({ k, who }) => floor
    ? rowLink("s:" + k, sectionLabel(k), who.length ? tally(who) : "nobody yet", (e) => pickSection({ project: floor, dept: k }, e.detail === 0))
    : rowLink("f:" + k, k, who.length ? tally(who) : "nobody yet", (e) => { Controls.setFocus(k); side(); if (e.detail === 0) who0(); }, "Go to this floor"));
  const out = [...st.data.agents, ...st.leads].filter((a) => a.break).length, free = freeStaff().length;
  const bare = floor && !A.length;
  if (ask === "close") return [heading(floor, "", goBack), question(`Delete ${floor} from the office? The folder and its files stay.`, "Delete", () => send("close", "project", { op: "remove", project: floor }, () => { ask = null; Controls.setFocus(null); }), "close")];
  return [
    heading(floor || "Overview", "", floor ? (e) => { Controls.setFocus(null); side(); if (e.detail === 0) who0(); } : null),
    bare ? p("none", "Nobody works here yet. Press New task and say what to make.", "none") : lines.length ? null : p("none", "Nobody is in yet.", "none"), ...lines,
    floor ? null : rowLink("lounge", "Break room", [free && `${free} free for a job`, out && `${out} on a break`].filter(Boolean).join(", ") || "empty", (e) => pickLounge(e.detail === 0)),
    list("news", "Latest", newest([...updates((a) => !floor || projectName(a) === floor, true)]), (r) => row(r, now), { none: "Nothing to report yet." }),
    floor ? dock(ACT("hire", "New task", () => Controls.openHire({ project: floor })), ACT("add", "Add section", () => sectionForm({ project: floor })), ACT("close", "Delete floor", () => asking("close"), { off: A.some(atWork), title: A.some(atWork) ? "Somebody is still working here" : "Asks first. The folder stays" }))
      : dock(ACT("newProject", "New project", () => projectForm())),
  ];
}
const who0 = () => who.querySelector("button")?.focus();

// ---------- a section ----------
function section(now) {
  const s = st.section, mine = inSection(s), A = st.data.agents.filter(mine), own = customs().find((c) => c.id === s.dept);
  const gone = [...past.values()].map((x) => x.a).filter((a) => mine(a) && a.state === "done" && !a.fired);
  const done = gone.map((a) => ({ k: "t" + a.id, id: a.id, name: "", text: a.task || a.name, more: a.task ? a.name : "", t: a.last }));
  return [
    heading(sectionLabel(s.dept), s.project, goBack),
    !A.length ? null : p("facts", [tally(A), count(A.reduce((n, a) => n + a.edits, 0), "edit"), short(A.reduce((n, a) => n + a.tokens, 0)) + " tokens"].join(", "), "facts"),
    list("people", "People", people(A.filter(atWork)), person(now), { none: "Nobody is working here right now.", refresh: freshPerson }),
    list("finished", "Finished tasks", newest(done), (r) => row(r, now)),
    list("updates", "Updates", newest([...updates(mine), ...sentToSection(s)]), (r) => row(r, now), { none: "Nothing yet. Changed files, tests and results show up here." }),
    dock(ACT("hire", "New task", () => Controls.openHire(s)), breakButton(A, s), own ? ACT("edit", "Edit section", () => sectionForm(own)) : null),
  ];
}

// ---------- one person ----------
const jobButton = (a) => ACT("job", "Give a job", () => openStaff(a.staff, { project: Controls.projects().includes(a.project) ? a.project : null }));
const isFree = (a) => freeStaff().some((s) => s.id === a.staff);
// somebody on the staff between jobs, with no finished run on screen
function idleView(a, now) {
  const s = staffOf(a) || {};
  return [
    heading(a.name, sectionLabel(a.dept), goBack),
    btn("staff", "Staff profile", () => openStaff(a.staff), { cls: "link more" }),
    p("now", cap(nowLine(a, now)), "now"),
    p("facts", s.jobs ? `${count(s.jobs, "job")} done, the last ${mins(now - s.lastJobAt)} ago` : "No jobs yet", "facts"),
    s.about ? p("said", s.about, "said") : null,
    dock(jobButton(a)),
  ];
}
function personView(a, now) {
  const live = atWork(a), place = `${labelOf(a)}, ${projectName(a)}`;
  const steps = []; for (const l of [...(a.log || [])].reverse()) if (!steps.length || steps[steps.length - 1].text !== l.text) steps.push({ k: l.t + l.kind + l.text, text: l.text, t: l.t });
  const mates = steady("mates", colleagues(a.id)).rows;
  return [
    heading(a.name, place, goBack),
    staffOf(a) ? btn("staff", "Staff profile", () => openStaff(a.staff), { cls: "link more" })
      : a.fired ? null : btn("keepOn", "Make permanent", () => keepAgent(a), { cls: "link more", title: "Keep them on the staff, with this name and look, to give them more jobs later" }),
    a.task ? p("task", a.task, "task") : null,
    p("facts", [count(a.edits, "edit"), short(a.tokens) + " tokens", live ? mins(now - a.born) + " at work" : ""].filter(Boolean).join(", "), "facts"),
    p("now", cap(nowLine(a, now)), "now"),
    a.said && (!hold || view !== drawn || who.querySelector(".said")) ? p("said", "“" + a.said + "”", "said") : null,
    list("messages", "Your messages", newest(sentTo(a.id)), (r) => row({ ...r, name: "" }, now)),
    list("steps", "Recent steps", steps, (r) => row(r, now), { none: "No steps yet." }),
    mates.length ? h("mates", "section", { cls: "mates" }, h("head", "div", { cls: "head" }, h("t", "h3", { text: "Worked with" })), ...mates.map((m) => btn(m.k, m.name, open(m.k), { cls: "link" }))) : null,
    ask === "fire" && live ? question(`Fire ${a.name}? This stops the real agent at its next step.${staffOf(a) ? " They leave the staff, and their notes go with them." : ""}${st.data.demo ? " (Demo: nothing real is stopped.)" : ""}`, "Fire", () => send("fire", "fire", { id: a.id }, (r) => { ask = null; Controls.toast(`${r.name || a.name} was fired.`); }), "fire")
      : dock(messageButton(a), breakButton([a], { id: a.id }, true), praiseButton(a), !live && isFree(a) && st.figures.get(a.staff) === a.id ? jobButton(a) : ACT("fire", "Fire", () => asking("fire"), { off: !live, title: live ? "Asks first" : "Not working any more" })),
  ];
}
const messageButton = (a) => ACT("message", "Message", () => writeTo(a.id), { off: a.canMessage === false, title: a.canMessage === false ? "This run has ended and cannot be reached" : null });
let praised = { id: "", at: 0 };
function praiseButton(a) {
  const just = praised.id === a.id && Date.now() - praised.at < 4000;
  return ACT("praise", just ? "Praised" : "Praise", () => {
    praised = { id: a.id, at: Date.now() }; cheer(a.id); setTimeout(side, 4100);
    if (a.state === "working" && a.canMessage !== false) send("praise", "message", { to: { kind: "agent", id: a.id }, text: PRAISE }); else side();
  }, { off: just || a.fired, title: a.state === "working" ? "Sends a short thank you" : "A cheer, nothing is sent" });
}
// Who this one dealt with lately, newest first, each person once
function colleagues(id) {
  const out = new Map();
  for (let i = linkLog.length - 1; i >= 0 && out.size < 4; i--) {
    const l = linkLog[i].link; if (!l || (l.from !== id && l.to !== id)) continue;
    const other = l.from === id ? l.to : l.from; if (other && other !== "user" && !out.has(other)) out.set(other, nameOf(other));
  }
  return [...out].map(([k, name]) => ({ k, name }));
}
// Opens the person with the confirm step (also for the F key and the right-click menu)
export const canFire = (a) => !!a && !a.done && atWork(a) && !isLead(a.id);
export function askFire(id) {
  if (!canFire(st.byId[id])) return;
  if (st.picked !== id) pick(id, true);
  asking("fire");
}

// ---------- a lead: the main Claude session that started these agents ----------
function leadView(id, now) {
  const l = leadOf(id) || { id, name: "Lead", state: "quiet", text: "" }, mine = st.data.agents.filter((x) => x.lead === id);
  const reports = linkLog.filter((e) => e.link && e.link.kind === "report" && e.link.to === id).map((e) => ({ k: e.link.id, id: e.link.from, name: nameOf(e.link.from), text: "handed in a report", t: e.link.t }));
  return [
    heading(l.name || "Lead", l.project || (mine[0] && projectName(mine[0])) || "", goBack),
    p("task", "The main Claude session. It hands out the work and gets the reports.", "task"),
    p("now", cap(l.break ? breakLine(l, now) : l.state === "working" ? l.text || "working" : "quiet for a couple of minutes"), "now"),
    p("facts", "Team: " + tally(mine), "facts"),
    list("messages", "Your messages", newest(sentTo(id)), (r) => row({ ...r, name: "" }, now)),
    list("news", "Reports", newest(reports), (r) => row(r, now), { none: "No reports yet." }),
    dock(messageButton(l), breakButton([l], { id }, true)),
  ];
}

// ---------- the break room and the playground: free employees of every project, and everybody on a break ----------
function loungeView(now) {
  const off = [...st.data.agents, ...st.leads].filter((a) => a.break), fresh = (r) => { const a = st.byId[r.k] || leadOf(r.k); return a && { k: r.k, a }; };
  const ours = freeStaff().map((s) => st.byId[st.figures.get(s.id)]).filter((a) => a && a.state === "done").sort((a, b) => b.last - a.last), free = st.data.agents.filter((a) => resting(a) && !a.staff).sort((a, b) => b.last - a.last);
  const home = () => Promise.all(off.map((a) => post("break", { id: a.id, on: false }))).then((R) => R.find((r) => !r.ok) || { ok: true });
  return [
    heading("Break room", "Shared by every project", goBack),
    list("ours", "Free for a job", people(ours), ({ a }) => btn(a.id, null, open(a.id), { cls: "person", kids: [h("n", "b", { text: a.name }), h("task", "span", { cls: "task", text: labelOf(a) }), h("now", "span", { cls: "now", text: cap(pastime(a.id) || "free") })] }), { none: "Nobody is free. The next task goes to somebody new, who stays on the staff.", refresh: freshPerson }),
    off.length ? list("people", "On a break", people(off), ({ a }) => btn(a.id, null, open(a.id), { cls: "person", kids: [h("n", "b", { text: a.name || "Lead" }), h("now", "span", { cls: "now", text: a.break ? cap(breakLine(a, now)) : "Back at work" })] }), { refresh: fresh }) : null,
    free.length ? list("free", "Finished their work", people(free), person(now), { refresh: freshPerson }) : null,
    dock(ACT("hire", "New task", () => Controls.openHire()), off.length ? ACT("home", "End all breaks", () => send("home", null, null, null, home)) : null),
  ];
}

// ---------- add or edit a section of your own ----------
// sectionForm({ project }) adds one; sectionForm(customSection) or ({ id }) edits it
export function sectionForm(o = {}) {
  const own = o.id && customs().find((s) => s.id === o.id);
  if (!form) formFrom = document.activeElement;
  form = own ? { ...own } : { project: o.project || null }; ask = null; side(); $("secLabel")?.focus();
}
// A new floor: a folder the server makes, or one that is there already
export function projectForm() {
  if (!form) formFrom = document.activeElement;
  form = { id: "project", at: st.data.projectHome || "" }; ask = null; side(); $("projName")?.focus();
}
function projectView() {
  const save = () => {
    const name = $("projName").value.trim(), where = $("projWhere").value.trim();
    if (!name) { Controls.toast("Give the project a name.", true); $("projName").focus(); return; }
    send("save", "project", { op: "add", name, where }, async (r) => {
      form = null;
      for (let i = 0; i < 60 && !Controls.hireProjects().includes(r.project); i++) await new Promise((ok) => setTimeout(ok, 50));   // the floor comes with the next update
      go({}); Controls.setFocus(r.project); side();
      Controls.toast(`${r.project} is open. ${r.made ? "The folder is new" : "It uses the folder that was already there"}.`);
      Controls.openHire({ project: r.project });
    });
  };
  return [
    heading("New project", "", goBack),
    h("form", "div", { cls: "form" },
      h("l1", "label", { text: "Name", attrs: { for: "projName" } }), h("i1", "input", { attrs: { id: "projName", maxlength: "60", autocomplete: "off", spellcheck: "false", placeholder: "my-app" }, enter: save }),
      h("l2", "label", { text: "Folder it goes in", attrs: { for: "projWhere" } }), h("i2", "input", { attrs: { id: "projWhere", autocomplete: "off", spellcheck: "false", placeholder: "the usual place" }, value: form.at, enter: save }),
      p("note", "This makes a folder with that name and opens a floor for it. If the folder is already there, its floor opens and nothing in it changes.", "facts")),
    dock(ACT("save", "Open floor", save), btn("cancel", "Cancel", goBack)),
  ];
}
function formView() {
  if (form.id === "project") return projectView();
  const f = form, floors = [...new Set([...Controls.projects(), ...(f.project ? [f.project] : [])])];
  const save = () => {
    const label = $("secLabel").value.trim(), words = $("secWords").value.split(/[,\n]/).map((w) => w.trim()).filter(Boolean);
    if (!label) { Controls.toast("Give the section a name.", true); $("secLabel").focus(); return; }
    const body = { op: f.id ? "edit" : "add", label, words, project: $("secFloor").value || null, icon: f.icon || "general" };
    if (f.id) body.id = f.id;
    send("save", "section", body, (r) => {
      const floor = body.project || (st.focus !== "@lounge" && st.focus) || floors[0], at = f.id ? st.section : r.id && floor ? { project: floor, dept: r.id } : null;   // a new one: show the room
      form = null; if (at) pickSection(at);
      Controls.toast(`${label} is ${f.id ? "saved" : "ready"}.`);
    });
  };
  return [
    heading(f.id ? "Edit section" : "Add section", "", goBack),
    h("form", "div", { cls: "form" },
      h("l1", "label", { text: "Name", attrs: { for: "secLabel" } }), h("i1", "input", { attrs: { id: "secLabel", maxlength: "24", autocomplete: "off" }, value: f.label || "", enter: save }),
      h("l2", "label", { text: "Floor", attrs: { for: "secFloor" } }), h("i2", "select", { attrs: { id: "secFloor" }, value: f.project || "" }, ...["", ...floors].map((x) => h("o" + x, "option", { text: x || "Every floor", attrs: { value: x } }))),
      h("l3", "label", { text: "Sign" }), h("i3", "div", { cls: "icons", attrs: { role: "group", "aria-label": "Sign" } }, ...ICONS.map(([d, name]) => h(d, "button", { attrs: { type: "button", "aria-pressed": String((f.icon || "general") === d), "aria-label": name, title: name }, html: iconSvg(d), click: () => { f.icon = d; side(); } }))),
      h("l4", "label", { text: "Who sits here", attrs: { for: "secWords" } }), h("i4", "input", { attrs: { id: "secWords", autocomplete: "off", placeholder: "payments, invoices" }, value: (f.words || []).join(", "), enter: save }),
      p("note", "New people whose task has one of these words go to this section. You can also hire into it.", "facts")),
    ask === "remove" ? question(`Remove ${f.label}? The people in it move to General and keep working.`, "Remove", () => send("remove", "section", { op: "remove", id: f.id }, () => { form = ask = null; go({}); }), "remove")
      : dock(ACT("save", "Save", save), btn("cancel", "Cancel", goBack), f.id ? ACT("remove", "Remove section", () => asking("remove")) : null),
  ];
}
const ICONS = [["general", "Star"], ["research", "Flask"], ["frontend", "Brush"], ["backend", "Servers"], ["data", "Chart"], ["qa", "Tick"], ["security", "Shield"], ["review", "Eye"], ["docs", "Page"], ["ops", "Gear"], ["phone", "Phone"]].filter(([d]) => DEPT_ICON[d]);
const iconSvg = (d) => `<svg viewBox="0 0 7 7" width="21" height="21" shape-rendering="crispEdges" aria-hidden="true" fill="currentColor">${DEPT_ICON[d].map((r, y) => [...r].map((c, x) => (c === "#" ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : "")).join("")).join("")}</svg>`;

// ---------- drawing ----------
let seen = null, drawn = "";     // drawn: the view on screen right now
export function side() {
  if (st.data !== seen) { seen = st.data; remember(); }
  const a = st.byId[st.picked], lead = !a && isLead(st.picked), now = serverNow();
  // the person on view has left for good: back to where they were opened from
  if (!a && !lead && /^[pl]:/.test(view) && !st.section && !st.lounge) { view = ""; go(came === "lounge" ? { lounge: true } : { section: came }); came = null; return; }
  const lounge = st.lounge || st.focus === "@lounge";
  const id = form ? "form:" + (form.id || "") : a ? "p:" + a.id : lead ? "l:" + st.picked : st.section ? `s:${st.section.project}/${st.section.dept}` : lounge ? "lounge" : "o:" + (st.focus || "");
  const had = panelFocused() ? document.activeElement : null, k = had && had.dataset.k, turn = id !== view;
  if (turn) { view = id; kept = {}; limit = {}; who.replaceChildren(); }
  patch(who, form ? formView() : a ? (a.idle ? idleView : personView)(a, now) : lead ? leadView(st.picked, now) : st.section ? section(now) : lounge ? loungeView(now) : overview(now));
  drawn = view; if (turn && hold) still(true);
  if (turn) { aside.scrollTop = 0; who.classList.remove("turn"); void who.offsetWidth; who.classList.add("turn"); }
  if (had && !had.isConnected) (find(k) || who.querySelector("button"))?.focus({ preventScroll: true });
}
// The texts that can grow keep their height while the mouse is in the panel
const still = (on) => { for (const n of who.querySelectorAll(":scope > .now, :scope > .said, :scope > .facts, :scope > .line")) n.style.height = on ? n.offsetHeight + "px" : ""; };
aside.addEventListener("pointerenter", (e) => { hold = e.pointerType !== "touch"; still(hold); });
aside.addEventListener("pointerleave", () => { hold = false; still(false); side(); });
aside.addEventListener("keydown", (e) => {               // typing in a field: Escape still closes the form or question
  if (e.key === "Escape" && (form || ask)) { e.preventDefault(); e.stopPropagation(); back(true); }
});
setInterval(() => { if (!document.hidden) side(); }, 5000);               // keeps the "how long ago" times fresh; nobody reads them in a hidden tab
