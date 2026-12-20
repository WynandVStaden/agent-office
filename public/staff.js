// The Staff dialog: people you keep. A list, a profile with a dress-up preview, and "Give a job".
// An employee is only a saved profile (st.data.staff, kept by staff.js on the server); a job is a fresh hired run.
// The choices come from the character art itself, and the preview is drawn by the office's own drawPose.
import { st, el, still, clip, clock, projectName } from "./state.js";
import { DEPTS, DEPT_ORDER } from "./kinds.js";
import { post } from "./api.js";
import { patch, h } from "./panel-dom.js";
import { charMeta, charLook, drawPose } from "./sprites/workers.js";
import { drawLoungeItem } from "./sprites/lounge.js";
import { M } from "./sprites/base.js";
import { hireProjects, toast } from "./controls.js";
import { pick } from "./panel.js";

const MAX = { staff: 24, name: 24, about: 400, notes: 2000, task: 2000 }, NAME_OK = /^[A-Za-z0-9 -]+$/;
const FIELDS = { stName: "name", stDept: "dept", stAbout: "about", stNotes: "notes" };
let dlg, body, seen = null, raf = 0, watch = 0, opener = null;
let view = "list";               // "list" | "profile" | "job"
let serial = 0;                  // a new number for every profile or job opened, so its fields start fresh
let base = null, draft = null;   // the profile as the server has it, and as it is being edited
let dressed = false;             // the outfit was picked by hand: it no longer follows the section
let ask = "";                    // the question in the footer: "" | "remove" | "unsaved"
let busy = "", err = null, said = "";   // what is being sent; { field, text }; the last good news
let pose = "stand", poseT0 = 0, job = null, justAdded = null;

const all = () => { const S = st.data.staff || []; return justAdded && !S.some((s) => s.id === justAdded.id) ? [...S, justAdded] : S; };
const find = (id) => all().find((s) => s.id === id) || null;
const boss = (s) => s && s.working && st.byId[s.working] || null;          // the run that plays this employee now
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const picked = ({ name, look, dept, about, notes }) => ({ name, look: { outfit: look.outfit, hair: look.hair, hairColor: look.hairColor, skin: look.skin }, dept, about, notes });
const dirty = () => !!draft && !same(picked(base), picked(draft));
const deptLabel = (id) => (DEPTS[id] || DEPTS.general).label;
const tips = (s) => (s && s.suggestions || []).map((x) => (typeof x === "string" ? { id: x, text: x } : x));
const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
function ago(t) {
  const m = Math.max(0, Date.now() - st.offset - t) / 60e3;
  return m < 1 ? "just now" : m < 60 ? count(Math.floor(m), "minute") + " ago" : m < 1440 ? count(Math.floor(m / 60), "hour") + " ago" : count(Math.floor(m / 1440), "day") + " ago";
}

// ---------- the wardrobe: exactly what characters.json can draw ----------
const WORDS = {
  outfit: { general: "Plain shirt", research: "Lab coat", frontend: "Bright hoodie", backend: "Dark hoodie", data: "Vest", qa: "Polo and badge", security: "Jacket and cap", review: "Shirt and tie", docs: "Cardigan", ops: "Hard hat", lead: "Blazer" },
  hair: { short: "Short", bob: "Bob", bun: "Bun", curly: "Curly" },
  hairColor: { "#2a1d17": "Black", "#5a3922": "Dark brown", "#a5672f": "Light brown", "#d9b66b": "Blond", "#9ca5af": "Grey", "#b9473a": "Red", "#3d4270": "Blue" },
  skin: { "#f2cba7": "Light", "#dba47f": "Light tan", "#b77c57": "Tan", "#8c5839": "Brown", "#5f3b27": "Dark brown" },
};
const TITLES = { hair: "Hair", hairColor: "Hair colour", skin: "Skin", outfit: "Outfit" };
function wardrobe() {
  const m = charMeta(); if (!m) return null;
  const first = Object.keys(WORDS.outfit), rank = (k) => (first.indexOf(k) + 1 || 99);
  return { hair: m.hairs, hairColor: Object.keys(m.swap.hair), skin: Object.keys(m.swap.skin), outfit: Object.keys(m.outfits).sort((a, b) => rank(a) - rank(b)) };
}
const word = (k, v) => WORDS[k][v] || String(v);
const some = (list) => list[Math.floor(Math.random() * list.length)];
function randomLook(outfit) { const W = wardrobe(); return W ? { outfit: outfit || some(W.outfit), hair: some(W.hair), hairColor: some(W.hairColor), skin: some(W.skin) } : { outfit: outfit || "general", hair: "short", hairColor: "", skin: "" }; }
const outfitFor = (dept) => { const W = wardrobe(); return W && W.outfit.includes(dept) && dept !== "lead" ? dept : "general"; };

