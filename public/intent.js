// Reads a typed or spoken line as an office command. Pure: no page, no network.
//   parseIntent(text, ctx) -> [] when it is just text, one intent, or a few when it is unclear who is meant
//   ctx = { people: [{ id, name, project, dept, lead }], depts: [{ id, label, project|null }], projects: [name],
//           here: the project in view or null, target: { kind, id?, project?, dept? } | null }
// Intents, each with a `label` for its button:
//   { do:"message", to, text }            to = the receiver for /api/message, or { kind:"everyone", project|null }
//   { do:"break", on, who, minutes? }     who = the same shapes
//   { do:"hire", project, dept, text, name?, count?, asked? }   count: 2 or more people for the same place ("hire 5 testers"),
//                                         at most TEAM; asked: the number said when it was more than that
//   { do:"fire", id }                     only ever opens the question
//   { do:"music", on }
const WORDS = { one: 1, two: 2, three: 3, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60 };
const ALIAS = {
  research: "research researchers researcher", frontend: "design designers designer ui frontend|front end|design and ui",
  backend: "server api backend|back end|server and api", data: "data database", qa: "qa testing testers tester tests|q a|qa and testing|quality",
  security: "security", review: "review reviewers reviewer|code review|code reviewer", docs: "docs doc documentation writing writers writer|docs and writing",
  ops: "ops devops build release|build and release", general: "general",
};
const MAX = 4, TEAM = 6;          // TEAM: the server runs at most 6 hires at once (control.js MAX_HIRED)
const COUNT = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, few: 3 };
const norm = (s) => String(s).toLowerCase().replace(/['’]s\b/g, "").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const uniq = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()];
const aliases = (id) => (ALIAS[id] || "").split("|").flatMap((p, i) => (i ? [p] : p.split(" ")));

// One letter off ("pixal" for "pixel"), for what speech recognition makes of names
function near(a, b) {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}

const person = (p) => ({ kind: p.lead ? "lead" : "agent", id: p.id, name: p.lead ? `${p.name === "Lead" ? "the lead" : p.name} of ${p.project}` : p.name, project: p.project });
// The floor in view wins; otherwise everybody it could be
const closest = (list, ctx) => { const mine = list.filter((x) => x.project === ctx.here); return mine.length ? mine : list; };

function sections(q, ctx, floor) {
  const d = ctx.depts.filter((s) => norm(s.label) === q), all = d.length ? d : ctx.depts.filter((s) => aliases(s.id).includes(q));
  return all.flatMap((s) => {
    const at = (project, empty) => ({ kind: "section", project, dept: s.id, name: s.label, empty });
    const staffed = uniq(ctx.people.filter((p) => !p.lead && p.dept === s.id && (!floor || p.project === floor)).map((p) => p.project), String);
    if (floor) return [at(floor, !staffed.length)];
    if (staffed.length) return closest(staffed.map((p) => at(p, false)), ctx);
    return closest((s.project ? [s.project] : ctx.projects).map((p) => at(p, true)), ctx);
  });
}
// "pixel", "the qa team in todo app", "everyone", "them" -> who that can be
function whoIs(phrase, ctx, exact) {
  let q = norm(phrase).replace(/^(the|our|my) /, ""), floor = null;
  if (!q) return [];
  for (const p of ctx.projects) { const m = q.match(new RegExp(`^(.+) (?:in|on|at|from|of) (?:the )?${norm(p)}(?: floor| project)?$`, "u")); if (m) { q = m[1]; floor = p; } }
  if (/^(everyone|everybody|all|all of them|you all|team|whole team|whole office|office)$/.test(q)) return [{ kind: "everyone", project: floor || ctx.here, name: "everyone" }];
  if (/^(him|her|them|it|this one)$/.test(q) && ctx.target) {
    if (ctx.target.kind === "section") return [{ ...ctx.target, name: (ctx.depts.find((d) => d.id === ctx.target.dept) || { label: "the section" }).label }];
    return ctx.people.filter((p) => p.id === ctx.target.id).map(person);
  }
  const P = floor ? ctx.people.filter((p) => p.project === floor) : ctx.people;
  let hits = P.filter((p) => norm(p.name) === q);
  if (!hits.length && /^(lead|team lead|boss|manager)$/.test(q)) hits = P.filter((p) => p.lead);
  if (hits.length) return closest(hits, ctx).map(person);
  const s = sections(q.replace(/ (team|people|section|department|folks|guys|room)$/, ""), ctx, floor);
  if (s.length || exact) return s;
  hits = P.filter((p) => !p.lead && near(norm(p.name), q));
  return new Set(hits.map((p) => norm(p.name))).size === 1 ? closest(hits, ctx).map(person) : [];
}

const place = (w, all) => (w.kind === "section" || w.kind === "everyone" || all.length > 1 && w.kind === "agent" ? (w.project ? " in " + w.project : w.kind === "everyone" ? " on all floors" : "") : "");
const address = ({ kind, id, project, dept }) => (kind === "section" ? { kind, project, dept } : kind === "everyone" ? { kind, project: project || null } : { kind, id });
const each = (who, make) => who.slice(0, MAX).map((w) => make(w, w.name + place(w, who)));

function messageTo(rest, ctx, exact) {
  const ends = [...rest.slice(0, 200).matchAll(/\S+/g)].slice(0, 8).map((m) => m.index + m[0].length);
  for (const end of ends.reverse()) {                                      // the longest name that is one
    const who = whoIs(rest.slice(0, end), ctx, exact); if (!who.length) continue;
    const text = cap(rest.slice(end).trim().replace(/^[,:;-]+\s*/, "").replace(/^(to|that)\s+/i, "").trim());
    if (text) return each(who, (w, label) => (w.empty ? hire(w.project, w.dept, w.name, text) : { do: "message", to: address(w), text, label: "Send to " + label }));
  }
  return [];
}
const hire = (project, dept, label, text, name, count) => ({ do: "hire", project, dept, text, ...(count > 1 ? { count } : name ? { name } : {}),
  label: `Hire ${count > 1 ? count + " people" : name || "someone"} for ${label}, ${project}` });

function minutesIn(s) {
  if (/\bhalf an hour\b/.test(s)) return 30; if (/\ban hour\b/.test(s)) return 60; if (/\bquarter of an hour\b/.test(s)) return 15;
  const m = s.match(/\b(\d+|[a-z]+)[ -]min/), n = m && (+m[1] || WORDS[m[1]]);
  return n ? Math.min(60, Math.max(1, n)) : undefined;
}
const SPAN = "(?:\\s+(?:for|of)\\s+(?:an?|half|\\d+|[a-z]+)\\b[a-z -]*)?", BREAK = `(?:an?|the)\\s+(?:(?:short|quick|little|coffee|\\d+|[a-z]+)[ -](?:min(?:ute)?s?[ -])?)?(?:break|rest|breather)`;
const ON = [`(?:give|let)\\s+(.+?)\\s+(?:(?:take|have)\\s+)?${BREAK}${SPAN}`, `(?:send|put)\\s+(.+?)\\s+(?:on\\s+${BREAK}|to\\s+the\\s+lounge)${SPAN}`, `(.+?)[, ]\\s*(?:(?:can|should|may)\\s+)?(?:take|have)\\s+${BREAK}${SPAN}`, `pause\\s+(.+?)${SPAN}`];
const OFF = ["(?:get|send|call|bring)\\s+(.+?)\\s+back(?:\\s+(?:to\\s+work|from\\s+(?:the\\s+|their\\s+|a\\s+)?(?:break|lounge)))?", "(.+?)[, ]\\s*(?:go\\s+|get\\s+)?back\\s+to\\s+work", "(?:end|stop)\\s+(.+?)(?:['’]s)?\\s+break", "(?:resume|unpause)\\s+(.+?)"];
const find = (list, s) => { for (const r of list) { const m = s.match(new RegExp(`^${r}$`, "i")); if (m) return m; } return null; };
const AGENT = "(?:agent|someone|somebody|person|worker|helper|colleague|teammate|people|persons|agents|workers|helpers|colleagues|teammates)";
const HOW_MANY = `(?:\\d+|${Object.keys(COUNT).join("|")})`;

export function parseIntent(text, ctx) {
  const c = { people: [], depts: [], projects: [], here: null, target: null, ...ctx };
  const raw = String(text || "").trim().replace(/^(?:(?:ok|okay|so|um|uh|please|right|now|hey claude|claude|can you|could you|would you)[, ]+)+/i, "");
  const s = raw.replace(/[.!?\s]+$/, "").replace(/[, ]+(please|now|thanks|thank you)$/i, "");
  if (!s) return [];
  let m;

  if (s.length < 200 && (m = order(s, c)).length) return m;                // the rest can be long

  if ((m = raw.match(new RegExp(`^(?:hire|(?:start|get|bring in|add|find)(?=(?:\\s+me)?(?:\\s+(?:an?|another|new|more|${HOW_MANY}))*\\s+(?:[a-z]+\\s+)?${AGENT}\\b))\\s+(?:me\\s+)?(.*)$`, "is")))) { const h = hiring(m[1], c); if (h.length) return h; }

  if ((m = raw.match(/^(?:ask|tell|message|remind)\s+(.+)$/is))) return messageTo(m[1], c);
  if ((m = raw.match(/^(?:hey|hi|hello)[, ]+(.+)$/is))) return messageTo(m[1], c, true);
  if ((m = raw.match(/^@?([^,:]{2,40})[,:]\s+(.+)$/s))) { const who = whoIs(m[1], c, true); if (who.length && who[0].kind !== "everyone") return messageTo(m[1] + " " + m[2], c, true); }
  if ((m = raw.match(/^(\S+)\s+((?:please|can you|could you)\s.+)$/is)) && whoIs(m[1], c, true).length) return messageTo(m[1] + " " + m[2], c, true);
  return [];
}

// Music, breaks and firing: the whole line is the order
function order(s, c) {
  let m;
  if (/^(play|start|turn on|put on)\s+(the\s+|some\s+)?music(\s+on)?$|^(turn\s+(the\s+)?)?music on$/i.test(s)) return [{ do: "music", on: true, label: "Play music" }];
  if (/^(stop|pause|turn off|mute)\s+(the\s+)?music$|^(turn\s+(the\s+)?)?music off$/i.test(s)) return [{ do: "music", on: false, label: "Stop the music" }];

  if (/^(?:go\s+)?back to work(?:,? everyone| everybody)?$|^(?:the\s+)?break(?:'s| is) over$/i.test(s)) return [{ do: "break", on: false, who: { kind: "everyone", project: c.here }, label: `Call everyone ${c.here ? "in " + c.here : "on all floors"} back to work` }];
  if ((m = find(OFF, s))) { const r = each(whoIs(m[1], c).filter((w) => !w.empty), (w, n) => ({ do: "break", on: false, who: address(w), label: `Call ${n} back to work` })); if (r.length) return r; }
  if ((m = find(ON, s))) {
    const minutes = minutesIn(s.toLowerCase()), r = each(whoIs(m[1], c).filter((w) => !w.empty), (w, n) => ({ do: "break", on: true, who: address(w), ...(minutes ? { minutes } : {}), label: `Give ${n} a break${minutes ? ` for ${minutes} minutes` : ""}` }));
    if (r.length) return r;
  }

  if ((m = s.match(/^(?:fire|sack|dismiss)\s+(.+)$/i) || s.match(/^let\s+(.+?)\s+go$/i))) {
    const r = each(whoIs(m[1], c, true).filter((w) => w.kind === "agent"), (w, n) => ({ do: "fire", id: w.id, label: `Fire ${n}` })); if (r.length) return r;
  }
  return [];
}

// "someone for docs in todo-app to write the readme", "a tester called Nova to ..."
function hiring(rest, c) {
  const at = rest.search(/(?:^|\s)to\s|:\s/), head = " " + (at < 0 ? rest : rest.slice(0, at)).replace(/[.!?\s]+$/, "") + " ", text = at < 0 ? "" : cap(rest.slice(at).replace(/^(\s*to\s+|:\s*)/i, "").trim());
  const name = (head.match(/\s(?:called|named)\s+([\w-]{1,24})/i) || [])[1];
  // "5 people", "three more testers", "a couple of agents": how many (one unless it says more)
  const many = head.match(new RegExp(`^ (?:a )?(${HOW_MANY})(?: of)?(?: (?:more|new|extra))? `, "i")), n = many ? +many[1] || COUNT[many[1].toLowerCase()] : 1;
  const q = " " + norm((many ? " " + head.slice(many[0].length) : head).replace(/\s(?:called|named)\s+[\w-]+/i, "")) + " ";
  const floor = c.projects.filter((p) => q.includes(` ${norm(p)} `)).sort((a, b) => b.length - a.length)[0] || c.here;
  const said = floor ? q.replace(` ${norm(floor)} `, " ") : q;
  const hit = c.depts.map((d) => ({ d, n: Math.max(0, ...[norm(d.label), ...(d.id === "general" ? [] : aliases(d.id))].filter((w) => said.includes(` ${w} `)).map((w) => w.length)) })).filter((x) => x.n).sort((a, b) => b.n - a.n)[0];
  // without a section it must at least be about an agent: "hire purchase page" is just text
  if (!hit && !new RegExp(`\\s${AGENT}\\s|^ (?:an?|another|new|one)? ?(?:new one|one)? ?(?:in|on)? ?(?:the )?$`, "i").test(said)) return [];
  const d = hit ? hit.d : c.depts.find((x) => x.id === "general") || { id: "general", label: "General", project: null };
  const floors = d.project ? [d.project] : floor ? [floor] : c.projects;
  const count = Math.min(TEAM, Math.max(1, n || 1)), over = n > TEAM ? { asked: n, label: ` (${TEAM} at most at once)` } : null;
  return floors.slice(0, MAX).map((p) => { const o = hire(p, d.id, d.label, text, name && cap(name), count); return over ? { ...o, asked: over.asked, label: o.label + over.label } : o; });
}
