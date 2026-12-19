// The prompt bar under the office: who it goes to, what to say (typed or spoken), and one line above it
// that says what will happen or what happened. Short orders ("give Pixel a break") are read by intent.js,
// speech by voice.js. The bar never claims more than the server does: "delivered" only when it was.
import { st, $, el, names, store, clip, isLead, leadOf, projectName } from "./state.js";
import { DEPTS, DEPT_ORDER, isCustom } from "./kinds.js";
import { patch, h } from "./panel-dom.js";
import { post } from "./api.js";
import { askFire } from "./panel.js";
import { openStaff, staffNamed, staffOrder } from "./staff.js";
import { setMix } from "./sound.js";
import { parseIntent } from "./intent.js";
import { voiceSupport, installVoice, startVoice, voiceCompany, VOICE_ERRORS } from "./voice.js";

const MAX = 4000, KEEP_MS = 9000, SEND_IN = 3, INSTALL = "node scripts/install-hook.mjs";
const MIC = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
let bar, form, box, toBtn, micBtn, sendBtn, strip, picker, search, list;      // the elements
let seen = null;          // the server message the bar was last drawn from
let orders = [];          // what the text reads as, see intent.js
let gone = null;          // { id, name } when the text is an order for somebody who cannot be reached any more
let note = null;          // { text, bad, acts } something to answer or an error; gone when the text changes
let last = null;          // { ids, text, to, name, state, left, missed, hired, doneAt } the last thing sent
let busy = false, heard = false;

// ---------- who is there ----------
const people = () => [...st.data.agents, ...st.leads];
const someone = (id) => (isLead(id) ? leadOf(id) : st.byId[id]) || null;
const idle = (a) => a.state !== "working";
const sectionList = () => [...DEPT_ORDER.filter((id) => !isCustom(id) && id !== "general").map((id) => ({ id, label: DEPTS[id].label, project: null })),
  ...(st.data.sections || []).map((s) => ({ id: s.id, label: s.label, project: s.project || null })), { id: "general", label: DEPTS.general.label, project: null }];
const label = (dept) => (sectionList().find((s) => s.id === dept) || { label: "Section" }).label;
const team = (project, dept) => st.data.agents.filter((a) => !a.fired && a.state !== "done" && projectName(a) === project && (!dept || a.dept === dept));
const floors = () => [...new Set([...(st.data.projects || []).filter((p) => p.hasCwd !== false).map((p) => p.project), ...st.data.agents.map(projectName)])];
const floor = () => (st.focus && !st.focus.startsWith("@") ? st.focus : null);          // "@lounge" is a view, not a project
const here = () => floor() || projectOf(st.target) || (floors().length === 1 ? floors()[0] : null);
const projectOf = (t) => (t ? t.project || (someone(t.id) || {}).project || null : null);
const context = () => ({
  people: people().filter((a) => !a.fired && (a.state !== "done" || a.canMessage)).map((a) => ({ id: a.id, name: a.name || "Lead", project: projectName(a), dept: a.dept, lead: isLead(a.id) })),
  depts: sectionList(), projects: floors(), here: here(), target: target(),
});

