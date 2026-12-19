// Reading Claude Code's transcripts: finding agent-*.jsonl files under ~/.claude/projects, tailing
// them, turning each line into the state of an agent (feed) and of its lead, and the view the page
// gets. It never writes to the transcripts.
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const { classify, projectName, getSections, stale } = require("./roles.js");
const Links = require("./links.js");
const { linksView } = Links;
// control.js (fire/hire) requires this module too, so load it lazily, at call time
let C = null;
function control() { if (!C) { try { C = require("./control.js"); } catch { C = {}; } } return C || {}; }

// Set by server.js from its flags (configure); the defaults are what the tests use
const config = { root: path.join(os.homedir(), ".claude", "projects"), session: "", since: 60 * 60e3, private: false, demo: false, start: Date.now(),
  // what office.js (or demo.js) knows: breakOf(id, agent|lead) -> null | { state, since, until };
  // office() -> { messages, hooks: { messages } }
  breakOf: null, office: null,
  // what staff.js knows: staffOf(agent id) -> null | { id, look }; staff(hide) -> the employees
  staffOf: null, staff: null };
function configure(o) { Object.assign(config, o || {}); return config; }
// an agent is quiet after IDLE_MS without a line; a lead is working if its own transcript changed in the last LEAD_MS
const IDLE_MS = 10 * 60e3, LEAD_MS = 2 * 60e3;

const agents = new Map();   // id -> agent
const tails = new Map();    // file -> { pos, rest }
const leads = new Map();    // "lead:" + sessionId -> { id, sid, file, mtime, kind, text }

const clip = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const base = (p) => String(p || "").split(/[\\/]/).pop();

// Tool calls count (files touched, edits, links) only once their tool_result comes back without
// is_error, matched by tool_use id. links.js keeps its own pending calls (toolUse/toolResult).
const FILE_TOOLS = /^(Read|NotebookRead|Edit|Write|MultiEdit|NotebookEdit)$/, MAX_PENDING = 64;
const linkUse = (a, b, t) => { if (typeof Links.toolUse === "function") Links.toolUse(a, b, t); else Links.noteTool(a, b, t); };
const linkResult = (b) => { if (typeof Links.toolResult === "function") Links.toolResult(b); };
if (typeof Links.bind === "function") Links.bind(agents, leads);
function countTool(a, p) {
  if (!p.file) return;
  a.files[p.file] = (a.files[p.file] || 0) + 1; if (p.edit) a.edits++;
}

