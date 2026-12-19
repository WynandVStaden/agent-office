// How agents interact. Only what the transcripts show: a file one agent edited and another then
// read or edited, and SendMessage calls, each counted only once its tool call came back without an
// error. Assign and report links come from birth and finish; fired and hired from the agent's state.
// No state of its own about agents: the agents and leads maps are passed in (or bound once with bind).
"use strict";
const path = require("path");

// a file handoff counts if the second agent touches the file within HANDOFF_MS of the first one
// editing it; the page gets links from the last LINK_MS
const HANDOFF_MS = 15 * 60e3, LINK_MS = 90e3, REPEAT_MS = 5 * 60e3, PENDING_MS = 30 * 60e3;

const links = [];           // file and message links: { id, from, to, toRaw, kind, file, t }
const touches = new Map();  // full path -> [{ id, t, edit }] in the last HANDOFF_MS
const handed = new Map();   // "A|B|path" -> { edit, t } of the last link made
const pending = new Map();  // tool_use id -> { who, full, edit, toRaw, t } until its result comes in
let linkN = 0, bound = null;

const base = (p) => String(p || "").split(/[\\/]/).pop();
// transcripts.js binds its maps once so message() can resolve a name the moment it is seen
function bind(agents, leads) { bound = { agents, leads }; }

const FILE_TOOLS = /^(Read|NotebookRead|Edit|Write|MultiEdit|NotebookEdit)$/;
// What a tool call would mean for links, or null
function intent(a, b, t) {
  const input = (b && b.input) || {};
  if (FILE_TOOLS.test(b.name)) {
    const p = input.file_path || input.notebook_path;
    if (p) return { who: a.id, full: path.resolve(a.cwd || "/", String(p)), edit: !/Read$/.test(b.name), t };
  } else if (b.name === "SendMessage" && input.to) return { who: a.id, toRaw: String(input.to), t };
  return null;
}
function commit(x, maps) { if (x.full) touch(x.who, x.full, x.edit, x.t); else message(x.who, x.toRaw, x.t, maps); }

// toolUse + toolResult: the honest path. A tool call only counts once its result says it worked
// (a failed Edit, a Read of a missing file or a refused SendMessage makes no link).
function toolUse(a, b, t, maps) {
  const x = b && b.name && intent(a, b, t); if (!x) return;
  if (!b.id) return commit(x, maps);     // no id to match a result to: take it as it is
  x.maps = maps; pending.set(b.id, x);
  if (pending.size > 5000) { const cut = Date.now() - PENDING_MS; for (const [k, v] of pending) if (!v.t || v.t < cut || pending.size > 4000) pending.delete(k); }
}
// r: a tool_result block { tool_use_id, is_error }, or pass (id, ok)
function toolResult(r, ok) {
  const id = typeof r === "string" ? r : r && r.tool_use_id; if (!id) return;
  if (typeof r !== "string") ok = !r.is_error;
  const x = pending.get(id); if (!x) return; pending.delete(id);
  if (ok) commit(x, x.maps);
}
// Old entry point: counts the call at once, without waiting for its result
function noteTool(a, b, t, maps) { const x = b && b.name && intent(a, b, t); if (x) commit(x, maps); }

function touch(who, full, edit, t) {
  if (!t || t < Date.now() - HANDOFF_MS - 2 * LINK_MS) return;   // too old to show up as a link
  let T = touches.get(full); if (!T) touches.set(full, (T = []));
  for (const e of T) {
    if (e.id === who) continue;
    // someone edited it before this touch; or this is an edit and someone's later touch was read first
    if (e.edit && e.t <= t && t - e.t <= HANDOFF_MS) handoff(e.id, who, full, e.t, t);
    if (edit && e.t >= t && e.t - t <= HANDOFF_MS) handoff(who, e.id, full, t, e.t);
  }
  T.push({ id: who, t, edit });
  const cut = Date.now() - HANDOFF_MS - 2 * LINK_MS; while (T.length && (T[0].t < cut || T.length > 400)) T.shift();
  if (!T.length) touches.delete(full);
}
// one link per new edit, and the same two agents on the same file at most once per REPEAT_MS,
// so two agents taking turns on one file do not flood the page
function handoff(from, to, full, tEdit, t) {
  const key = from + "|" + to + "|" + full, h = handed.get(key);
  if (h && (h.edit >= tEdit || Math.abs(t - h.t) < REPEAT_MS)) return;
  if (handed.size > 20000) handed.clear();
  handed.set(key, { edit: tEdit, t }); addLink({ id: "f" + ++linkN, from, to, kind: "file", file: base(full), t });
}
// The recipient is worked out now, from who is there now, and never pointed elsewhere later
function message(from, toRaw, t, maps) {
  if (!t) return;
  const m = maps || bound, to = m ? resolve(toRaw, from, m.agents, m.leads, t) : "";
  addLink({ id: "m" + ++linkN, from, to, toRaw, kind: "message", file: "", t });
}
// A message from the person at the office, once it was handed over (id: the message's own)
function fromUser(id, to, t) { if (t && !links.some((l) => l.id === "u:" + id)) addLink({ id: "u:" + id, from: "user", to, kind: "message", file: "", t }); }
function addLink(l) {
  links.push(l); links.sort((x, y) => x.t - y.t);
  const cut = Date.now() - 2 * LINK_MS; while (links.length && (links[0].t < cut || links.length > 2000)) links.shift();
}