// Where the text goes: what was picked, else the lead of the floor in view when there is just one it can be
function target() {
  if (st.target) return st.target;
  const L = st.leads.filter((l) => l.canMessage && (!floor() || l.project === floor()));
  return L.length === 1 ? { kind: "lead", id: L[0].id } : null;
}
const known = new Map();          // id -> name, for somebody who has left since
function describe(t) {            // -> { name, place }
  if (!t) return { name: "Choose who", place: "" };
  if (t.kind === "new") return { name: "New agent", place: `${label(t.dept)}, ${t.project}` };
  if (t.kind === "everyone") return { name: "Everyone", place: t.project || "all floors" };
  if (t.kind === "section") { const n = team(t.project, t.dept).length; return { name: label(t.dept), place: `${t.project}, ${n ? n + (n === 1 ? " person" : " people") : "nobody there"}` }; }
  const a = someone(t.id); if (!a) return { name: known.get(t.id) || "Someone", place: "has left" };
  const name = a.name || "Lead"; known.set(t.id, name);
  return { name, place: [a.project, a.fired ? "fired" : a.break?.state === "on" ? "on a break" : a.state === "done" ? "finished" : idle(a) ? "idle" : ""].filter(Boolean).join(", ") };
}
const nameOfTarget = (t) => { const d = describe(t); return t.kind === "section" || t.kind === "new" ? `${d.name}, ${t.project}` : d.name; };
// The same task for somebody new, in the same place
function newFrom(t) {
  const a = t.id && someone(t.id), project = t.project || a && projectName(a) || here() || floors()[0];
  return project ? { kind: "new", project, dept: t.dept || a && !isLead(a.id) && a.dept || "general" } : null;
}
// Why this cannot be sent, with a way out; null when it can
function obstacle(t) {
  if (!t || t.kind === "new") return null;
  const a = t.id && someone(t.id), d = describe(t), instead = newFrom(t) && ["Start a new agent instead", () => deliver(newFrom(t), textFor())];
  if (t.id && (!a || a.fired || a.canMessage === false)) return { text: lost(a, d.name), acts: [instead] };
  if (t.kind === "section" && !team(t.project, t.dept).length) return { text: `Nobody is working in ${d.name} right now.`, acts: [instead] };
  return a && a.hired && a.state === "done" ? null : hookMissing([instead]);      // a finished hired run is restarted, without the hook
}
const lost = (a, name) => `${name} ${!a ? "has left" : a.fired ? "was fired" : "has finished"} and cannot be reached.`;
const hookMissing = (acts = []) => (st.data.hooks && st.data.hooks.messages === false
  ? { text: `Messages and breaks need the updated hook. Run this once in the Agent Office folder: ${INSTALL}. Hiring works without it.`, acts: [["Copy the command", copyInstall], ...acts] } : null);
async function copyInstall() { try { await navigator.clipboard.writeText(INSTALL); say("Copied. Paste it in a terminal, in the Agent Office folder."); } catch { say(`Could not copy. The command is: ${INSTALL}`, true); } }

// ---------- sending ----------
const order = () => (orders.length === 1 ? orders[0] : null);
function understand() {
  const text = box.value.trim(), c = context(), known = new Set(c.people.map((x) => x.id)); orders = text ? parseIntent(text, c) : []; gone = null;
  if (!text || orders.length) return;
  const away = new Map([...names].map(([id, name]) => [id, { id, name, project: "", dept: "" }])); for (const a of st.data.agents) away.set(a.id, { id: a.id, name: a.name, project: projectName(a), dept: a.dept });
  const o = parseIntent(text, { ...c, depts: [], people: [...away.values()].filter((x) => !known.has(x.id) && x.name) })[0], id = o && (o.id || (o.to || o.who || {}).id);
  if (id) gone = away.get(id);
}
const textFor = () => (order() && order().text) || box.value.trim();
const aim = () => { const o = order(); return o && o.do === "message" ? o.to : o && o.do === "hire" ? { kind: "new", project: o.project, dept: o.dept } : target(); };
function say(text, bad, acts = []) { note = { text, bad, acts }; render(); }
function clear() { box.value = ""; orders = []; gone = null; note = null; heard = false; grow(); }