// The office picks hair, skin and hair colour from a hash of the agent's id, unless charLook() reads agent.look.
// The first id that gives this look is the model, so the preview is the real figure either way.
const models = new Map();
function model(look) {
  const key = [look.outfit, look.hair, look.skin, look.hairColor].join("|"), was = models.get(key); if (was) return was;
  if (!charMeta()) return null;
  for (let i = 0; i < 6000; i++) {
    const a = { id: "staff-look-" + i, dept: look.outfit, role: look.outfit === "lead" ? "lead" : undefined, look }, l = charLook(a);
    if (["outfit", "hair", "skin", "hairColor"].some((k) => look[k] && l[k] !== look[k])) continue;
    models.set(key, a); return a;
  }
  return null;
}

// ---------- drawing the figures ----------
function paint(cv, w, hgt, draw) {
  const d = Math.min(3, devicePixelRatio || 1), W = Math.round(w * d), H = Math.round(hgt * d);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = w + "px"; cv.style.height = hgt + "px"; }
  const ctx = cv.getContext("2d"), n = M.movers.length;
  ctx.setTransform(d, 0, 0, d, 0, 0); ctx.clearRect(0, 0, w, hgt);
  const ok = draw(ctx, d);
  M.movers.length = n;                                 // drawPose notes people on their feet for the office's name plates; not these
  return ok;
}
function portraits() {
  for (const cv of body.querySelectorAll("canvas[data-who]")) {
    const s = find(cv.dataset.who), a = s && model(s.look || {}), key = s && JSON.stringify(s.look) + devicePixelRatio;
    if (a && cv.dataset.done !== key && paint(cv, 84, 112, (ctx, dpr) => drawPose(ctx, 42, 104, a, "stand", 0, { zoom: 2, still: true, dpr }))) cv.dataset.done = key;
  }
}
const TURNS = ["down", "right", "up", "left"];
function preview(now) {
  const cv = document.getElementById("stFigure"), a = cv && draft && model(draft.look); if (!a) return;
  const zoom = innerHeight >= 820 ? 5 : 4, w = 62 * zoom, hgt = 58 * zoom, x = w / 2, y = 54 * zoom, t = now - poseT0, quiet = still.matches;
  paint(cv, w, hgt, (ctx, dpr) => {
    const o = { zoom, still: quiet, phase: 0, dpr };
    if (pose === "sit") {
      const at = { x, y: y - 8 * zoom };
      drawLoungeItem(ctx, { kind: "armchair", anchor: at }, now, o);
      return drawPose(ctx, at.x, at.y + 2 * zoom, a, "read", t, o);
    }
    // walking turns a quarter every few steps, so the back and the sides can be seen too
    return drawPose(ctx, x, y, a, pose, t, { ...o, facing: pose === "walk" && !quiet ? TURNS[Math.floor(t / 2) % 4] : "down" });
  });
}
function loop() {
  raf = 0; if (!dlg.open) return;
  if (view === "list") portraits(); else if (view === "profile") preview(clock());
  raf = requestAnimationFrame(loop);
}
// New data from the server: fields nobody is editing follow it, the others stay as typed
function refresh() {
  seen = st.data;
  if (justAdded && (st.data.staff || []).some((s) => s.id === justAdded.id)) justAdded = null;
  if (draft && draft.id) {
    const s = find(draft.id);
    if (!s) { if (!busy) { said = `${base.name} is no longer on the staff.`; toList(); } return; }
    const was = picked(base), now = picked({ ...blank(), ...s });
    for (const [id, k] of Object.entries(FIELDS)) if (!same(was[k], now[k]) && same(was[k], draft[k])) { draft[k] = now[k]; const f = document.getElementById(id); if (f) f.value = now[k]; }
    if (same(was.look, picked(draft).look)) draft.look = { ...now.look };
    base = { ...blank(), ...s };
  }
  render();
}

