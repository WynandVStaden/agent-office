#!/usr/bin/env node
// Claude Code PreToolUse hook for the Agent Office page. It runs before every tool call and does three things,
// all read from ~/.agent-office:
//
//   fired.json            the agent was fired      -> deny the call and stop the agent (as fire-hook.js does)
//   breaks.json           the agent is on a break  -> hold this call until the break is over (a real pause, no tokens)
//   inbox/<key>/*.json    messages for the agent   -> add them to its context, then note them in delivered/<id>.json
//
// <key> is the subagent's own bare agent id inside a subagent, and the session id in a main session. Never both:
// a subagent must not take the messages or the break of the session it runs in.
//
// With nothing to do it prints nothing. It always exits 0, never throws, and when a file is odd (broken, huge,
// a link, a pipe) it acts as if the file were not there, so a problem here never holds up Claude.
// AGENT_OFFICE_HOOK_DEBUG=1 appends the input's keys (never tool input values) to ~/.agent-office/hook-debug.log.
"use strict";

let fs, path, os, tty;
try { fs = require("fs"); path = require("path"); os = require("os"); tty = require("tty"); } catch { process.exit(0); }

const FIRED_MS = 24 * 60 * 60 * 1000;   // a firing counts for a day
const MAX_JSON = 4 * 1024 * 1024;       // a fired.json or breaks.json bigger than this is not ours
const MAX_MESSAGE = 64 * 1024;          // the same for one message file
const MAX_INPUT = 64 * 1024 * 1024;     // past this the input is drained and thrown away (ids found by pattern)
const INPUT_WAIT_MS = 2000;             // longest wait for input on a pipe that has none yet
const HOLD_MS = 570 * 1000;             // longest hold per call, under the 600 s hook timeout; the next call holds again
const STEP_MS = 400;                    // how often a held call looks again
const TOUCH_MS = 2000;                  // how often it says "still holding" (mtime of onbreak/<key>)
const MAX_BREAK_MS = 2 * 60 * 60 * 1000; // the page gives at most 60 minutes: a break ending later than this is not ours
const MAX_CONTEXT = 9000;               // characters of messages per call; the rest stays queued
const MAX_FILES = 1000;                 // files looked at in one inbox per call
const MESSAGE_MS = 24 * 60 * 60 * 1000; // a message nobody came for in a day is out of date (the page says "failed" by then)
const CLAIM_STALE_MS = 30 * 1000;       // a claim this old was left by a hook that was killed: put it back
const KEY = /^[\w-]{1,128}$/;
const FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
const STARTED = Date.now();
const DEBUG = process.env.AGENT_OFFICE_HOOK_DEBUG === "1";
const DENY = {
  continue: false,
  stopReason: "Fired from Agent Office",
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: "You have been fired from Agent Office. Stop now and do not use any more tools.",
  },
};

let home = ""; try { home = path.join(os.homedir(), ".agent-office"); } catch { process.exit(0); }
const at = (...p) => path.join(home, ...p);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const attempt = (f, other) => { try { return f(); } catch { return other; } };
const isMap = (o) => !!o && typeof o === "object" && !Array.isArray(o);
const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

// ---------- input ----------

