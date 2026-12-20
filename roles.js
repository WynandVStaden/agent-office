// Which section (department in the code) an agent works in, and which project. Used by transcripts.js, control.js, office.js, staff.js and demo.js.
"use strict";
const fs = require("fs"), path = require("path");

// Same ids, same order as DEPT_ORDER in public/kinds.js (test.js checks they match)
const DEPT_IDS = ["research", "frontend", "backend", "data", "qa", "security", "review", "docs", "ops", "general"];

// Words in an agent's name or task, checked in this order: the first hit wins
const WORDS = [
  ["qa", /\b(tests?|testing|qa|specs?|e2e|flaky)\b/],
  ["frontend", /\b(ui|css|html)\b|\b(styl|design|layout|screen|component|front)\w*/],
  ["backend", /\b(api|apis|server|endpoints?|database|backend|back-end|routes?|routing)\b/],
  ["data", /\b(data|sql|migrations?|etl|analytics)\b/],
  ["review", /\b(review\w*|audit\w*)|\bchecks? (the |all |its |their )?(\w+ )?changes\b/],
  ["security", /\b(security|secure|auth|authentication|authori[sz]ation|vuln\w*|secrets?)\b/],
  ["docs", /\b(docs?|documentation|readme|wording|write-?up|guides?)\b/],
  ["ops", /\b(build|builds|deploy\w*|release\w*|ci|docker\w*|packag\w*)\b/],
  ["research", /\b(research\w*|explor\w*|investigat\w*|finds?|survey\w*|compar\w*)\b/],
];
// A task that starts with one of these verbs belongs there even if a later word says otherwise
// ("Researches the UI layout" is research, "Reviews the API" is a review)
const LEAD = /^(research|explor|investigat|survey|compar|review|audit)/;

function byText(name, task) {
  const t = String(task || "").toLowerCase().trim();
  if (LEAD.test(t)) return /^(review|audit)/.test(t) ? "review" : "research";
  const s = (String(name || "") + " " + t).toLowerCase();
  for (const [dept, re] of WORDS) if (re.test(s)) return dept;
  return "";
}

const FRONT = /\.(css|scss|less|html|tsx|jsx|vue|svelte)$/i;
function byActivity(a) {
  const log = a.log || [], n = log.length; if (!n) return "general";
  const count = (k) => log.filter((l) => l.kind === k).length;
  if (count("test") * 2 >= n) return "qa";
  const edits = log.filter((l) => l.kind === "edit" && l.file);
  if (edits.length) {
    if (edits.filter((l) => FRONT.test(l.file)).length * 2 >= edits.length) return "frontend";
    if (edits.filter((l) => /\.md$/i.test(l.file)).length * 2 >= edits.length) return "docs";
  }
  if ((count("git") + log.filter((l) => /\b(ci|docker|deploy|release)\b|\.ya?ml$|dockerfile/i.test((l.file || "") + " " + l.text)).length) * 3 >= n) return "ops";
  return "general";
}