// What a tool call means to someone watching
function activity(name, input) {
  input = input || {};
  if (/^(Read|NotebookRead)$/.test(name)) return { kind: "read", file: base(input.file_path), text: "reading " + base(input.file_path) };
  if (/^(Grep|Glob|ToolSearch)$/.test(name)) return { kind: "read", text: "searching for " + clip(input.pattern || input.query, 60) };
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(name)) return { kind: "edit", file: base(input.file_path || input.notebook_path), text: "editing " + base(input.file_path || input.notebook_path) };
  if (/^(Bash|PowerShell)$/.test(name)) {
    const c = String(input.command || "").slice(0, 2000).replace(/^\s*cd\s+("[^"]*"|\S+)\s*(&&|;|\n)\s*/, ""), look = /^(sed -n|cat|grep|rg|head|tail|ls|wc|git (diff|log|status|show))\b/.test(c) && !/<<|>\s*\S+\.(js|html|css)\b/.test(c);
    const name = (c.match(/[\w.-]+\.(?:js|ts|tsx|jsx|py|rs|go|css|html|md|json)\b/) || [])[0];
    if (look) return { kind: "read", file: name, text: input.description ? clip(input.description, 90) : name ? "looking through " + name : "looking around" };
    // no description: say it plainly instead of showing a wall of shell
    const prog = (c.match(/\b(python|node|npm|npx|bash|cargo|go|make)\b/) || [])[0], out = (c.match(/(?:cat|tee)\s*>?\s*[^\n]*?([\w.-]+\.\w{1,5})["']?\s*<</) || [])[1];
    const what = clip(input.description || (c.length < 50 ? c : out ? "writing " + out : prog ? "running a " + prog + " script" : "running a command"), 90);
    if (/\bgit\s+(commit|merge|rebase|cherry-pick|push)\b/.test(c)) return { kind: "git", text: what };
    if (/\b(test|jest|vitest|pytest|playwright|electron|node --check|lint|tsc|sim\.js)\b/.test(c)) return { kind: "test", text: what };
    const f = c.replace(/\w+\.\w+\(/g, "").match(/[\w.-]+\.(?:js|ts|tsx|jsx|py|rs|go|css|html|md|json)\b/);
    return { kind: "run", file: f ? f[0] : undefined, text: what };
  }
  if (/^(WebSearch|WebFetch)$/.test(name)) return { kind: "web", text: "looking up " + clip(input.query || input.url, 60) };
  if (name === "SendMessage") return { kind: "run", text: "sending a message" };
  if (/^(Agent|Task)$/.test(name)) return { kind: "run", text: "handing out work" + (input.description ? ": " + clip(input.description, 60) : "") };
  if (/^(StructuredOutput|SubagentHandback)$/.test(name)) return { kind: "report", text: "handing in its report" };
  return { kind: "run", text: "using " + name };
}

function titleOf(text, meta) {
  // "Agent: Name | what it does" as the prompt's first line names the bubble
  // (a workflow's agent label reads "Name: what it does", which works too)
  const m = String(text || "").match(/^\s*Agent:\s*([^|\n]{1,40})\|\s*([^\n]{1,160})/m) || String(meta.label || meta.description || "").match(/^([^:\n]{1,20}):\s*(.{1,160})/);
  if (m) return { name: m[1].trim(), task: m[2].trim(), sure: m.input === String(text || "") };
  const d = meta.label || meta.description || clip(text, 60) || meta.agentType || "agent";
  return { name: clip(d, 28), task: clip(d, 120), sure: false };
}

function feed(a, o) {
  const t = Date.parse(o.timestamp || "") || 0; if (t) { a.last = Math.max(a.last, t); a.born = a.born ? Math.min(a.born, t) : t; }
  if (o.cwd && !a.cwd) a.cwd = String(o.cwd);
  const m = o.message; if (!m) return;
  const c = m.content;
  if (o.type === "user" && !a.named) {
    const txt = typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "";
    // A workflow agent's first message is a harness preamble and its "Agent:" line comes in a
    // later one, so keep a provisional name and keep looking for a few messages.
    if (txt) {
      const ti = titleOf(txt, a.meta); a.asked = (a.asked || 0) + 1;
      if (ti.sure || a.asked === 1) { a.name = ti.name; a.task = ti.task; }
      if (ti.sure) { if (a.deptBy === "text") a.deptBy = ""; a.named = true; } else if (a.asked >= 3) a.named = true;
    }
  }
  if (o.type === "user" && Array.isArray(c)) for (const b of c) if (b.type === "tool_result") {
    if (b.is_error) a.errors++;
    const p = a.pending && b.tool_use_id && a.pending[b.tool_use_id];
    if (p) { delete a.pending[b.tool_use_id]; if (p.entry) p.entry.ok = !b.is_error; if (!b.is_error) countTool(a, p); }
    linkResult(b);
    if (a.kind !== "report") { a.kind = "think"; a.text = "thinking"; }
  }
  if (o.type !== "assistant") return;
  if (m.usage && m.id !== a.msg) { a.tokens += m.usage.output_tokens || 0; a.msg = m.id; }
  let used = false;
  if (Array.isArray(c)) for (const b of c) {
    if (b.type === "tool_use") {
      used = true; const act = activity(b.name, b.input); a.kind = act.kind; a.text = act.text; a.tools++;
      if (act.file) a.file = act.file;
      const entry = { t, kind: act.kind, text: act.text, file: act.file };
      a.log.push(entry); if (a.log.length > 40) a.log.shift();
      // wait for the result: a failed edit or read counts for nothing
      const p = { file: FILE_TOOLS.test(b.name) ? act.file || "" : "", edit: act.kind === "edit", entry };
      if (!b.id) countTool(a, p);   // nothing to match a result to: take it as it is
      else {
        if (!a.pending) a.pending = {};
        a.pending[b.id] = p;
        const keys = Object.keys(a.pending); if (keys.length > MAX_PENDING) delete a.pending[keys[0]];
      }
      linkUse(a, b, t);
    } else if (b.type === "text" && typeof b.text === "string" && b.text.trim()) { a.said = clip(b.text, 220); a.saidAt = t || a.last; }
  }
  if (a.resumedAt && t && t < a.resumedAt && !a.exited) { a.done = false; a.doneAt = 0; return; }   // the run before it was restarted: that end no longer counts
  a.done = !used && m.stop_reason === "end_turn" || a.kind === "report" || !!a.exited;
  if (a.done && !a.doneAt) a.doneAt = t || a.last; else if (!a.done) a.doneAt = 0;
}

// The lead: the main Claude session that started the agents. Its own transcript says if it is busy.
function leadOf(a, file) {
  if (a.lead || !file) return;
  const parts = String(file).split(/[\\/]/), i = parts.lastIndexOf("subagents"); if (i < 1) return;
  const sid = parts[i - 1]; a.lead = "lead:" + sid;
  if (!leads.has(a.lead)) {
    const L = { id: a.lead, sid, file: parts.slice(0, i).join(path.sep) + ".jsonl", mtime: 0, kind: "think", text: "" };
    leads.set(a.lead, L);
    // start near the end of a long main transcript: only what it does now matters
    try { tails.set(leadKey(L.file), { pos: Math.max(0, fs.statSync(L.file).size - 256e3), rest: Buffer.alloc(0) }); } catch { /* not there */ }
  }
}
const leadKey = (file) => "lead|" + file;   // a hired run's main transcript is tailed as an agent too
function feedLead(L, o) {
  const t = Date.parse(o.timestamp || "") || 0, c = o.message && o.message.content;
  if (o.cwd && !L.cwd) L.cwd = String(o.cwd);
  if (!Array.isArray(c)) return;
  if (o.type === "user") { for (const b of c) if (b.type === "tool_result") linkResult(b); return; }
  if (o.type !== "assistant") return;
  for (const b of c) if (b.type === "tool_use") {
    const act = activity(b.name, b.input); L.kind = act.kind; L.text = act.text;
    if (b.name === "SendMessage") linkUse({ id: L.id, cwd: "" }, b, t);
  }
}
function pollLeads() {
  let changed = false;
  for (const L of leads.values()) {
    try { const m = fs.statSync(L.file).mtimeMs; if (m !== L.mtime) { L.mtime = m; changed = true; } } catch { continue; }
    if (readTail(L.file, L, feedLead, () => {}, leadKey(L.file))) changed = true;
  }
  return changed;
}

const MAX_READ = 32 * 1024 * 1024;
function readTail(file, a, onLine = feed, after = settle, key = file) {
  let st; try { st = fs.statSync(file); } catch { return false; }
  const T = tails.get(key) || { pos: 0, rest: Buffer.alloc(0) }; tails.set(key, T);
  if (st.size <= T.pos || !st.isFile()) return false;
  // a big file is read over several polls; one that cannot be read (gone, no permission) is tried again later
  const buf = Buffer.alloc(Math.min(st.size - T.pos, MAX_READ)); let n = 0;
  try { const fd = fs.openSync(file, "r"); try { n = fs.readSync(fd, buf, 0, buf.length, T.pos); } finally { fs.closeSync(fd); } } catch { return false; }
  T.pos += n;
  const all = Buffer.concat([T.rest, buf.subarray(0, n)]), cut = all.lastIndexOf(10);   // whole lines only
  if (cut < 0) { T.rest = all; return false; }
  T.rest = Buffer.from(all.subarray(cut + 1));
  for (const line of all.subarray(0, cut).toString("utf8").split("\n")) { if (!line) continue; try { onLine(a, JSON.parse(line)); } catch { /* a line we do not know */ } }
  after(a, file);
  return true;
}

function walk(dir, out, depth) {
  let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) walk(p, out, depth - 1); }
    else if (/^agent-.*\.jsonl$/.test(e.name)) out.push(p);
  }
  return out;
}
function transcripts() {
  const ROOT = config.root, SESSION = config.session;
  const out = []; let projects; try { projects = fs.readdirSync(ROOT, { withFileTypes: true }); } catch { return out; }
  for (const p of projects) {
    if (!p.isDirectory()) continue;
    let sessions; try { sessions = fs.readdirSync(path.join(ROOT, p.name), { withFileTypes: true }); } catch { continue; }
    for (const s of sessions) if (s.isDirectory() && (!SESSION || s.name === SESSION)) walk(path.join(ROOT, p.name, s.name, "subagents"), out, 4);
  }
  return out;
}
const blank = (id, meta) => ({ id, meta, name: "agent", task: "", kind: "think", text: "starting up", file: "", files: {}, log: [], said: "", tokens: 0, tools: 0, edits: 0, errors: 0, born: 0, last: 0, done: false, cwd: "", project: "", dept: "general", pending: {} });
// Two folders with the same last part ("shop/frontend", "bank/frontend") are two projects: the second one seen is
// "frontend (bank)". Else a hire could start in, and a section's message reach, the other one.
const folders = new Map(), named = new Map();   // project name -> real folder; cwd as written -> project name
function projectOf(cwd, file) {
  if (!cwd) return projectName("", file);
  if (named.has(cwd)) return named.get(cwd);
  let real = cwd.replace(/(.)[\\/]+$/, "$1"); try { real = fs.realpathSync.native(cwd); } catch { /* gone, or never here */ }
  let name = [...folders].find(([, dir]) => dir === real)?.[0];
  if (!name) {
    const last = projectName(cwd, ""), up = real.split(/[\\/]/).slice(-2, -1)[0] || "other"; name = last;
    for (let n = 1; folders.has(name); n++) name = `${last} (${up}${n > 1 ? " " + n : ""})`;
    folders.set(name, real);
  }
  named.set(cwd, name); return name;
}
// Project from the first cwd seen (else the transcript's folder), department from roles.js
function settle(a, file) {
  leadOf(a, file);
  if (!a.project || a.cwd && a.projectCwd !== a.cwd) { a.project = projectOf(a.cwd, file); a.projectCwd = a.cwd; }
  classify(a);
}
let files = [], scanAt = 0;
function poll() {
  const now = Date.now(); let changed = false;
  if (now - scanAt > 3000) { scanAt = now; files = transcripts().filter((f) => { if (tails.has(f)) return true; try { return fs.statSync(f).mtimeMs > config.start - config.since; } catch { return false; } }); }
  for (const f of files) {
    const id = path.basename(f, ".jsonl"); let a = agents.get(id);
    if (!a) { let meta = {}; try { meta = JSON.parse(fs.readFileSync(f.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch { /* none yet */ } if (!meta || typeof meta !== "object") meta = {}; a = blank(id, meta); settle(a, f); agents.set(id, a); changed = true; }
    if (readTail(f, a)) changed = true;
  }
  if (!config.demo && pollHired()) changed = true;
  if (pollLeads()) changed = true;
  return changed;
}

// Runs hired from the page (control.js): each is a main Claude session, shown as an agent with the
// department picked in the hire dialog. Done when its process exits.
const encodeCwd = (cwd) => String(cwd || "").replace(/[^A-Za-z0-9]/g, "-");
function hiredList() {
  const f = control().hiredRuns; let list = [];
  try { list = typeof f === "function" ? f() : []; } catch { list = []; }
  return Array.isArray(list) ? list.filter((h) => h && typeof h.id === "string" && h.id) : [];
}
function hiredFile(h) {
  if (h.transcript) return String(h.transcript);
  const sid = String(h.sessionId || ""); if (!/^[\w-]{1,100}$/.test(sid)) return "";
  return h.cwd ? path.join(config.root, encodeCwd(h.cwd), sid + ".jsonl") : "";
}
function pollHired() {
  let changed = false;
  for (const h of hiredList()) {
    let a = agents.get(h.id);
    if (!a) {
      a = blank(h.id, {}); const born = +h.startedAt || Date.now();
      Object.assign(a, { hired: true, hiredAt: born, name: h.name || "agent", task: clip(h.task || "", 120), cwd: String(h.cwd || ""), born, last: born, text: "arriving" });
      agents.set(h.id, a); changed = true;
    }
    a.project = h.cwd ? projectOf(String(h.cwd)) : h.project || projectOf(a.cwd, ""); a.projectCwd = a.cwd; a.dept = h.dept || a.dept; a.deptBy = "fixed"; classify(a);
    const f = hiredFile(h);
    if (f && readTail(f, a, feed, (x) => { x.project = h.cwd ? a.project : h.project || projectOf(x.cwd, ""); x.dept = h.dept || x.dept; x.deptBy = "fixed"; classify(x); })) changed = true;
    a.canResume = !!h.canResume; a.resumedAt = +h.resumedAt || a.resumedAt || 0;
    const over = !!h.done || h.running === false;
    if (!over && a.exited) { Object.assign(a, { exited: false, done: false, doneAt: 0, kind: "think", text: "reading your message", last: Date.now() }); changed = true; }   // restarted with a message
    if (over && !a.exited) { a.exited = true; a.done = true; a.doneAt = +h.exitedAt || Date.now(); a.last = Math.max(a.last, a.doneAt); changed = true; }
  }
  return changed;
}

// floors the user opened from the page (office.js): folders, whether or not somebody works there
const floorCwds = () => call(config.floors) || [];
const projectShown = (cwd) => (config.private ? shownName(projectOf(cwd)) : projectOf(cwd));
// project -> cwd, for hiring: the first cwd seen for each project (agents, then leads)
function projectCwds() {
  const out = new Map();
  for (const a of agents.values()) if (a.project && a.cwd && !out.has(a.project)) out.set(a.project, a.cwd);
  for (const L of leads.values()) if (L.cwd) { const p = projectOf(L.cwd); if (!out.has(p)) out.set(p, L.cwd); }
  for (const cwd of floorCwds()) { const p = projectOf(cwd); if (!out.has(p)) out.set(p, cwd); }
  return out;
}
// the cwd of a project as the page names it (a "Project N" name under --private); "" if unknown
// the real project name behind a "Project N" the page shows under --private ("" if unknown)
function realProject(shown) { for (const [real, s] of privNames) if (s === String(shown)) return real; return ""; }
function cwdOf(project, priv = config.private) {
  let name = String(project || "");
  if (priv) { name = ""; for (const [real, shown] of privNames) if (shown === String(project)) name = real; }
  return name ? projectCwds().get(name) || "" : "";
}
// fired from the page (control.js keeps ~/.agent-office/fired.json): marked on the agent itself,
// since links.js reads the agents map. demo.js sets a.fired on its own agents.
function noteFired(a, lookup) {
  if (a.fired || config.demo || !lookup) return;
  const r = lookup(a.id);
  if (!r) return;
  const at = typeof r.firedAt === "number" ? r.firedAt : Date.parse(r.firedAt || "") || Date.now();
  Object.assign(a, { fired: true, firedAt: at, kind: "fired", text: "was fired" });
  a.log.push({ t: at, kind: "fired", text: "was fired" }); if (a.log.length > 40) a.log.shift();
}
const privNames = new Map();   // real project name -> "Project N", in order of first appearance
const HIDE = { read: "reading", edit: "editing", run: "running a command", test: "testing", git: "saving work", web: "looking something up", think: "thinking", report: "handing in its report", fired: "was fired" };
const shownName = (p) => { if (!privNames.has(p)) privNames.set(p, "Project " + (privNames.size + 1)); return privNames.get(p); };
const call = (f, ...a) => { try { return typeof f === "function" ? f(...a) : null; } catch { return null; } };
function breakOf(id, x) { const b = call(config.breakOf, id, x); return b && /^(asked|on)$/.test(b.state) ? { state: b.state, since: +b.since || 0, until: +b.until || 0 } : null; }
// The view sends everybody at once, so an office left open for days forgets: whoever wrote nothing for half a day
// (they are back at their next line), and the oldest finished ones when there are many. Finished hires stay: they can be asked back.
const FORGET_MS = 12 * 3600e3, MAX_DONE = 250;
function shown(now) {
  if (config.demo) return [...agents.values()];
  const all = [...agents.values()].filter((a) => !a.last || now - a.last < Math.max(FORGET_MS, config.since) || a.hired && (!a.done || a.canResume));
  const done = all.filter((a) => a.done && !a.hired); if (done.length <= MAX_DONE) return all;
  const old = new Set(done.sort((a, b) => b.last - a.last).slice(MAX_DONE)); return all.filter((a) => !old.has(a));
}
function view(priv = config.private) {
  const now = Date.now(), here = shown(now), steps = here.length > 60 ? 12 : 40;   // a crowd gets a shorter history each, to keep a push small
  // who was fired from the page: control.js's map, read once per view (firedInfo per agent as a fallback)
  let lookup = null;
  if (!config.demo) {
    const C = control(); let m = null;
    try { m = typeof C.firedMap === "function" ? C.firedMap() : null; } catch { m = null; }
    if (m) lookup = (id) => m[id] || m[String(id).replace(/^(agent|hired)-/, "")] || null;
    else if (typeof C.firedInfo === "function") lookup = (id) => { try { return C.firedInfo(id); } catch { return null; } };
  }
  for (const a of agents.values()) noteFired(a, lookup);
  const list = here.sort((a, b) => a.born - b.born || (a.id < b.id ? -1 : 1)).map((a, i) => {
    if (stale(a)) classify(a);   // the user added or removed a section
    const rest = a.done || a.fired ? null : breakOf(a.id, a), log = a.log.slice(-steps);
    // the hook holds someone on a break, so a silent transcript is no sign of trouble
    const state = a.done ? "done" : now - a.last > IDLE_MS && !(rest && rest.state === "on") ? "quiet" : "working", o = { id: a.id, name: a.name, task: a.task, kind: a.kind, text: a.text, file: a.file, files: a.files, log, said: a.said, saidAt: a.said ? a.saidAt || a.last : 0, tokens: a.tokens, tools: a.tools, edits: a.edits, errors: a.errors, born: a.born, last: a.last, state, project: a.project || "project", dept: a.dept || "general", lead: a.lead || "" };
    if (priv) o.project = shownName(o.project);
    if (priv) { if (/\s/.test(o.name)) o.name = "Agent " + (i + 1); o.text = HIDE[a.kind]; o.task = ""; o.said = ""; o.file = ""; o.files = {}; o.log = log.map((l) => ({ t: l.t, kind: l.kind, text: HIDE[l.kind], ok: l.ok })); }
    o.fired = !!a.fired; o.firedAt = a.fired ? +a.firedAt || 0 : 0; o.hired = !!a.hired;
    const emp = call(config.staffOf, a.id); if (emp) { o.staff = emp.id; o.look = emp.look; }
    o.break = rest;
    if (rest && rest.state === "on") { o.kind = "think"; o.text = "on a break"; }
    o.canMessage = !a.fired && (state === "working" || !!(a.done && a.hired && a.canResume));
    return o;
  });
  // one lead per session with agents on screen, in the project most of its agents work in
  const byLead = new Map(), runs = config.demo ? [] : hiredList();
  for (const o of list) if (o.lead) { const m = byLead.get(o.lead) || new Map(); m.set(o.project, (m.get(o.project) || 0) + 1); byLead.set(o.lead, m); }
  const out = [];
  for (const [id, m] of byLead) {
    const L = leads.get(id) || { kind: "think", text: "", mtime: 0 }, project = [...m].sort((x, y) => y[1] - x[1])[0][0];
    const rest = breakOf(id, L), run = runs.find((h) => "lead:" + h.sessionId === id);   // the lead may be a hired run itself
    out.push({ id, project, name: "Lead", state: now - L.mtime < LEAD_MS ? "working" : "quiet", text: priv ? (L.text ? HIDE[L.kind] || "" : "") : L.text || "", break: rest, canMessage: !run || !run.done || !!run.canResume });   // an idle session gets it when it next works
  }
  // projects on screen, and whether a hire can go there (never the cwd itself)
  const cwds = projectCwds(), seen = new Map();
  for (const o of list) { const a = agents.get(o.id); seen.set(o.project, seen.get(o.project) || !!(a && cwds.has(a.project))); }
  const own = new Set(floorCwds().map((cwd) => { const p = projectOf(cwd); return priv ? shownName(p) : p; }));   // own: opened from the page, there with nobody in too
  for (const p of own) seen.set(p, true);
  const projects = [...seen].map(([project, hasCwd]) => ({ project, hasCwd, ...(own.has(project) && { own: true }) }));
  // only sections of this floor plan; under --private a section of a project nobody works in has no name to show
  const sections = getSections().filter((s) => !priv || !s.project || privNames.has(s.project)).map((s) => (priv && s.project ? { ...s, project: shownName(s.project) } : s));
  return { now, private: priv, demo: config.demo, agents: list, leads: out, links: linksView(now, priv, agents, leads), projects, sections, staff: call(config.staff, priv) || [], ...officeView(priv, list) };
}
// messages and hooks in their fixed shape; --private shows no message text
function officeView(priv, list) {
  const o = call(config.office) || {}, shown = (x) => (priv && x ? privNames.get(x) || "" : x);
  const named = (m) => (list.find((x) => x.id === m.agentId) || { name: /^lead:/.test(m.agentId) ? "Lead" : "Agent" }).name;
  const messages = (Array.isArray(o.messages) ? o.messages : []).slice(-60).map((m) => (priv ? { ...m, text: "", toName: named(m), ...(m.note && { note: m.note.split(m.toName || "\0").join(named(m)) }), to: m.to && m.to.project ? { ...m.to, project: shown(m.to.project) } : m.to } : m));
  return { messages, hooks: { messages: !!(o.hooks && o.hooks.messages) }, projectHome: String(o.projectHome || "") };
}

module.exports = { configure, config, activity, titleOf, feed, blank, readTail, settle, poll, pollLeads, pollHired, view, agents, leads, tails, IDLE_MS, LEAD_MS, cwdOf, realProject, projectCwds, projectOf, projectShown, encodeCwd, FILE_TOOLS };