function submit() {
  stopVoice(); note = null;
  const text = box.value.trim(); if (!text) { render(); return box.focus(); }
  const job = staffOrder(text); if (job) { clear(); render(); return openStaff(job.id, job); }
  if (orders.length > 1 || gone) { strip.classList.remove("nudge"); void strip.offsetWidth; strip.classList.add("nudge"); return render(); }     // it asks which one
  if (order()) return act(order());
  if (!target()) { render(); return openPicker(); }
  return deliver(target(), text);
}
async function deliver(to, text) {
  if (busy) return; if (!text) return box.focus();
  if (text.length > MAX) return say(`That is ${text.length} characters, ${MAX} is the most. Please shorten it.`, true);
  const no = obstacle(to); if (no) return say(no.text, true, no.acts);
  const name = nameOfTarget(to), was = box.value, R = await working(() => Promise.all(receivers(to).map((r) => post("message", { to: r, text }))));
  const good = R.filter((r) => r.ok), bad = R.find((r) => !r.ok);
  if (!good.length) return say(bad ? bad.error || "That did not work." : "Nobody is working there right now.", true, (!bad || bad.canHire) && newFrom(to) ? [["Start a new agent instead", () => deliver(newFrom(to), text)]] : []);
  const left = to.kind === "new" && text === last?.text && (st.data.messages || []).some((m) => last.ids.includes(m.id) && m.state === "waiting") ? last.name : "";
  last = { ids: good.flatMap((r) => r.ids || []), text, to, name, state: good[0].state, left, missed: R.length - good.length, hired: to.kind === "new" && (st.target?.kind || "new") === "new" ? (good[0].agentIds || [])[0] : null };
  if (box.value === was) clear(); render();
}
const receivers = (to) => (to.kind !== "everyone" ? [to] : floors().filter((p) => !to.project || p === to.project).flatMap((project) => [...new Set(team(project).map((a) => a.dept))].map((dept) => ({ kind: "section", project, dept }))));
async function working(run) { busy = true; render(); try { return await run(); } finally { busy = false; render(); } }

// Carries out an order read from the text
async function act(o) {
  if (o.do === "message") return deliver(o.to, o.text);
  if (o.do === "fire") { clear(); render(); return askFire(o.id); }                                    // the panel asks; only a click there fires
  if (o.do === "music") { setMix(o.on ? { on: true, music: { on: true } } : { music: { on: false } }); clear(); last = null; return say(o.on ? "Music is on." : "Music is off."); }
  if (o.do === "hire") {
    const own = o.name && staffNamed(o.name); if (own) { clear(); render(); return openStaff(own.id, { project: o.project, task: o.text }); }
    if (o.text) return deliver({ kind: "new", project: o.project, dept: o.dept, ...(o.name ? { name: o.name } : {}) }, o.text);
    setTarget({ kind: "new", project: o.project, dept: o.dept, ...(o.name ? { name: o.name } : {}) }); clear(); render(); return box.focus();
  }
  const no = hookMissing(); if (no && o.on) return say(no.text, true, no.acts);
  const w = o.who, everyone = w.kind === "everyone", away = people().filter((a) => a.break && (!w.project || projectName(a) === w.project));
  const asks = everyone ? (o.on ? floors().filter((p) => (!w.project || p === w.project) && team(p).length).map((project) => ({ project })) : away.map((a) => ({ id: a.id })))
    : [w.kind === "section" ? { project: w.project, dept: w.dept } : { id: w.id }];
  if (!asks.length) return say(o.on ? "Nobody is working right now." : "Nobody is on a break.", true);
  const R = await working(() => Promise.all(asks.map((b) => post("break", { ...b, on: o.on, ...(o.minutes ? { minutes: o.minutes } : {}) })))), bad = R.find((r) => !r.ok);
  if (bad && !R.some((r) => r.ok)) return say(bad.error || "That did not work.", true);
  const n = R.reduce((s, r) => s + (r.ids || []).length, 0), who = n === 1 && w.id ? describe(w).name : `${n} ${n === 1 ? "person" : "people"}`;
  clear(); last = null; say(o.on ? `Asked ${who} to take a break. It starts after the step they are on.` : `Called ${who} back.`);
}