// ---- custom sections: the user's own rooms, { id, label, icon, project|null, words, custom:true } ----
let sections = [], rules = [], version = 0;
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
// whole words; a longer word also matches its endings ("game" finds "games", "test" finds "testing")
const wordRe = (w) => new RegExp("(?<![\\p{L}\\p{N}])" + esc(w) + (w.length < 4 ? "s?(?![\\p{L}\\p{N}])" : ""), "iu");
const splitWords = (w) => [...new Set((Array.isArray(w) ? w : String(w == null ? "" : w).split(/[,;\n]/)).map((x) => String(x).replace(/\s+/g, " ").trim().toLowerCase()).filter(Boolean))];
// Replaces the list; true when something changed. stale(a) says who has to be classified again.
function setSections(list) {
  const next = (Array.isArray(list) ? list : []).filter((s) => s && /^[\w-]{1,64}$/.test(s.id || "") && !DEPT_IDS.includes(s.id))
    .map((s) => ({ id: s.id, label: String(s.label || s.id), icon: String(s.icon || "general"), project: s.project || null, words: splitWords(s.words), custom: true }));
  if (JSON.stringify(next) === JSON.stringify(sections)) return false;
  sections = next; rules = next.map((s) => ({ s, res: s.words.map(wordRe) })); version++; return true;
}
const getSections = () => sections, stale = (a) => (a.sorted || 0) !== version;
const open = (s, project) => !s.project || !project || s.project === project;
const isDept = (id, project) => DEPT_IDS.includes(id) || sections.some((s) => s.id === id && open(s, project));
function byWords(name, task, project) {
  const t = (name || "") + " " + (task || ""), hit = rules.find(({ s, res }) => open(s, project) && res.some((re) => re.test(t)));
  return hit ? hit.s.id : "";
}
// What the page sends to add a section, or to change `old`, made into a section
function cleanSection(body, old) {
  const b = { ...(old || {}), ...(body || {}) }, bad = (error) => ({ ok: false, error });
  const label = String(b.label || "").replace(/\s+/g, " ").trim(), words = splitWords(b.words), icon = String(b.icon || "general");
  if (!label || label.length > 24 || /[\u0000-\u001f<>]/.test(label)) return bad("name: 1-24 characters");
  if (!/^[a-z0-9_-]{1,24}$/.test(icon)) return bad("unknown icon");
  if (words.length > 12 || words.some((w) => w.length > 30)) return bad("at most 12 words, 30 characters each");
  if (b.project != null && typeof b.project !== "string") return bad("unknown project");
  if (sections.some((s) => s.id !== (old && old.id) && s.label.toLowerCase() === label.toLowerCase() && (!s.project || !b.project || s.project === b.project))) return bad("there is already a section called " + label);
  let id = old && old.id;
  if (!id) { const stem = "c-" + (label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section"); id = stem; for (let n = 2; sections.some((s) => s.id === id); n++) id = stem + "-" + n; }
  return { ok: true, section: { id, label, icon, project: b.project || null, words, custom: true } };
}

// Sets and returns a.dept. Someone hired into a section stays there; a custom section whose words
// match comes next; else one of the built-in ones. That choice (a.base) stays once decided from
// words; decided from what the agent does it may change until the agent has made 8 tool calls, so
// workers do not hop between sections.
function classify(a) {
  a.sorted = version;
  const name = a.name === "agent" ? "" : a.handle || a.name;      // a made-up name says nothing about the work
  if (a.hired && a.deptBy === "fixed") return (a.dept = isDept(a.dept, a.project) ? a.dept : byText(name, a.task) || "general");
  return (a.dept = byWords(name, a.task, a.project) || baseOf(a, name));
}
function baseOf(a, name) {
  if (a.deptBy === "text" || a.deptBy === "fixed") return a.base || (a.base = a.dept);
  const t = byText(name, a.task);
  if (t) { a.deptBy = "text"; return (a.base = t); }
  a.base = byActivity(a); if (a.tools >= 8) a.deptBy = "fixed";
  return a.base;
}

// A short project name: the folder the agent works in, else a readable tail of the folder
// name Claude Code made for the project ("-Users-me-gg-agent-office")
function projectName(cwd, transcriptPath) {
  if (cwd) return String(cwd).replace(/[\\/]+$/, "").split(/[\\/]/).pop() || String(cwd);
  const parts = String(transcriptPath || "").split(/[\\/]/), i = parts.lastIndexOf("subagents");
  const enc = i >= 2 ? parts[i - 2] : parts.length > 3 ? parts[parts.length - 3] : "";
  return fromFolder(enc) || "project";
}
const decoded = new Map();
function fromFolder(enc) {
  if (!enc) return "";
  if (decoded.has(enc)) return decoded.get(enc);
  const out = onDisk(enc) || tail(enc); decoded.set(enc, out); return out;
}
// Walk the real disk to undo the encoding ("/", "." and "_" all became "-")
function onDisk(enc) {
  const tok = enc.replace(/^([A-Za-z])--/, "$1:-").split("-").filter(Boolean); if (!tok.length) return "";
  let dir = /:$/.test(tok[0]) ? tok.shift() + path.sep : path.sep, i = 0, last = "";
  while (i < tok.length) {
    let found = "";
    for (let j = tok.length; j > i && !found; j--) for (const sep of ["-", ".", "_"]) {
      const name = tok.slice(i, j).join(sep), p = path.join(dir, name);
      try { if (fs.statSync(p).isDirectory()) { found = name; dir = p; i = j; break; } } catch { /* not this one */ }
      if (j - i === 1) break;
    }
    if (!found) return "";
    last = found;
  }
  return last;
}
// Not on this disk: drop the home folder and one container folder ("gg", "code", "src")
function tail(enc) {
  const tok = enc.replace(/^[A-Za-z]--/, "-").split("-").filter(Boolean);
  if (/^(Users|home)$/i.test(tok[0] || "")) tok.splice(0, 2);
  if (tok.length > 1) tok.shift();
  return tok.join("-");
}

module.exports = { DEPT_IDS, classify, setSections, getSections, stale, cleanSection, isDept, splitWords, projectName, byText, byActivity };