// SendMessage's "to" is an agent id (without the "agent-" of its file name) or a name. Only agents
// of the sender's own session (same lead) count: a SendMessage cannot reach another session.
// With t, only agents already born by then (a later namesake is not who it was meant for).
function resolve(raw, from, agents, leads, t) {
  const r = String(raw == null ? "" : raw).trim(), low = r.toLowerCase(); if (!r || !agents) return "";
  const src = agents.get(from), lead = src ? src.lead || "" : leads && leads.has(from) ? from : String(from || "").startsWith("lead:") ? from : "";
  const mine = (x) => x && (x.lead || "") === lead && x.id !== from && (!t || !x.born || x.born <= t + 5e3);
  for (const id of [r, "agent-" + r]) { const x = agents.get(id); if (mine(x)) return id; }
  if (lead && lead !== from && r === lead) return lead;
  let hit = null;
  for (const x of agents.values()) {
    if (!mine(x) || !x.name || x.name === "agent" || ![x.name, x.handle, x.meta && x.meta.name].some((n) => n && String(n).toLowerCase() === low)) continue;
    // two of the same name: the one still at work, else the newest
    if (!hit || (!!hit.done - !!x.done || (x.born || 0) - (hit.born || 0)) > 0) hit = x;
  }
  return hit ? hit.id : "";
}

// links from the last LINK_MS between agents and leads that are on screen, newest last.
// "user" is the person at the Agent Office (fired and hired links start there when there is no lead).
function linksView(now, priv, agents, leads) {
  const on = (id) => id === "user" || agents.has(id) || [...agents.values()].some((a) => a.lead === id), same = (x, y) => { const A = agents.get(x), B = agents.get(y); return !A || !B || A.project === B.project; };
  const out = [], recent = (t) => t && now - t <= LINK_MS && t <= now + 5e3;
  for (const a of agents.values()) {
    if (a.hired && recent(a.hiredAt || a.born)) out.push({ id: "hire:" + a.id, from: "user", to: a.id, kind: "hired", file: "", t: a.hiredAt || a.born });
    else if (a.lead && recent(a.born)) out.push({ id: "assign:" + a.id, from: a.lead, to: a.id, kind: "assign", file: "", t: a.born });
    if (a.fired && recent(a.firedAt)) out.push({ id: "fire:" + a.id, from: "user", to: a.id, kind: "fired", file: "", t: a.firedAt });   // only the person at the office fires
    else if (!a.fired && a.lead && a.done && recent(a.doneAt)) out.push({ id: "report:" + a.id, from: a.id, to: a.lead, kind: "report", file: "", t: a.doneAt });
  }
  for (const l of links) {
    if (!recent(l.t)) continue;
    // fill in a recipient not known when the message was seen (its transcript was read later),
    // with the time the message was sent; a recipient once set is never changed
    if (!l.to && l.toRaw) l.to = resolve(l.toRaw, l.from, agents, leads, l.t);
    const to = l.to;
    if (!to || to === l.from || !on(l.from) || !on(to) || l.kind === "file" && !same(l.from, to)) continue;
    out.push({ id: l.id, from: l.from, to, kind: l.kind, file: priv ? "" : l.file || "", t: l.t });
  }
  return out.sort((x, y) => x.t - y.t || (x.id < y.id ? -1 : 1));
}

module.exports = { bind, toolUse, toolResult, noteTool, touch, message, fromUser, resolve, linksView, links, touches, handed, pending, HANDOFF_MS, LINK_MS, REPEAT_MS };