// All of stdin, read synchronously.
function readStdin() {
  const chunks = [], buf = Buffer.alloc(65536);
  let total = 0, giveUp = 0;
  if (tty.isatty(0)) return "";
  for (;;) {
    let n = 0;
    try { n = fs.readSync(0, buf, 0, buf.length, null); }
    catch (e) {
      if (!e || e.code !== "EAGAIN") break;
      const now = Date.now(); giveUp = giveUp || now + INPUT_WAIT_MS;
      if (now > giveUp) break;
      sleep(5); continue;
    }
    giveUp = 0;
    if (!n) break;
    if (total < MAX_INPUT) chunks.push(Buffer.from(buf.subarray(0, n)));
    total += n;   // keep draining so the writer never gets EPIPE
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Input that did not parse (cut off or odd): pull the id fields out by pattern.
function salvage(raw) {
  const out = {};
  for (const k of ["hook_event_name", "agent_id", "session_id", "transcript_path", "agent_transcript_path"]) {
    const m = raw.match(new RegExp('"' + k + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.){1,500})"'));
    if (m) attempt(() => { out[k] = JSON.parse('"' + m[1] + '"'); });
  }
  return Object.keys(out).length ? out : null;
}

const bare = (id) => id.replace(/^agent-/, "");
// ".../agent-abc.jsonl" -> "agent-abc", ".../<uuid>.jsonl" -> "<uuid>"
const stem = (p) => (typeof p === "string" ? p.split(/[\\/]/).pop().replace(/\.jsonl$/i, "") : "");

// Who is calling. key: the bare id of the subagent, or the session id of a main session (a lead or a hired run);
// null when it cannot be a file name. ids: the names fired.json may have for the same caller.
function caller(input) {
  const str = (v) => (typeof v === "string" ? v : "");
  let agent = str(input.agent_id);
  if (!agent) agent = [input.agent_transcript_path, input.transcript_path].map(stem).find((s) => /^agent-/.test(s)) || "";
  if (!agent && input.agent_id) return { ids: [], key: null };   // a subagent with an id we cannot read is not its session
  const ids = (agent ? [bare(agent), "agent-" + bare(agent)] : [str(input.session_id), stem(input.transcript_path)]).filter(Boolean);
  return { ids, key: KEY.test(ids[0]) ? ids[0] : null };
}

// ---------- files ----------

// Text of a regular file up to max bytes, or null. Never follows a link at `file`, never blocks on a pipe.
function readSmall(file, max) {
  let fd;
  try {
    fd = fs.openSync(file, FLAGS);
    const st = fs.fstatSync(fd);
    return st.isFile() && st.size <= max ? fs.readFileSync(fd, "utf8") : null;
  } catch { return null; }
  finally { if (fd !== undefined) attempt(() => fs.closeSync(fd)); }
}

// A JSON map in our folder, or null when it has nothing in it. Parsed again only when the file changed.
const seen = {};
function readMap(name) {
  const st = attempt(() => fs.statSync(at(name)));
  if (!st || !st.isFile() || st.size > MAX_JSON) return null;
  const sig = [st.ino, st.size, st.mtimeMs].join();
  if (!seen[name] || seen[name].sig !== sig) {
    // the real path: fired.json itself may be a link (fire-hook.js allows that too)
    const map = attempt(() => JSON.parse(readSmall(fs.realpathSync(at(name)), MAX_JSON)));
    seen[name] = { sig, map: isMap(map) && Object.keys(map).length ? map : null };
  }
  return seen[name].map;
}

// Is it a real folder (not a link)? With `make`, create it when it is missing.
function folder(p, make) {
  if (make) attempt(() => fs.mkdirSync(p, { recursive: true, mode: 0o700 }));
  return attempt(() => fs.lstatSync(p).isDirectory(), false);
}

// Write to stdout right now; true when all of it got out.
function print(obj) {
  const b = Buffer.from(JSON.stringify(obj) + "\n"), giveUp = Date.now() + INPUT_WAIT_MS;
  for (let i = 0; i < b.length;) {
    try { i += fs.writeSync(1, b, i); }
    catch (e) { if (!e || e.code !== "EAGAIN" || Date.now() > giveUp) return false; sleep(5); }
  }
  return true;
}

// ---------- fired ----------

function isFired(who) {
  const fired = readMap("fired.json"); if (!fired) return false;
  return who.ids.some((id) => {
    const e = own(fired, id); if (!isMap(e)) return false;
    const t = typeof e.firedAt === "string" ? Date.parse(e.firedAt) || Number(e.firedAt) : Number(e.firedAt);
    return !(Date.now() - t >= FIRED_MS);   // no usable time still counts: the server prunes
  });
}

// ---------- breaks ----------

function onBreak(key) {
  const b = own(readMap("breaks.json") || {}, key), left = isMap(b) ? Number(b.until) - Date.now() : 0;
  return left > 0 && left < MAX_BREAK_MS ? left : 0;
}

// Hold this call while the break lasts. Ends at once when it is removed, over, the agent is fired or Claude is gone.
function hold(who) {
  if (!onBreak(who.key)) return;
  const mark = at("onbreak", who.key), parent = process.ppid, ok = folder(at("onbreak"), true);
  let touched = 0;
  for (let left; (left = onBreak(who.key)) && !isFired(who) && process.ppid === parent;) {
    const now = Date.now(), room = STARTED + HOLD_MS - now;
    if (room <= 0) break;
    if (ok && now - touched >= TOUCH_MS) { touched = now; touch(mark); }
    sleep(Math.min(STEP_MS, left, room));
  }
  // another call of the same agent may still be holding: it makes the file again at its next touch
  if (ok) attempt(() => fs.unlinkSync(mark));
}

function touch(file) {
  attempt(() => {
    const c = fs.constants, fd = fs.openSync(file, c.O_WRONLY | c.O_CREAT | (c.O_NOFOLLOW || 0) | (c.O_NONBLOCK || 0), 0o600);
    try { const t = new Date(); fs.futimesSync(fd, t, t); } finally { fs.closeSync(fd); }
  });
}

// ---------- messages ----------

const wrap = (text) => `Message from the user, sent from their Agent Office page: "${text}"`;

// Claim what fits: whoever renames the file first has the message, so two calls at once never both give it.
function claim(key) {
  const dir = at("inbox", key), taken = [];
  if (!folder(at("inbox")) || !folder(dir)) return taken;
  const names = attempt(() => fs.readdirSync(dir), []);
  for (const n of names) {
    const m = /^(.+\.json)\.claimed-\d+$/.exec(n); if (!m) continue;
    attempt(() => {   // ctime is when it was claimed
      if (Date.now() - fs.lstatSync(path.join(dir, n)).ctimeMs < CLAIM_STALE_MS) return;
      fs.renameSync(path.join(dir, n), path.join(dir, m[1])); names.push(m[1]);
    });
  }
  let room = MAX_CONTEXT;
  for (const n of [...new Set(names)].filter((s) => /^[^.].*\.json$/.test(s)).sort().slice(0, MAX_FILES)) {
    const file = path.join(dir, n), raw = readSmall(file, MAX_MESSAGE), msg = raw && attempt(() => JSON.parse(raw));
    if (!isMap(msg) || typeof msg.text !== "string" || !msg.text.trim()) continue;   // not a message: leave it alone
    if (Date.now() - Number(msg.at) > MESSAGE_MS) continue;   // no usable time counts as new
    const text = wrap(msg.text.replace(/[\0-\x08\x0b-\x1f\x7f]/g, "").slice(0, MAX_CONTEXT - wrap("").length));
    if (text.length > room) break;   // keep the order: the rest waits for the next call
    const mine = `${file}.claimed-${process.pid}`;
    try { fs.renameSync(file, mine); } catch { continue; }   // another call was first
    room -= text.length + 2;
    const name = n.slice(0, -5), id = [msg.id, name].find((v) => typeof v === "string" && KEY.test(v));
    taken.push({ id, text, file, mine });
  }
  return taken;
}

// The page shows "delivered" only once this note is there, so it is written after the text went out.
function note({ id, mine }) {
  const ok = id && folder(at("delivered"), true);
  if (ok) {
    const to = at("delivered", id + ".json"), tmp = at("delivered", `.${id}.${process.pid}.tmp`);
    try { fs.writeFileSync(tmp, JSON.stringify({ id, at: Date.now() }), { mode: 0o600, flag: "wx" }); fs.renameSync(tmp, to); }
    catch {
      attempt(() => fs.unlinkSync(tmp));
      attempt(() => fs.renameSync(mine, to));   // disk full: the message file itself is the note, that takes no space
    }
  }
  attempt(() => fs.unlinkSync(mine));
}

function deliver(key) {
  const taken = claim(key); if (!taken.length) return;
  const additionalContext = taken.map((m) => m.text).join("\n\n");
  if (print({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext } })) taken.forEach(note);
  else for (const m of taken) attempt(() => fs.renameSync(m.mine, m.file));   // nobody is listening: back in the queue
}

// ---------- main ----------

function debug(raw, input) {
  attempt(() => {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    const o = isMap(input) ? input : {}, s = (v) => (typeof v === "string" ? v : undefined);
    fs.appendFileSync(at("hook-debug.log"), JSON.stringify({
      at: new Date().toISOString(), bytes: Buffer.byteLength(raw), keys: Object.keys(o),
      hook_event_name: s(o.hook_event_name), tool_name: s(o.tool_name), agent_id: s(o.agent_id), agent_type: s(o.agent_type),
      tool_input_keys: isMap(o.tool_input) ? Object.keys(o.tool_input) : undefined,
    }) + "\n", { mode: 0o600 });
  });
}

function main() {
  const raw = readStdin();
  const inbox = attempt(() => fs.readdirSync(at("inbox")).length, 0);
  if (!inbox && !readMap("fired.json") && !readMap("breaks.json") && !DEBUG) return;   // the usual case
  const whole = attempt(() => JSON.parse(raw)), input = whole || salvage(raw);
  if (DEBUG) debug(raw, input);
  if (!isMap(input) || (input.hook_event_name && input.hook_event_name !== "PreToolUse")) return;
  const who = caller(input);
  const mine = whole && who.key;   // ids found by pattern are good enough for "fired", not to take somebody's messages
  if (mine) hold(who);
  if (isFired(who)) print(DENY);
  else if (mine) deliver(who.key);
}

attempt(main);
process.exitCode = 0;
