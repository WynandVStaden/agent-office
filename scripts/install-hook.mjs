#!/usr/bin/env node
// Installs (or removes) hooks/office-hook.js as a Claude Code PreToolUse hook in ~/.claude/settings.json, so agents
// get messages, take breaks and stop when fired from the Agent Office page. An older fire-hook.js entry is replaced.
//
//   node scripts/install-hook.mjs              add the hook (idempotent; backs up settings.json first)
//   node scripts/install-hook.mjs --dry-run    print exactly what would be added, change nothing
//   node scripts/install-hook.mjs --uninstall  remove the hook (also works with --dry-run)
//   node scripts/install-hook.mjs --status     say what is installed now, change nothing
//
// Only the user runs this without --dry-run. Other hooks and settings are left untouched.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry-run") || args.has("-n");
const STATUS = args.has("--status");
const UNINSTALL = args.has("--uninstall") || args.has("-u");
if (args.has("--help") || args.has("-h")) {
  console.log("usage: node scripts/install-hook.mjs [--dry-run] [--uninstall] [--status]");
  process.exit(0);
}
for (const a of args) if (!["--dry-run", "-n", "--uninstall", "-u", "--status"].includes(a)) {
  console.error(`install-hook: unknown option ${a}`); process.exit(2);
}

const fail = (msg) => { console.error(`install-hook: ${msg}`); process.exit(1); };

const here = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.resolve(here, "..", "hooks", "office-hook.js");
let SETTINGS = path.join(os.homedir(), ".claude", "settings.json");
try { SETTINGS = fs.realpathSync(SETTINGS); } catch {   // a link into a dotfiles folder stays a link
  if (fs.lstatSync(SETTINGS, { throwIfNoEntry: false })) fail(`${SETTINGS} is a link to a file that cannot be reached; not touching it.`);
}
const quote = (p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : process.platform === "win32" ? JSON.stringify(p) : "'" + p.replace(/'/g, "'\\''") + "'");
const MARK = "--agent-office";   // marks the hook as ours, so no other tool's hook is touched
const COMMAND = `node ${quote(HOOK)} ${MARK}`;
const ENTRY = { matcher: "*", hooks: [{ type: "command", command: COMMAND, timeout: 600 }] };   // seconds: a break holds a call for up to 570, then the next one

// A hook command that runs office-hook.js (or the older fire-hook.js) with our mark counts as ours (so moving the checkout and
// reinstalling replaces the old path instead of adding a second hook); nothing else is touched.
const isOurs = (h) => h && typeof h.command === "string" && /(?:fire|office)-hook\.js["']?\s+--agent-office\s*$/.test(h.command.trim());

if (!UNINSTALL && !STATUS && !fs.existsSync(HOOK)) fail(`hook not found at ${HOOK}`);

let text = null, settings = {};
try { text = fs.readFileSync(SETTINGS, "utf8"); } catch (e) {
  if (e.code !== "ENOENT") fail(`cannot read ${SETTINGS}: ${e.message}`);
}
if (text != null && text.trim()) {
  try { settings = JSON.parse(text); } catch (e) { fail(`${SETTINGS} is not valid JSON (${e.message}); not touching it.`); }
}
const isMap = (o) => !!o && typeof o === "object" && !Array.isArray(o);
if (!isMap(settings)) fail(`${SETTINGS} is not a JSON object; not touching it.`);
if (settings.hooks != null && !isMap(settings.hooks)) fail(`"hooks" in ${SETTINGS} is not an object; not touching it.`);
if (settings.hooks?.PreToolUse != null && !Array.isArray(settings.hooks.PreToolUse)) fail(`"hooks.PreToolUse" in ${SETTINGS} is not a list; not touching it.`);

const next = structuredClone(settings);
next.hooks ??= {};
const groups = next.hooks.PreToolUse ?? [];

// Drop our hook from every group; drop groups left empty by that.
const old = groups.flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks.filter(isOurs).map((h) => ({ ...h, matcher: g.matcher })) : []));
const removed = old.length;
const kept = [];
for (const g of groups) {
  if (!g || !Array.isArray(g.hooks)) { kept.push(g); continue; }
  const hs = g.hooks.filter((h) => !isOurs(h));
  if (hs.length) kept.push({ ...g, hooks: hs });
  else if (!g.hooks.length) kept.push(g);
}

const want = ENTRY.hooks[0];
const already = removed === 1 && old[0].matcher === "*" && old[0].type === "command" && old[0].command === COMMAND && old[0].timeout === want.timeout;
const show = (h) => `  ${h.command}   (timeout ${h.timeout ?? "not set"})`;

if (STATUS) {
  console.log(`Settings: ${SETTINGS}`);
  if (!removed) console.log("Agent Office hook: not installed. Messages, breaks and firing do not reach Claude.");
  for (const h of old) {
    const file = h.command.replace(/\s+--agent-office\s*$/, "").replace(/^\S+\s+/, "").replace(/^["']|["']$/g, "").replace(/'\\''/g, "'");
    console.log(`Agent Office hook: ${/office-hook/.test(file) ? "installed (messages, breaks, firing)" : "older version, firing only"}\n${show(h)}`);
    if (!fs.existsSync(file)) console.log(`  Problem: that file does not exist.`);
  }
  if (settings.disableAllHooks) console.log(`Problem: "disableAllHooks" is on in these settings, so no hook runs.`);
  if (!already) console.log(`To ${removed ? "update" : "install"} it: node ${quote(fileURLToPath(import.meta.url))}`);
  process.exit(0);
}

if (UNINSTALL) {
  if (!removed) { console.log(`No Agent Office hook in ${SETTINGS}; nothing to remove.`); process.exit(0); }
  if (kept.length) next.hooks.PreToolUse = kept; else delete next.hooks.PreToolUse;
  if (!Object.keys(next.hooks).length) delete next.hooks;
} else {
  if (already) { console.log(`Already installed in ${SETTINGS}, nothing to change:\n${show(old[0])}`); process.exit(0); }
  next.hooks.PreToolUse = [...kept, ENTRY];
}

const say = (verb) => (DRY ? "Would " + verb : verb === "add" ? "Adding" : "Removing");
console.log(`Settings: ${SETTINGS}`);
if (removed) console.log(`${say("remove")} from hooks.PreToolUse:\n${old.map(show).join("\n")}`);
if (!UNINSTALL) console.log(`${say("add")} to hooks.PreToolUse:\n${JSON.stringify(ENTRY, null, 2)}`);
console.log("Everything else in the file stays as it is.");
if (DRY) { console.log("Dry run: nothing was written."); process.exit(0); }

const tmp = `${SETTINGS}.agent-office-${process.pid}.tmp`;
try {
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
  if (text != null) {
    const backup = `${SETTINGS}.agent-office-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    fs.writeFileSync(backup, text, { mode: 0o600, flag: "wx" });
    console.log(`Backup: ${backup}`);
  }
  const mode = text != null ? fs.statSync(SETTINGS).mode & 0o777 : 0o600, indent = /^\s*\{\r?\n([ \t]+)/.exec(text || "")?.[1] ?? 2;
  fs.writeFileSync(tmp, JSON.stringify(next, null, indent) + "\n", { mode });
  const now = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, "utf8") : null;
  if (now !== text) throw new Error("the settings changed in the meantime; run this again");
  fs.renameSync(tmp, SETTINGS);
} catch (e) {
  fs.rmSync(tmp, { force: true });
  fail(`${e.message}. The settings were not changed.`);
}
console.log(UNINSTALL ? "Done: the Agent Office hook is removed." : "Done. New Claude Code sessions use it; restart the ones that are open.");
