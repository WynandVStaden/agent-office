#!/usr/bin/env node
// Claude Code PreToolUse hook for "firing" an agent from the Agent Office page.
// The older, firing-only hook: scripts/install-hook.mjs now installs office-hook.js (which also does this) and
// replaces an entry for this file. It stays for settings that still point here.
//
// Reads the hook JSON from stdin. If the agent (agent_id, or the id derived from the agent's
// transcript path, or the session id of a hired run) is listed in ~/.agent-office/fired.json and
// was fired less than 24 h ago, it prints a JSON decision that denies the tool call and stops the
// agent. Otherwise it prints nothing (a strict no-op). It always exits 0 and never throws.
//
// Plain Node, no dependencies, synchronous file reads only, so it finishes well under 100 ms.
// Set AGENT_OFFICE_HOOK_DEBUG=1 to append the input's keys (never tool input values) to
// ~/.agent-office/hook-debug.log.
"use strict";

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_FIRED = 4 * 1024 * 1024; // a fired.json bigger than this is not ours: ignore it
const MAX_WAIT_MS = 2000; // longest wait for input on a pipe that has none yet
const MAX_INPUT = 64 * 1024 * 1024; // past this, the rest is drained and discarded (ids found by regex)
const DENY = {
  continue: false,
  stopReason: "Fired from Agent Office",
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: "You have been fired from Agent Office. Stop now and do not use any more tools.",
  },
};

let fs, path, os;
try { fs = require("fs"); path = require("path"); os = require("os"); } catch { process.exit(0); }

function dir() {
  try { return path.join(os.homedir(), ".agent-office"); } catch { return null; }
}

function readStdin() {
  // Synchronous read of fd 0 until EOF; stops at MAX_INPUT bytes.
  const chunks = []; let total = 0; const buf = Buffer.alloc(65536);
  let until = 0;
  for (;;) {
    let n = 0;
    try { n = fs.readSync(0, buf, 0, buf.length, null); }
    catch (e) {
      if (!e || e.code !== "EAGAIN") break;
      // nothing there yet: sleep a little instead of spinning, and give up after a while
      const now = Date.now(); if (!until) until = now + MAX_WAIT_MS; if (now > until) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); continue;
    }
    until = 0;
    if (!n) break;
    if (total < MAX_INPUT) chunks.push(Buffer.from(buf.subarray(0, n)));
    total += n; // keep draining so the writer never gets EPIPE
  }
  return Buffer.concat(chunks).toString("utf8");
}

// "…/subagents/agent-abc.jsonl" -> ["agent-abc", "abc"]; "…/<uuid>.jsonl" -> ["<uuid>"]
function idsFromPath(p) {
  if (typeof p !== "string" || !p) return [];
  const base = p.split(/[\\/]/).pop().replace(/\.jsonl$/i, "");
  if (!base) return [];
  return /^agent-/.test(base) ? [base, base.slice(6)] : [base];
}

function candidates(input) {
  const out = new Set();
  const add = (v) => { if (typeof v === "string" && v && v.length <= 200) out.add(v); };
  if (typeof input.agent_id === "string" && input.agent_id) {
    add(input.agent_id);
    add(/^agent-/.test(input.agent_id) ? input.agent_id.slice(6) : "agent-" + input.agent_id);
  }
  for (const k of ["agent_transcript_path", "transcript_path"]) {
    const ids = idsFromPath(input[k]);
    // An agent-*.jsonl path names a subagent. A main-session path names the session: only use it
    // when there is no agent_id (a hired run is its own main session; control.js may key it by sessionId).
    if (/^agent-/.test(ids[0] || "") || !input.agent_id) ids.forEach(add);
  }
  if (!input.agent_id) add(input.session_id); // hired runs: the run is a main session
  return out;
}

function firedAtMs(v) {
  if (typeof v === "number" && isFinite(v)) return v;
  if (typeof v === "string") { const t = Date.parse(v); if (isFinite(t)) return t; const n = Number(v); if (isFinite(n)) return n; }
  return NaN;
}

// fired.json as an object, or null when there is nobody in it (missing, empty, broken, huge, not a file)
function readFired() {
  try {
    const f = path.join(dir(), "fired.json"), st = fs.statSync(f);
    if (!st.isFile() || st.size > MAX_FIRED) return null;
    const o = JSON.parse(fs.readFileSync(f, "utf8"));
    return o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).length ? o : null;
  } catch { return null; }
}

function isFired(ids, fired) {
  const now = Date.now();
  for (const id of ids) {
    if (!Object.prototype.hasOwnProperty.call(fired, id)) continue;
    const e = fired[id];
    if (!e || typeof e !== "object") continue;
    const t = firedAtMs(e.firedAt);
    // No usable timestamp: still honour it (the server prunes). Otherwise only within 24 h.
    if (!isFinite(t) || now - t < MAX_AGE_MS) return true;
  }
  return false;
}

function debug(raw, input) {
  try {
    if (process.env.AGENT_OFFICE_HOOK_DEBUG !== "1") return;
    const d = dir(); if (!d) return;
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    const keys = input && typeof input === "object" ? Object.keys(input) : null;
    const line = {
      at: new Date().toISOString(),
      bytes: Buffer.byteLength(raw || ""),
      keys,
      hook_event_name: keys && typeof input.hook_event_name === "string" ? input.hook_event_name : undefined,
      tool_name: keys && typeof input.tool_name === "string" ? input.tool_name : undefined,
      agent_id: keys && typeof input.agent_id === "string" ? input.agent_id : undefined,
      agent_type: keys && typeof input.agent_type === "string" ? input.agent_type : undefined,
      tool_input_keys: keys && input.tool_input && typeof input.tool_input === "object" ? Object.keys(input.tool_input) : undefined,
    };
    fs.appendFileSync(path.join(d, "hook-debug.log"), JSON.stringify(line) + "\n", { mode: 0o600 });
  } catch { /* never fail */ }
}

// Input that did not parse (cut off or odd): pull the top-level id fields out by pattern.
function salvage(raw) {
  try {
    if (!raw || raw.length < 10) return null;
    const out = {};
    for (const k of ["hook_event_name", "agent_id", "session_id", "transcript_path", "agent_transcript_path"]) {
      const m = raw.match(new RegExp('"' + k + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.){1,500})"'));
      if (m) { try { out[k] = JSON.parse('"' + m[1] + '"'); } catch {} }
    }
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}

function main() {
  const fired = readFired();
  let raw = "", input = null;
  try { raw = readStdin(); } catch { raw = ""; }
  if (!fired && process.env.AGENT_OFFICE_HOOK_DEBUG !== "1") return; // the usual case: nobody is fired
  try { input = JSON.parse(raw); } catch { input = salvage(raw); }
  debug(raw, input);
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  if (input.hook_event_name && input.hook_event_name !== "PreToolUse") return;
  let ids;
  try { ids = candidates(input); } catch { return; }
  if (!fired || !ids.size) return;
  if (isFired(ids, fired)) process.stdout.write(JSON.stringify(DENY) + "\n");
}

try { main(); } catch { /* never fail */ }
process.exitCode = 0;