// One honest line about the last message, from the server's own list
function status() {
  if (!last) return null;
  const list = (st.data.messages || []).filter((m) => last.ids.includes(m.id)), states = list.length ? list.map((m) => m.state) : last.ids.map(() => last.state);
  const n = (s) => states.filter((x) => x === s).length, all = states.length, got = n("delivered") + n("resumed"), t = last.to, name = list.length === 1 && list[0].toName || last.name;
  if (got === all) { last.doneAt ||= Date.now(); if (Date.now() - last.doneAt > KEEP_MS) return last = null; }
  const again = newFrom(t) ? [["Start a new agent instead", () => deliver(newFrom(t), last.text)]] : [];
  if (t.kind === "new") return { text: `${name} was hired and has started on it.${last.left ? ` Your first message still waits for ${last.left}.` : ""}` };
  if (all > 1) {
    const left = last.missed ? " Some people could not be asked." : "";
    return { text: (got === all ? `Delivered to all ${all} people.` : got ? `Delivered to ${got} of ${all}. The others get it at their next step.` : n("failed") === all ? "It could not be delivered." : `Waiting for the next step of ${all} people.`) + left, acts: n("failed") === all ? again : [] };
  }
  if (got) return { text: n("resumed") ? `${name} started work again with your message.` : `Delivered to ${name}.` };
  if (n("failed")) return { text: `It could not be delivered${list[0] && list[0].note ? ": " + list[0].note : ""}.`, bad: true, acts: again };
  const a = someone(list[0] && list[0].agentId || t.id);
  if (a && a.break?.state === "on") return { text: `${name} is on a break and gets your message afterwards.` };
  if (a && idle(a)) return { text: `${name} is idle. Your message waits and is read when ${name} next works.`, acts: again };
  return { text: `Sent. ${name} gets it at the next step.` };
}

// ---------- speech ----------
let voice = null, hearing = "", base = "", countdown = 0, support = null;
const LANG = navigator.language || "en-US", autoSend = () => store.get("agentOffice.voiceSend") === "1";
async function mic() {
  if (voice) return voice.stop();
  cancelCountdown(); note = null;
  support = support && support.kind !== "none" ? support : await voiceSupport(LANG);
  const [app, company] = voiceCompany(), chosen = store.get("agentOffice.voice");
  const cloud = [`Use ${app}`, () => { store.set("agentOffice.voice", "cloud"); listen(false); }], no = ["No thanks", () => { note = null; render(); }];
  if (support.kind === "none") return say(VOICE_ERRORS.unsupported, true);
  if (support.kind === "local") return listen(true);
  if (chosen === "cloud") return listen(false);
  if (support.kind === "download") return say(`This computer can turn speech into words by itself after one download. Or ${app} does it now, and sends what you say to ${company}.`, false, [["Download it", download], cloud, no]);
  return say(`To turn speech into words, ${app} sends what you say to ${company}. It only listens after you press the mic.`, false, [["That is fine, listen", cloud[1]], no]);
}
async function download() {
  say("Downloading speech for this computer. You can keep typing.");
  const ok = await installVoice(support.lang); support = null;
  say(ok ? "Ready. Press the mic to speak." : "The download did not work. Press the mic to try again.", !ok);
}
function listen(local) {
  note = null; heard = false; base = box.value.trimEnd(); hearing = "starting";
  const end = () => { voice = null; hearing = ""; dispatchEvent(new CustomEvent("office:listening", { detail: { on: false } })); };
  dispatchEvent(new CustomEvent("office:listening", { detail: { on: true } }));
  voice = startVoice({
    lang: local ? support.lang : LANG, local,
    onState: (s) => { hearing = s; render(); },
    onText: (words) => { box.value = base + (base && words ? " " : "") + words; read(); box.scrollTop = box.scrollHeight; },
    onEnd: (words) => { end(); heard = !!words; box.focus(); render(); if (words && autoSend()) startCountdown(); },
    onError: (code) => { end(); if (code === "not-allowed") support = null; say(VOICE_ERRORS[code], true); },
  }) || null;
  render();
}
function stopVoice() { cancelCountdown(); if (!voice) return; voice.cancel(); voice = null; hearing = ""; dispatchEvent(new CustomEvent("office:listening", { detail: { on: false } })); render(); }
function startCountdown() {
  let left = SEND_IN;
  const tick = () => { if (!left--) { cancelCountdown(); submit(); } else say(`Sending in ${left + 1}.`, false, [["Do not send", () => { cancelCountdown(); note = null; render(); box.focus(); }]]); };
  tick(); if (!countdown) countdown = setInterval(tick, 1000);
}
function cancelCountdown() { if (countdown) { clearInterval(countdown); countdown = 0; note = null; } }
function toggleAuto() { store.set("agentOffice.voiceSend", autoSend() ? null : "1"); render(); }