// ---------- pieces ----------
const btn = (k, text, run, { cls, title, off, html, attrs = {} } = {}) => h(k, "button", { cls, text, html, attrs: { type: "button", title: title || null, "aria-disabled": off ? "true" : null, ...attrs }, click: off ? null : run });
const p = (k, text, cls, attrs) => h(k, "p", { text, cls, attrs });
const ARROW = { "-1": "M15 5l-7 7 7 7", 1: "M9 5l7 7-7 7" };
const arrow = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ARROW[d]}"/></svg>`;
const head = (title, place, left, leave) => h("head", "header", {}, btn("back", left, leave, { title: "Esc" }), h("t", "h2", { text: title, attrs: { id: "staffTitle" } }), place ? p("place", place) : null);
const foot = (...kids) => h("foot", "footer", {}, p("say", err && !err.field ? err.text : said, err && !err.field ? "bad" : "", { role: "status" }), h("acts", "div", { cls: "acts" }, ...kids));
function field(id, title, hint, make) {
  const bad = err && err.field === id ? err.text : "";
  return h("f" + id, "div", { cls: "field" }, h("l", "label", { text: title, attrs: { for: id } }), make({ id, "aria-invalid": bad ? "true" : null, "aria-describedby": id + "Hint" }), p("h", bad || hint, bad ? "hint bad" : "hint", { id: id + "Hint" }));
}
const options = (list) => list.map(([v, text]) => h("o" + v, "option", { text, attrs: { value: v } }));
const left = (text, max) => `${(text || "").length} of ${max}`;

// ---------- the list ----------
function listView() {
  const S = all(), full = S.length >= MAX.staff;
  return [
    head("Staff", "", "Close", close),
    h("scroll", "div", { cls: "scroll" },
      S.length ? h("grid", "div", { cls: "people" }, ...S.map((s) => {
        const a = boss(s), n = tips(s).length;
        return h(s.id, "button", { cls: "person", attrs: { type: "button" }, click: () => openProfile(s) },
          h("c", "canvas", { attrs: { "data-who": s.id, "aria-hidden": "true" } }),
          h("x", "span", {}, h("n", "b", { text: s.name }), h("d", "span", { text: deptLabel(s.dept) }),
            h("w", "span", { cls: s.working ? "now" : "", text: s.working ? "Working" + (a && a.task ? ": " + a.task : "") : s.jobs ? `Free, ${count(s.jobs, "job")}, last ${s.lastJobAt ? ago(s.lastJobAt) : "some time ago"}` : "Free, no jobs yet" }),
            n ? h("s", "span", { cls: "now", text: n === 1 ? "Suggests a note" : `Suggests ${n} notes` }) : null));
      })) : h("none", "div", { cls: "none" }, h("a", "b", { text: "Nobody is on the staff yet" }), p("b", "Everybody you hire joins the staff by themselves. They keep their name, their look and notes about how you like things done. Between jobs they sit in the break room, use no tokens, and take the next task of any project."))),
    foot(btn("add", "Add employee", () => openProfile(null), { cls: "go", off: full, title: full ? `The list is full (${MAX.staff}). Remove someone first.` : null }), full ? p("full", `The list is full with ${MAX.staff}. Remove someone to add another.`) : null),
  ];
}

