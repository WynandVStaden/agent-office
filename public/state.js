// Shared page state and small helpers for the office modules (app, motion, linkfx, panel, controls).
// Anything more than one module writes lives on `st`, so every module sees the same values.
import { KIND, DEPTS, STATE_COLOR } from "./kinds.js";

export const $ = (id) => document.getElementById(id), cv = $("c"), ctx = cv.getContext("2d", { alpha: false });
export const still = matchMedia("(prefers-reduced-motion: reduce)");

// Remembered view choices; storage can be unavailable (private mode, file://), so never throw
export const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* not remembered */ } },
};

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const easeOutCubic = (t) => 1 - (1 - t) ** 3;
export const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
export const clock = () => performance.now() / 1000;

// data: the last /events message; byId: its agents by id; offset: page clock minus server clock;
// first: true until the first message is handled; office: layoutOffice's result; sc: art scale;
// picked: agent or lead id; section: { project, dept }; lounge: the lounge is open in the panel (only one of the
// three is set, and only panel.js changes them); target: what the prompt bar talks to; hover: person under the
// pointer; hoverRoom: { section } or { lounge: "lounge"|"play" } under the pointer since hoverT0;
// focus: project whose floor fills the view, "@lounge", or null for all floors; fadeCv/fadeT0: snapshot of the
// view before a focus switch; perPage: floors in view at once (1 unless the user chose another number; 0: all), pageAt: the project whose page is open, page: its number; leads/leadById: one lead (main Claude session) per session with agents
// on screen; idle: employees without a job who have no finished run on screen, as { id: "staff:<id>", idle: true }; figures: staff id -> the id
// they are on screen as; showLinks: keep the last minute of link lines on screen
export const st = {
  data: { agents: [] }, byId: {}, picked: null, hover: null, offset: 0, first: true,
  section: null, lounge: store.get("agentOffice.focus") === "@lounge", target: null, hoverRoom: null, hoverT0: 0,
  office: { desk: 0, floors: [], byId: {} }, sc: 1,
  focus: store.get("agentOffice.focus") || null,
  perPage: +(store.get("agentOffice.floors") ?? 1) || 0, pageAt: store.get("agentOffice.page") || null, page: 0,
  fadeCv: null, fadeT0: 0,
  leads: [], leadById: {}, idle: [], figures: new Map(),
  showLinks: store.get("agentOffice.links") === "1",
};
export const workers = new Map();   // id -> { phase: in|seated|out|gone|fadein|fadeout|report|back, t0, leave, edits, from, to, mixT0, flashT0 }
export const routes = new Map();    // id -> cached aisle route for the current layout
export const floorFx = new Map();   // project -> { openSince, lastNeed, need, drawers: [{ a, b }], stack }
export const papers = [];           // { id, project, t0 }
export const linkLog = [];          // { link, seenAt, lineT0 } every interaction seen, oldest first (feed rows and lines)
export const flights = [];          // { item: folder|paper|envelope, from, to, t0, dur, at? } items in the air between desks
export const names = new Map();     // id -> last known name, for feed rows about agents that have since left

export const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
export const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(n < 1e4 ? 1 : 0) + "k" : String(n));
export const mins = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + "s" : s < 3600 ? Math.floor(s / 60) + "m" : Math.floor(s / 3600) + "h " + Math.floor(s % 3600 / 60) + "m"; };
export const kind = (a) => KIND[a.kind] || KIND.think;
export const color = (a) => (a.state === "done" ? STATE_COLOR.done : a.state === "quiet" ? STATE_COLOR.quiet : kind(a).color);
export const doing = (a) => (a.state === "done" ? "finished" : a.state === "quiet" ? "quiet" : kind(a).label);
export const dept = (a) => DEPTS[a.dept] || DEPTS.general;
export const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

// ---------- colour helpers ----------
export const rgb = (h) => { const n = parseInt(String(h).slice(1, 7), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
export const hex2 = (v) => Math.round(v).toString(16).padStart(2, "0");
export function blend(a, b, k) {
  if (k >= 1 || a === b) return b; if (k <= 0) return a;
  const p = rgb(a), q = rgb(b);
  return "#" + hex2(p[0] + (q[0] - p[0]) * k) + hex2(p[1] + (q[1] - p[1]) * k) + hex2(p[2] + (q[2] - p[2]) * k);
}

// ---------- who is who: agents and their leads ----------
// Finished people relax in the lounge while there is a seat: the newest ones, for up to half an hour.
// Employees stay until their next job. People on a real break go first, so a busy lounge sends the ones who finished longest ago home.
const REST_MS = 30 * 60e3, restIds = new Set();
export const resting = (a) => a.state === "done" && restIds.has(a.id);
export function seatFinished(now = Date.now() - st.offset) {
  restIds.clear(); const L = st.office.lounge; if (!L || !L.spots) return;
  const A = st.data.agents, onBreak = [...A, ...st.leads].filter((a) => a.state !== "done" && a.break && a.break.state === "on").length;
  const mine = (a) => st.figures.get(a.staff) === a.id;
  [...A, ...st.idle].filter((a) => a.state === "done" && !a.fired && (a.staff ? mine(a) : now - a.last < REST_MS)).sort((a, b) => !!b.staff - !!a.staff || b.last - a.last).slice(0, Math.max(0, L.spots.length - onBreak)).forEach((a) => restIds.add(a.id));
}
export const isIdle = (id) => typeof id === "string" && id.startsWith("staff:");
export const freeStaff = () => (st.data.staff || []).filter((s) => !s.working);
// Everybody on the staff is on screen once: as the run they play now, else as the last one they finished, else just as themselves
export function castStaff() {
  const run = new Map(); st.idle = []; st.figures = new Map();
  for (const a of st.data.agents) if (a.staff && !a.fired) { const b = run.get(a.staff), live = (x) => x.state !== "done"; if (!b || live(a) > live(b) || live(a) === live(b) && a.born > b.born) run.set(a.staff, a); }
  for (const s of st.data.staff || []) {
    const a = run.get(s.id) || { id: "staff:" + s.id, idle: true, staff: s.id, name: s.name, look: s.look, dept: s.dept, project: "", state: "done", kind: "think", text: "", task: "", said: "", log: [], files: {}, born: s.createdAt, last: s.lastJobAt || s.createdAt, edits: 0, tools: 0, tokens: 0, errors: 0, canMessage: false };
    st.figures.set(s.id, a.id); if (a.idle) st.idle.push(a);
  }
}
// Floors opened with "New project": there with nobody on them too
export const ownFloors = () => (st.data.projects || []).filter((p) => p.own).map((p) => p.project);
export const isLead = (id) => typeof id === "string" && id.startsWith("lead:");
export const leadOf = (id) => st.leadById[id] || null;
// Somebody sits in this floor's glass office: not on a floor that only has an empty section of your own
export const leadIn = (f) => !!leadOf(f.lead.id) || st.data.agents.some((a) => projectName(a) === f.project);
export const nameOf = (id) => (isLead(id) ? (leadOf(id) && leadOf(id).name) || "Lead" : (st.byId[id] && st.byId[id].name) || names.get(id) || "an agent");
export const projectName = (a) => a.project || "Office";              // as layoutOffice groups them