// ---------- the line above the bar ----------
const VERB = { message: "Send", break: "Do it", hire: "Hire", fire: "Fire", music: "Do it" };
function line() {
  const auto = ["Send when I stop talking", toggleAuto, { on: autoSend() }];
  if (voice) return { k: "voice", live: hearing, text: hearing === "starting" ? "Starting the microphone. Allow it if the browser asks." : hearing === "hearing" ? "I hear you." : "Listening. Say something.", acts: [auto] };
  if (note) return { k: "note", ...note };
  const text = box.value.trim(), t = target(), o = order();
  if (text && orders.length > 1) return { k: "which", text: "Which one?", acts: orders.map((x) => [x.label, () => act(x)]) };
  if (text && gone) return { k: "gone", bad: true, text: lost(someone(gone.id), gone.name), acts: t && !obstacle(t) ? [[t.kind === "new" ? "Give this text to a new agent" : `Send as typed to ${describe(t).name}`, () => deliver(t, text)]] : [] };
  if (text && o) {
    const stop = o.do === "message" ? obstacle(o.to) : o.do === "break" && o.on ? hookMissing() : null; if (stop) return { k: "stop", ...stop };
    const plain = t && !obstacle(t) ? [[t.kind === "new" ? "Give this text to a new agent" : `Send as typed to ${describe(t).name}`, () => deliver(t, text)]] : [];
    return { k: "order", text: o.do === "message" ? `${o.label}: “${clip(o.text, 90)}”` : o.do === "hire" ? o.label + (o.text ? `: “${clip(o.text, 90)}”` : ". Next, say what they should do.") : o.label + (o.do === "fire" ? "? You are asked to confirm." : "?"), acts: plain };
  }
  if (text) { const stop = obstacle(t); if (stop) return { k: "stop", ...stop }; }
  if (text && heard) return { k: "heard", text: "Check the words, then press Send.", acts: [auto] };
  const s = status(); return s && { k: "status", ...s, shut: true };
}
function render() {
  if (!bar) return;
  if (last?.hired && st.byId[last.hired]) { if ((st.target?.kind || "new") === "new") st.target = { kind: "agent", id: last.hired }; last.hired = null; }     // what you say next is for the one you just hired, not for one more
  const l = busy ? { k: "busy", text: "Sending." } : line(), o = order(), t = aim(), d = describe(t), text = box.value.trim();
  strip.className = "strip" + (l?.bad ? " bad" : "") + (l?.live ? " live " + l.live : "") + (strip.classList.contains("nudge") && (l?.k === "which" || l?.k === "gone") ? " nudge" : "");
  patch(strip, l ? [l.live ? h("wave", "i", { cls: "wave", attrs: { "aria-hidden": "true" } }, ...[0, 1, 2, 3, 4].map((i) => h(i, "b"))) : null, h("text", "p", { text: l.text }),
    ...(l.acts || []).filter(Boolean).map(([name, run, x]) => h("a:" + name, "button", { text: name, cls: x ? "check" : "", attrs: { type: "button", "aria-pressed": x ? String(!!x.on) : null }, click: run })),
    l.shut ? h("shut", "button", { text: "Dismiss", attrs: { type: "button" }, click: () => { last = null; render(); } }) : null] : []);
  strip.hidden = !l;
  patch(toBtn, [h("l1", "span", {}, t ? h("to", "small", { text: "To:" }) : null, h("name", "b", { text: d.name })), d.place ? h("l2", "span", { cls: "place", text: d.place }) : null]);
  const key = t ? [t.kind, t.id, t.project, t.dept].join() : "";
  if (toBtn.dataset.key !== undefined && toBtn.dataset.key !== key && text) { toBtn.classList.remove("moved"); void toBtn.offsetWidth; toBtn.classList.add("moved"); }      // it changed under a half-written text
  toBtn.dataset.key = key; toBtn.title = `${d.name}${d.place ? ", " + d.place : ""}. Click to choose someone else`;
  const wide = box.clientWidth > (document.body.classList.contains("big") ? 460 : 380);
  box.placeholder = !t ? (wide ? "Pick who it is for, or say “hire someone for docs”" : "Your message") : t.kind === "new" ? (wide ? "What should the new agent do?" : "Their task") : `Message ${d.name}`;
  box.classList.toggle("live", !!voice);
  micBtn.setAttribute("aria-pressed", String(!!voice)); micBtn.lastChild.textContent = voice ? "Stop" : "Speak";
  sendBtn.textContent = o ? VERB[o.do] : t && t.kind === "new" ? "Hire" : "Send";
  sendBtn.setAttribute("aria-disabled", String(busy || !text));
}
function read() { understand(); grow(); render(); }
function grow() { box.style.height = "auto"; box.style.height = box.scrollHeight + 2 + "px"; }        // 2: its borders; CSS sets the limits