// ---------- the profile ----------
const blank = () => ({ id: "", name: "", look: {}, dept: "general", about: "", notes: "" });
function openProfile(s) {
  serial++; base = { ...blank(), ...s }; if (!s) base.look = randomLook("general");
  base.look = { ...base.look }; draft = { ...base, look: { ...base.look } }; dressed = !!s; ask = ""; err = null; said = "";
  setPose("stand"); go("profile", s ? "back" : "stName");
}
// An agent who is in the office, as a new profile to look over and save: same name, look and section
function profileFrom(a) {
  const { outfit, hair, hairColor, skin } = charLook(a), given = (a.name || "").replace(/[^A-Za-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX.name).trim();
  let name = given; for (let n = 2; given && all().some((s) => s.name.toLowerCase() === name.toLowerCase()); n++) name = `${given.slice(0, MAX.name - 3).trim()} ${n}`;
  openProfile(null);
  base = { ...blank(), name, dept: DEPTS[a.dept] ? a.dept : "general", look: { outfit, hair, hairColor, skin }, about: a.task ? clip("Good at work like this: " + a.task, MAX.about) : "", hidden: !!st.data.private };
  draft = { ...base, from: a.id, look: { ...base.look } }; dressed = true; serial++; render(); focusOn("stName");   // serial: fresh fields, with these texts in them
}
function setPose(name) { pose = name; poseT0 = clock(); }
function wear(k, step) {
  const L = wardrobe()[k], i = L.indexOf(draft.look[k]);
  draft.look[k] = L[(Math.max(0, i) + step + L.length) % L.length]; if (k === "outfit") dressed = true; said = ""; render();
}
function stepper(k) {
  const now = word(k, draft.look[k]);
  return h("s" + k, "div", { cls: "step", attrs: { role: "group", "aria-label": TITLES[k], "data-step": k } }, h("t", "span", { text: TITLES[k] }),
    btn("prev", "", () => wear(k, -1), { html: arrow(-1), attrs: { "aria-label": `${TITLES[k]}: the one before` } }), h("v", "output", { text: now, attrs: { "aria-live": "polite" } }), btn("next", "", () => wear(k, 1), { html: arrow(1), attrs: { "aria-label": `${TITLES[k]}: the next one` } }));
}
const POSES = [["stand", "Stand"], ["walk", "Walk"], ["sit", "Sit"], ["cheer", "Cheer"]];
function profileView() {
  const s = draft.id ? find(draft.id) : null, a = boss(s), name = base.name || "New employee", T = tips(s), changed = dirty(), off = !!busy;
  const depts = DEPT_ORDER.map((id) => [id, DEPTS[id].label]); if (!DEPTS[draft.dept]) depts.push([draft.dept, "A section that was removed"]);
  return [
    head(name, !s ? "" : s.working ? "Working" + (a && a.task ? ": " + clip(a.task, 160) : "") : s.jobs ? `${count(s.jobs, "job")} done${s.lastJobAt ? ", the last " + ago(s.lastJobAt) : ""}` : "No jobs yet", "Back", back),
    h("scroll", "div", { cls: "scroll two" },
      h("look", "section", { cls: "look", attrs: { "aria-label": "Look" } },
        h("stage", "div", { cls: "stage" }, h("c", "canvas", { attrs: { id: "stFigure", role: "img", "aria-label": Object.keys(TITLES).map((k) => `${TITLES[k]}: ${word(k, draft.look[k])}`).join(", ") } })),
        h("poses", "div", { cls: "poses", attrs: { role: "group", "aria-label": "Show them" } }, ...POSES.map(([k, t]) => btn(k, t, () => { setPose(k); render(); }, { attrs: { "aria-pressed": String(pose === k) } }))),
        ...(wardrobe() ? Object.keys(TITLES).map(stepper) : [p("wait", "Loading the wardrobe", "hint")]),
        wardrobe() ? btn("any", "Surprise me", () => { draft.look = randomLook(); dressed = true; said = ""; render(); }, { cls: "wide" }) : null),
      h("words", "section", { cls: "words", attrs: { "aria-label": "Profile" } },
        field("stName", "Name", "Letters, digits, spaces and dashes", (x) => h("i", "input", { attrs: { ...x, maxlength: String(MAX.name), autocomplete: "off", spellcheck: "false" }, value: draft.name, enter: save })),
        field("stDept", "Section", "Where they sit when they work", (x) => h("i", "select", { attrs: x, value: draft.dept }, ...options(depts))),
        base.hidden ? null : field("stAbout", "About", `What they are good at and how to work. ${left(draft.about, MAX.about)}`, (x) => h("i", "textarea", { attrs: { ...x, maxlength: String(MAX.about), rows: "3" }, value: draft.about })),
        base.hidden ? p("hid", "About and notes are hidden while the office runs in private mode.", "hint") : null,
        T.length ? h("tips", "div", { cls: "tips", attrs: { role: "group", "aria-label": "Suggested notes" } }, h("t", "h3", { text: T.length === 1 ? "A note they suggest" : "Notes they suggest" }),
          ...T.map((x) => h("t" + x.id, "div", { cls: "tip" }, p("x", x.text), btn("keep", "Keep", () => tip(x, true), { off, attrs: { "aria-label": "Keep: " + clip(x.text, 80) } }), btn("drop", "Drop", () => tip(x, false), { off, attrs: { "aria-label": "Drop: " + clip(x.text, 80) } })))) : null,
        base.hidden ? null : field("stNotes", "Notes", `What they remember from earlier jobs. Sent along with every job. ${left(draft.notes, MAX.notes)}`, (x) => h("i", "textarea", { attrs: { ...x, maxlength: String(MAX.notes), rows: "6" }, value: draft.notes })))),
    ask === "remove" ? foot(p("q", `Remove ${base.name} from the staff? The look, the profile and the notes are deleted for good.`), btn("yes", busy === "remove" ? "Removing" : "Remove", remove, { cls: "danger", off }), btn("no", "Cancel", back, { off }))
      : ask === "unsaved" ? foot(p("q", base.id ? `The changes to ${base.name} are not saved.` : "This new employee is not saved."), btn("save", busy === "save" ? "Saving" : "Save", () => save(), { cls: "go", off }), btn("lose", "Leave without saving", leave, { off }), btn("no", "Keep editing", () => { ask = ""; render(); focusOn("stName"); }, { off }))
      : foot(btn("save", busy === "save" ? "Saving" : draft.id ? "Save" : "Add to staff", () => save(), { cls: "go", off: off || (draft.id && !changed), title: draft.id && !changed ? "Nothing to save" : null }),
        draft.id ? btn("job", "Give a job", () => toJob(), { off: off || !!s?.working, title: s?.working ? `${base.name} is already working` : changed ? "Saves the changes first" : null }) : null,
        a ? btn("show", "Show in the office", () => { const id = a.id; leave(); close(); pick(id, true); }, { off: off || changed, title: changed ? "Save the changes first" : null }) : null,
        draft.id ? btn("remove", "Remove from staff", () => { ask = "remove"; err = null; said = ""; render(); focusOn("no"); }, { cls: "last", off: off || !!s?.working, title: s?.working ? `${base.name} is working. Wait for the job to end, or stop it first` : null }) : null),
  ];
}
// Sends something once; the dialog stays as it is until the answer is in
async function send(k, what, data) {
  if (busy) return { ok: false, again: true };
  busy = k; err = null; said = ""; render();
  const r = await post(what, data); busy = "";
  return r;
}
const fail = (r, fallback) => {
  if (r.again) return;
  const said1 = r.error || "That did not work. Try again.", text = said1[0].toUpperCase() + said1.slice(1) + (/[.!?]$/.test(said1) ? "" : ".");
  err = { field: view === "profile" && /\bname:|somebody called/i.test(text) ? "stName" : fallback || "", text }; ask = ""; render(); if (err.field) focusOn(err.field);
};
async function save() {
  if (busy) return false;
  const name = (draft.name || "").trim().replace(/\s+/g, " "), bad = (field, text) => { err = { field, text }; ask = ""; said = ""; render(); focusOn(field); return false; };
  if (!name) return bad("stName", "Give them a name.");
  if (!NAME_OK.test(name) || !/[A-Za-z0-9]/.test(name)) return bad("stName", "A name can only have letters, digits, spaces and dashes.");
  const twin = all().find((s) => s.id !== draft.id && s.name.toLowerCase() === name.toLowerCase()); if (twin) return bad("stName", `There is already somebody called ${twin.name}.`);
  const was = draft, data = { ...picked(draft), name }, old = picked(base), news = Object.fromEntries(Object.entries(data).filter(([k, v]) => !was.id || !same(v, old[k])));
  const r = await send("save", "staff", { op: was.id ? "edit" : "add", ...(was.id ? { id: was.id } : was.from ? { from: was.from } : {}), ...news });
  if (!r.ok) { fail(r); return false; }
  const id = was.id || r.id || (r.staff && r.staff.id) || "", leaving = ask === "unsaved";
  if (draft !== was) return true;
  base = { ...base, id, ...data, look: { ...data.look } }; if (same(picked(was), { ...data, name: was.name })) draft.name = name;
  if (!was.id) { if (id && !find(id)) justAdded = { jobs: 0, working: null, suggestions: [], ...base }; said = `${name} is on the staff.`; toList(id); return true; }
  const f = document.getElementById("stName"); if (f && !same(f.value, draft.name)) f.value = draft.name;
  said = "Saved."; ask = ""; if (leaving) toList(id); else { render(); focusOn("job"); }
  return true;
}
async function remove() {
  const { id, name } = base, r = await send("remove", "staff", { op: "remove", id });
  if (!r.ok) { fail(r); if (!r.again) focusOn("remove"); return; }
  if (justAdded && justAdded.id === id) justAdded = null;
  st.data.staff = (st.data.staff || []).filter((s) => s.id !== id); said = `${name} is no longer on the staff.`; toList();
}
// Keep adds the line to the notes, Drop forgets it; the server does both
async function tip(x, keep) {
  const id = draft.id, text = x.text.trim(), more = (n) => (n.trim() ? n.trimEnd() + "\n" + text : text);
  if (keep && more(draft.notes).length > MAX.notes) { err = { field: "stNotes", text: "The notes are full. Shorten them first." }; render(); focusOn("stNotes"); return; }
  const r = await send("note", "staff", { op: "note", id, suggestion: x.id, accept: keep });
  if (!r.ok) return fail(r);
  const s = (st.data.staff || []).find((q) => q.id === id); if (s) s.suggestions = (s.suggestions || []).filter((q) => (q.id || q) !== x.id);
  if (draft && draft.id === id && keep) {
    const f = document.getElementById("stNotes"); if (s) s.notes = more(s.notes || "");
    draft.notes = more(draft.notes); base.notes = more(base.notes); if (f) f.value = draft.notes;
  }
  said = keep ? "Added to the notes." : "Dropped."; render(); focusOn("keep", "stNotes");
}

// ---------- give a job ----------
async function toJob(want = {}) {
  if (dirty() && !(await save())) return;
  const list = hireProjects(), here = st.byId[st.picked];
  serial++; job = { list, project: [want.project, st.section?.project, st.focus, here && projectName(here)].find((x) => list.includes(x)) || list[0] || "", task: want.task || (job && job.id === base.id ? job.task : ""), id: base.id };
  err = null; said = ""; go("job", list.length ? "stTask" : "back");
}
function jobView() {
  const s = find(job.id), working = !!(s && s.working), none = !job.list.length, own = (DEPTS[base.dept] || {}).project;
  return [
    head(`A job for ${base.name}`, deptLabel(base.dept), "Back", back),
    h("scroll", "div", { cls: "scroll" }, h("job", "div", { cls: "words one" },
      none ? p("none", "No floor on screen has a known project folder yet. Start an agent in Claude Code first.") : null,
      none ? null : field("stProject", "Floor (project)", (st.data.demo ? "Demo: a pretend agent walks in. Nothing real is started." : "Starts a real Claude Code run in that project's folder. It works on its own and uses tokens.") + (own && own !== job.project ? ` ${deptLabel(base.dept)} is not on this floor, so they sit in General.` : ""), (x) => h("i", "select", { attrs: x, value: job.project }, ...options(job.list.map((v) => [v, v])))),
      none ? null : field("stTask", "Task", `Their about text and notes go along with it. ${left(job.task, MAX.task)}`, (x) => h("i", "textarea", { attrs: { ...x, maxlength: String(MAX.task), rows: "7", placeholder: `What should ${base.name} do?` }, value: job.task })))),
    foot(working && !busy ? p("w", `${base.name} is already working. The next job can start when this one is done.`) : null,
      none ? null : btn("start", busy === "job" ? "Starting" : "Start the job", start, { cls: "go", off: !!busy || working }), btn("no", "Cancel", back, { off: !!busy })),
  ];
}
async function start() {
  const task = job.task.trim(); if (!task) { err = { field: "stTask", text: "Write down what they should do." }; render(); focusOn("stTask"); return; }
  const { id, project } = job, name = base.name, r = await send("job", "hire", { staff: id, project, task });
  if (!r.ok) return fail(r);
  job = null; leave(); close(); toast(`${name} has started on ${project}.`);
}

// ---------- moving around ----------
function go(to, focus) { view = to; render(); body.querySelector(".scroll")?.scrollTo(0, 0); focusOn(focus, "back"); }
function focusOn(...keys) { for (const k of keys) { const n = k && (document.getElementById(k) || [...body.querySelectorAll("button")].find((b) => b.dataset.k === k && b.getAttribute("aria-disabled") !== "true")); if (n && body.contains(n)) { n.focus(); return; } } }
function toList(id) { base = draft = null; ask = ""; err = null; go("list", id || "add"); }
function leave() { const id = base && base.id; said = ""; toList(id); }
// One step back: the question, the job, the profile, then the dialog itself
function back() {
  if (busy) return;
  if (view === "job") { err = null; go("profile", "job"); }
  else if (view !== "profile") close();
  else if (ask) { const k = ask === "remove" ? "remove" : "stName"; ask = ""; render(); focusOn(k); }
  else if (dirty()) { ask = "unsaved"; err = null; said = ""; render(); focusOn("save"); }
  else leave();
}
// (not on the dialog's "close" event: that can come after it was opened again)
function close() {
  if (busy || !dlg.open) return;
  dlg.close(); base = draft = null; view = "list"; if (opener && opener.isConnected) opener.focus(); opener = null;
}

function render() {
  const had = body.contains(document.activeElement) ? document.activeElement : null, k = had && had.dataset.k;
  patch(body, [h(view === "list" ? "list" : view + serial, "div", { cls: "view " + view }, ...(view === "profile" ? profileView() : view === "job" ? jobView() : listView()))]);
  if (had && !had.isConnected) focusOn(k, "no", "back");
}

// Opens the staff list, or one employee's profile; with want ({ project?, task? }) the form for a job, filled in
export function openStaff(id, want) {
  if (!dlg) initStaff();
  if (!dlg.open) { opener = document.activeElement; seen = st.data; said = ""; view = "list"; base = draft = null; err = null; ask = ""; dlg.showModal(); }
  else if (busy || dirty()) return;
  const s = id && find(id); if (s) { openProfile(s); if (want) toJob(want); } else go("list", all().length ? all()[0].id : "add");
  if (!raf) raf = requestAnimationFrame(loop);
  if (!watch) watch = setInterval(() => { if (!dlg.open) { clearInterval(watch); watch = 0; } else if (st.data !== seen) refresh(); }, 250);
}
// "Make permanent": the same dialog with a profile made from this agent
export function keepAgent(a) { openStaff(); if (view === "list" && !busy) { if (all().length < MAX.staff) profileFrom(a); else { said = `The list is full (${MAX.staff}). Remove someone first.`; render(); } } }
// The employee with this name (any case), or null
export const staffNamed = (name) => all().find((s) => s.name.toLowerCase() === String(name || "").trim().toLowerCase()) || null;
// "hire Maya to fix the header", "hire someone called Maya in todo-app to ..." -> { id, project, task } when Maya is on the staff, else null
export function staffOrder(text) {
  const q = (/^\s*hire\s+(.*)$/is.exec(text) || [])[1]; if (!q) return null;
  const cut = q.search(/\sto\s|:\s/i), head = cut < 0 ? q : q.slice(0, cut), called = /\b(?:called|named)\s+/i.exec(head), at = called ? called.index + called[0].length : 0, low = q.slice(at).toLowerCase();
  const s = all().filter((x) => low.startsWith(x.name.toLowerCase()) && !/[\w-]/.test(low[x.name.length] || "")).sort((x, y) => y.name.length - x.name.length)[0]; if (!s) return null;
  const project = hireProjects().find((x) => ` ${head.toLowerCase()} `.includes(` ${x.toLowerCase()} `));
  const rest = called || project ? (cut < 0 ? "" : q.slice(cut)) : q.slice(s.name.length);
  return { id: s.id, project, task: rest.replace(/^[\s,:]*(?:(?:to|for)\s+)?/i, "").trim().slice(0, MAX.task) };
}
// The employee an agent plays, or null
export const staffOf = (a) => (a && a.staff && (st.data.staff || []).find((s) => s.id === a.staff)) || null;

export function initStaff() {
  if (dlg) return;
  dlg = el("dialog", null, "dlg"); dlg.id = "staffDlg"; dlg.setAttribute("aria-labelledby", "staffTitle");
  body = el("div", null, "staff"); dlg.append(body); document.body.append(dlg);
  dlg.addEventListener("input", (e) => {
    const k = FIELDS[e.target.id], v = e.target.value;
    if (k) { draft[k] = v; if (k === "dept" && !dressed) draft.look.outfit = outfitFor(v); }
    else if (e.target.id === "stTask") job.task = v; else if (e.target.id === "stProject") job.project = v;
    err = null; said = ""; render();
  });
  dlg.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back(); return; }
    const step = e.target.closest("[data-step]"); if (step && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); wear(step.dataset.step, e.key === "ArrowLeft" ? -1 : 1); }
  });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); back(); });
  dlg.addEventListener("mousedown", (e) => { if (e.target === dlg && e.detail < 2) { e.preventDefault(); if (dirty()) { if (!ask) back(); } else if (view !== "job" || !job.task) close(); } });   // beside the dialog; never loses typed text
}
