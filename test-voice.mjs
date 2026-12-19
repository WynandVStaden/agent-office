// Tests for public/voice.js with a made-up recognizer (no microphone, no browser). Run with: node test-voice.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { startVoice, voiceSupport, installVoice, voiceCompany, VOICE_ERRORS } = await import("data:text/javascript," + encodeURIComponent(readFileSync(new URL("./public/voice.js", import.meta.url), "utf8")));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let rec;
class Rec {
  constructor() { rec = this; }
  start() { setTimeout(() => this.onstart(), 1); }
  stop() { this.stopped = true; if (!this.hangs) setTimeout(() => this.onend(), 1); }
  abort() { this.aborted = true; setTimeout(() => this.onend(), 1); }
  say(...parts) { this.onspeechstart(); this.onresult({ results: parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })) }); }
}
async function run(act, o = {}) {
  const log = [], v = startVoice({ Rec, quietMs: 30, onText: (w, ok) => log.push((ok ? "= " : "~ ") + w), onEnd: (w) => log.push("end " + w), onError: (c) => { assert.ok(VOICE_ERRORS[c], c); log.push("error " + c); }, onState: (s) => log.push(s), ...o });
  await wait(5); await act(v, log); await wait(20); return log;
}
assert.deepEqual(await run(async () => { rec.say(["hello", false]); rec.say(["Hello", true], [" world", true]); await wait(40); }), ["starting", "listening", "hearing", "~ hello", "hearing", "hearing", "= Hello world", "hearing", "end Hello world"]);   // silence ends it
assert.ok(rec.stopped);
assert.deepEqual((await run((v) => { rec.say(["a b", false]); v.stop(); rec.say(["a b c", true]); })).slice(-2), ["= a b c", "end a b c"]);       // the last words still arrive after Stop
assert.deepEqual(await run((v) => v.stop()), ["starting", "listening", "end "]);                  // stopped before a word: no error
assert.deepEqual(await run((v) => { rec.say(["a", false]); v.cancel(); rec.say(["a b", true]); }), ["starting", "listening", "hearing", "~ a", "hearing"]);
assert.deepEqual((await run(() => { rec.onerror({ error: "service-not-allowed" }); rec.onend(); })).slice(2), ["error not-allowed"]);
assert.deepEqual((await run(() => { rec.onerror({ error: "odd" }); rec.onend(); })).slice(2), ["error failed"]);
assert.deepEqual((await run(() => rec.onend())).slice(2), ["error no-speech"]);
assert.deepEqual((await run(() => { rec.say(["kept", false]); rec.onerror({ error: "no-speech" }); rec.onend(); })).at(-1), "end kept");
assert.deepEqual((await run(() => { throw 0; }, { Rec: null }).catch(() => "none")), "none");
{ const log = []; assert.equal(startVoice({ Rec: class { start() { throw new Error("busy"); } }, onError: (c) => log.push(c) }), null); assert.equal(startVoice({ Rec: null, onError: (c) => log.push(c) }), null); assert.deepEqual(log, ["failed", "unsupported"]); }
assert.equal((await run(() => {}, { local: true, lang: "en-US" })) && rec.processLocally, true); rec.onend();

const may = (states) => class { static async available({ langs, processLocally }) { assert.equal(processLocally, true); return states[langs[0]] || "unavailable"; } static async install() { return true; } };
assert.deepEqual(await voiceSupport("en-ZA", null), { kind: "none", lang: "en-ZA" });
assert.deepEqual(await voiceSupport("en-ZA", class {}), { kind: "cloud", lang: "en-ZA" });
assert.deepEqual(await voiceSupport("en-ZA", may({ "en-US": "available" })), { kind: "local", lang: "en-US" });
assert.deepEqual(await voiceSupport("en-ZA", may({ "en-ZA": "downloadable" })), { kind: "download", lang: "en-ZA" });
assert.deepEqual(await voiceSupport("af-ZA", may({ "en-US": "available" })), { kind: "cloud", lang: "af-ZA" });
assert.equal(await installVoice("en-US", may({})), true); assert.equal(await installVoice("en-US", class {}), false);
assert.deepEqual(voiceCompany("Mozilla Chrome/150 Safari/5"), ["Chrome", "Google"]); assert.deepEqual(voiceCompany("Mozilla Chrome/150 Edg/150"), ["Edge", "Microsoft"]); assert.deepEqual(voiceCompany("Version/26 Safari/6"), ["Safari", "Apple"]);
console.log("voice: ok");
process.exit(0);