// ---------- the picker ----------
let at = 0, rows = [];
function choices(q) {
  const W = q.toLowerCase().split(/\s+/).filter(Boolean), out = [], S = sectionList(), F = floors(), mine = here();
  const add = (group, t, name, place, more = "") => { const hay = `${name} ${place} ${more}`.toLowerCase(); if (W.every((w) => hay.includes(w))) out.push({ group, t, name, place }); };
  const near = (p) => (p === mine ? 0 : 1), sorted = [...F].sort((a, b) => near(a) - near(b));
  for (const l of [...st.leads].sort((a, b) => near(a.project) - near(b.project))) if (l.canMessage) { const d = describe({ kind: "lead", id: l.id }); add("Leads", { kind: "lead", id: l.id }, d.name, d.place, "lead"); }
  for (const a of [...st.data.agents].sort((a, b) => near(a.project) - near(b.project) || (a.state === "done") - (b.state === "done"))) if (a.canMessage && !a.fired) { const d = describe({ kind: "agent", id: a.id }); add("People", { kind: "agent", id: a.id }, d.name, d.place, label(a.dept)); }
  for (const p of sorted) for (const s of S) if (team(p, s.id).length) { const t = { kind: "section", project: p, dept: s.id }, d = describe(t); add("Sections", t, d.name, d.place); }
  for (const p of sorted) for (const s of S) if ((!s.project || s.project === p) && (W.length || s.id === "general")) add("New agent", { kind: "new", project: p, dept: s.id }, "New agent", `${s.label}, ${p}`, "hire");
  if (!W.length) return out.slice(0, 80);
  // names that start with what was typed come first, and so does their group
  const top = (r) => (r.name.toLowerCase().startsWith(W[0]) ? 0 : 1), best = {}; for (const r of out) best[r.group] = Math.min(best[r.group] ?? 1, top(r));
  const G = Object.keys(best); return out.sort((a, b) => best[a.group] - best[b.group] || G.indexOf(a.group) - G.indexOf(b.group) || top(a) - top(b)).slice(0, 80);
}
function drawPicker() {
  rows = choices(search.value); at = Math.min(Math.max(0, at), Math.max(0, rows.length - 1));
  let group = ""; const kids = [];
  rows.forEach((r, i) => {
    if (r.group !== group) kids.push(h("g:" + (group = r.group), "h3", { text: group, attrs: { role: "presentation" } }));
    kids.push(h("c:" + [r.t.kind, r.t.id, r.t.project, r.t.dept].join(), "div", { attrs: { role: "option", id: "cmdOpt" + i, "aria-selected": String(i === at) }, click: () => choose(r.t) }, h("n", "b", { text: r.name }), h("p", "span", { text: r.place })));
  });
  patch(list, kids.length ? kids : [h("none", "p", { text: search.value.trim() ? "Nobody here by that name." : "Nobody is in yet. Start an agent in Claude Code first." })]);
  search.setAttribute("aria-activedescendant", rows.length ? "cmdOpt" + at : "");
}
function openPicker() { stopVoice(); picker.hidden = false; toBtn.setAttribute("aria-expanded", "true"); search.value = ""; at = 0; drawPicker(); list.scrollTop = 0; search.focus(); }
function closePicker(back) { if (picker.hidden) return; picker.hidden = true; toBtn.setAttribute("aria-expanded", "false"); if (back) box.focus(); }
function choose(t) { setTarget(t); closePicker(true); }
function pickerKey(e) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) { at = (at + step + rows.length) % Math.max(1, rows.length); drawPicker(); document.getElementById("cmdOpt" + at)?.scrollIntoView({ block: "nearest" }); }
  else if (e.key === "Enter") { if (!e.isComposing && rows[at]) choose(rows[at].t); }
  else if (e.key === "Escape") { closePicker(true); e.stopPropagation(); }
  else return;
  e.preventDefault();
}

