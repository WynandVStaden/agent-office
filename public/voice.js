// Speech to text for the prompt bar, on the browser's Web Speech API. No page code in here: command.js
// shows the words and the errors. `Rec` can be passed in, which is how it is tested without a microphone.
const native = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;
const QUIET_MS = 2500, NOTHING_MS = 9000;       // stop after this much silence; give up when nothing is heard

// Who gets the audio when the browser does not do it on this computer
export function voiceCompany(ua = globalThis.navigator?.userAgent || "") {
  return /Edg\//.test(ua) ? ["Edge", "Microsoft"] : /Chrome\//.test(ua) ? ["Chrome", "Google"] : /Safari\//.test(ua) ? ["Safari", "Apple"] : ["This browser", "its speech service"];
}
const langs = (lang) => [...new Set([lang, /^en\b/i.test(lang) ? "en-US" : lang])];

// -> { kind: "none" | "local" | "download" | "cloud", lang }
// local: words are recognised on this computer; download: it can be, after a one-time language download
export async function voiceSupport(lang = globalThis.navigator?.language || "en-US", Rec = native()) {
  if (!Rec) return { kind: "none", lang };
  let later = null;
  if (typeof Rec.available === "function") for (const l of langs(lang)) {
    let s = ""; try { s = await Rec.available({ langs: [l], processLocally: true }); } catch { /* not offered */ }
    if (s === "available") return { kind: "local", lang: l };
    if ((s === "downloadable" || s === "downloading") && typeof Rec.install === "function") later ||= { kind: "download", lang: l };
  }
  return later || { kind: "cloud", lang };
}
// The one-time download for recognition on this computer -> true when it is ready
export async function installVoice(lang, Rec = native()) {
  try { return await Rec.install({ langs: [lang], processLocally: true }) === true; } catch { return false; }
}

// Plain words for what went wrong; the fix comes with it
const DICTATION = "You can also use the Mac's own Dictation: click in the text box and press the microphone key, or choose Edit, Start Dictation.";
export const VOICE_ERRORS = {
  unsupported: "This browser cannot turn speech into text. Chrome, Edge and Safari can. " + DICTATION,
  "not-allowed": "The microphone is blocked. Allow it from the icon at the left of the address bar, and check System Settings, Privacy & Security, Microphone. Then press the mic again.",
  "audio-capture": "No microphone found. Connect one, or pick it in System Settings, Sound, Input. With a headset, check that its microphone reaches the Mac.",
  "no-speech": "I did not hear anything. Check that the right microphone is chosen in System Settings, Sound, Input, then press the mic again.",
  network: "The speech service cannot be reached. " + DICTATION,
  "language-not-supported": "Speech in this language is not available here. " + DICTATION,
  failed: "Listening stopped unexpectedly. Press the mic to try again.",
};
const CODE = { "service-not-allowed": "not-allowed" };

// Starts listening. Returns { stop(), cancel() } or null when it cannot start.
//   onText(words, settled)  everything heard so far; settled: the browser will not change it any more
//   onState("starting" | "listening" | "hearing")
//   onEnd(words)            once, at the end, unless it was cancelled or there was an error
//   onError(code)           once, instead of onEnd; a key of VOICE_ERRORS. Words already shown stay valid.
export function startVoice({ onText, onEnd, onError, onState, lang, local = false, quietMs = QUIET_MS, Rec = native() } = {}) {
  const fail = (code) => { finish(); onError?.(VOICE_ERRORS[CODE[code] || code] ? CODE[code] || code : "failed"); };
  let over = false, asked = false, words = "", timer = 0, r = null;
  const finish = () => { over = true; clearTimeout(timer); };
  const wait = (ms) => { clearTimeout(timer); timer = setTimeout(() => { if (!over) words ? stop() : (drop(), fail("no-speech")); }, ms); };
  const drop = () => { try { r.abort(); } catch { /* it already ended */ } };
  const stop = () => { if (over) return; asked = true; clearTimeout(timer); timer = setTimeout(done, 1500); try { r.stop(); } catch { done(); } };   // some browsers never send the end
  const done = () => { if (over) return; finish(); onEnd?.(words); };
  if (!Rec) { fail("unsupported"); return null; }
  try {
    r = new Rec(); r.continuous = r.interimResults = true; r.maxAlternatives = 1; if (lang) r.lang = lang; if (local) r.processLocally = true;
    r.onstart = () => { if (!over && !asked) { onState?.("listening"); wait(NOTHING_MS); } };
    r.onspeechstart = () => { if (!over && !asked) { onState?.("hearing"); wait(NOTHING_MS); } };
    r.onspeechend = () => { if (!over && !asked) onState?.("listening"); };
    r.onresult = (e) => {
      if (over) return;
      const all = [...e.results]; words = all.map((x) => x[0].transcript.trim()).filter(Boolean).join(" ");
      onText?.(words, all.every((x) => x.isFinal));
      if (!asked) { onState?.("hearing"); wait(words ? quietMs : NOTHING_MS); }
    };
    r.onerror = (e) => { if (!over && !(e.error === "no-speech" && words) && e.error !== "aborted") fail(e.error); };
    r.onend = () => (words || asked || over ? done() : fail("no-speech"));
    onState?.("starting"); r.start();
  } catch { fail("failed"); return null; }
  return { stop, cancel() { if (!over) { finish(); drop(); } } };
}
