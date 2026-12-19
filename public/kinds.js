// Shared vocabulary for the office view. Loaded by the browser as an ES module and by the
// server and tests with import(). Keep it free of browser and Node APIs.

// What an agent is doing right now: the colour of its monitor
export const KIND = {
  think: { label: "thinking", color: "#9fb4c8" },
  read: { label: "reading", color: "#6fc3df" },
  edit: { label: "editing", color: "#ffc857" },
  run: { label: "running", color: "#b79cf0" },
  test: { label: "testing", color: "#7fd98b" },
  git: { label: "saving work", color: "#ff9770" },
  web: { label: "looking up", color: "#f29ac0" },
  report: { label: "reporting", color: "#ffffff" },
};

// Which part of the office an agent sits in. A project's floor only has the sections
// its agents belong to, in this order.
export const DEPTS = {
  research: { label: "Research", color: "#c9a0ff" },
  frontend: { label: "Design & UI", color: "#ff8fb1" },
  backend: { label: "Server & API", color: "#5fb8ff" },
  data: { label: "Data", color: "#4fd1c5" },
  qa: { label: "QA & Testing", color: "#8be37f" },
  security: { label: "Security", color: "#ff6b6b" },
  review: { label: "Code Review", color: "#ffd166" },
  docs: { label: "Docs & Writing", color: "#f4a261" },
  ops: { label: "Build & Release", color: "#a3b3c2" },
  general: { label: "General", color: "#9fd8cb" },
};
export const DEPT_ORDER = Object.keys(DEPTS);

// The user's own sections ({ id, label, icon, project|null }) join DEPTS and DEPT_ORDER
// in place, before General, so everything that looks a section up or loops over them just works.
let customSig = "";
export function setSections(list) {
  const own = (Array.isArray(list) ? list : []).filter((s) => s && s.id && (!DEPTS[s.id] || isCustom(s.id))), sig = JSON.stringify(own);
  if (sig === customSig) return false; customSig = sig;
  for (const id of DEPT_ORDER.filter(isCustom)) { delete DEPTS[id]; DEPT_ORDER.splice(DEPT_ORDER.indexOf(id), 1); }
  for (const s of own) {
    if (!DEPTS[s.id]) DEPT_ORDER.splice(DEPT_ORDER.indexOf("general"), 0, s.id);
    DEPTS[s.id] = { label: s.label || s.id, color: "#a9b8cc", icon: s.icon || "general", project: s.project || null, custom: true };
  }
  return true;
}
export const isCustom = (id) => !!DEPTS[id] && DEPTS[id].custom === true;

// Agent states sent by the server: "working", "quiet" (no activity for 10 minutes), "done"
export const STATE_COLOR = { done: "#5d8f86", quiet: "#51686b" };