// ---------- exports ----------
export function setTarget(t) { st.target = t || null; note = null; read0(); }
const read0 = () => { if (bar) { understand(); render(); } };
export function focusCommand() { if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } }

export function initCommand() {
  if (bar) return;
  const tank = document.querySelector(".tank"), button = (cls, text) => { const b = el("button", text, cls); b.type = "button"; return b; };
  bar = el("div"); bar.id = "command"; bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "Message your agents");
  strip = el("div", null, "strip"); strip.setAttribute("role", "status"); strip.hidden = true;
  form = el("form"); form.noValidate = true;
  toBtn = button("to"); toBtn.setAttribute("aria-haspopup", "listbox"); toBtn.setAttribute("aria-expanded", "false");
  box = el("textarea"); box.rows = 1; box.setAttribute("aria-label", "Message"); box.setAttribute("aria-keyshortcuts", "/"); box.enterKeyHint = "send";
  micBtn = button("mic"); micBtn.innerHTML = MIC; micBtn.append(el("span", "Speak"));
  sendBtn = button("send", "Send"); sendBtn.type = "submit";
  picker = el("div", null, "picker"); picker.hidden = true;
  search = el("input"); search.type = "text"; search.placeholder = "Find a person, section or floor"; search.autocomplete = "off"; search.spellcheck = false;
  for (const [k, v] of Object.entries({ role: "combobox", "aria-label": "Who to write to", "aria-expanded": "true", "aria-controls": "cmdList" })) search.setAttribute(k, v);
  list = el("div", null, "list"); list.id = "cmdList"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Who to write to");
  picker.append(search, list); form.append(toBtn, box, micBtn, sendBtn); bar.append(picker, strip, form); tank.append(bar);

  form.addEventListener("submit", (e) => { e.preventDefault(); if (!busy) submit(); });
  box.addEventListener("input", () => { stopVoice(); note = null; heard = false; read(); });      // typing takes over from the mic
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) submit(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (voice || countdown) stopVoice(); else if (note) note = null; else box.blur(); render(); }
  });
  toBtn.addEventListener("click", () => (picker.hidden ? openPicker() : closePicker(true)));
  micBtn.addEventListener("click", mic);
  search.addEventListener("input", () => { at = 0; drawPicker(); }); search.addEventListener("keydown", pickerKey);
  addEventListener("pointerdown", (e) => { if (!picker.contains(e.target) && !toBtn.contains(e.target)) closePicker(); });
  addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.target.closest?.("input, textarea, select, dialog") || document.querySelector("dialog[open]")) return;
    e.preventDefault(); focusCommand();
  });
  addEventListener("office:pick", () => {
    const t = st.target; if (t && t.kind === "section" && !team(t.project, t.dept).length) st.target = { ...t, kind: "new" };     // an empty room: the bar hires for it
    read0();
  });
  // the office keeps clear of the bar at its one-line height; a longer text grows over the floor
  const room = () => { const extra = box.offsetHeight - parseFloat(getComputedStyle(box).minHeight); tank.style.setProperty("--command-h", Math.round(form.offsetHeight - Math.max(0, extra)) + "px"); };
  if (typeof ResizeObserver === "function") new ResizeObserver(() => requestAnimationFrame(() => { grow(); room(); render(); })).observe(form);
  grow(); render(); room();
  setInterval(() => { if (document.hidden || seen === st.data && !(last && last.doneAt)) return; seen = st.data; if (!picker.hidden) drawPicker(); render(); }, 400);
}
