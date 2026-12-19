// Office sound: the mix (everything, music, office sounds, effects, voices) and the fire and hire effects,
// all synthesised with the Web Audio API (no audio files). The Sound menu itself is mixer.js.
// The page calls startWatcher() once; it then reads st.data.agents every 100 ms and plays the fire set
// when an agent is newly fired and the hire set when a hired agent newly arrives.
import { st, workers, clock, cv, store, linkLog } from "./state.js";
import { live, stats, count, after, bus, run, osc, filter, env, line, wire, buffers, loop } from "./audio.js";
import { setMusic, playingNow, player, STATIONS } from "./music.js";
import { setAmbience, ambience } from "./ambience.js";
import { canSpeak, say, hush, voiceTick, onSpeak } from "./voices.js";
export { stats, STATIONS, canSpeak };

const KEY = "agentOffice.mix", OLD_KEY = "agentOffice.sound", SWISH_KEY = "agentOffice.swish", VOLUME = 0.6;
const MAX_SCREAMS = 2, MAX_BURNS = 3;
let swishOn = store.get(SWISH_KEY) === "1";
let ac = null, master = null, out = null;                          // out: the parts' own volume nodes

// ---------- the mix ----------
// What the user chose, remembered. Slider positions are 0..100; music, office sounds and voices start off.
const START = { on: store.get(OLD_KEY) !== "0", station: "lofi", music: { on: false, v: 60 }, office: { on: false, v: 60 }, fx: { on: true, v: 100 }, voices: { on: false, v: 80 } };
export const PARTS = ["music", "office", "fx", "voices"];
const mix = (() => {
  let o = null; try { o = JSON.parse(store.get(KEY)); } catch { /* start fresh */ }
  o = o || {}; const m = { on: typeof o.on === "boolean" ? o.on : START.on, station: Object.hasOwn(STATIONS, o.station || "") ? o.station : START.station };
  for (const k of PARTS) { const p = o[k] || {}; m[k] = { on: typeof p.on === "boolean" ? p.on : START[k].on, v: Number.isFinite(p.v) ? Math.max(0, Math.min(100, p.v)) : START[k].v }; }
  return m;
})();
const listeners = new Set(), changed = () => { for (const fn of listeners) fn(mix); };
export const onMix = (fn) => { listeners.add(fn); fn(mix); };         // also called when the music really starts or stops
const level = (k) => (mix.on && mix[k].on ? (mix[k].v / (k === "fx" ? 100 : 60)) ** 1.6 : 0);   // an ear-friendly slider; 1 at its start position
const speech = () => mix.on && mix.voices.on;
// patch: { on, station, music: { on, v }, office, fx, voices }, any of them. Call it from a click or a key, so audio may start.
export function setMix(patch) {
  const spoke = speech();
  for (const [k, v] of Object.entries(patch)) if (v && typeof v === "object") Object.assign(mix[k], v); else mix[k] = v;
  store.set(KEY, JSON.stringify(mix)); store.set(OLD_KEY, mix.on ? null : "0");
  if (spoke && !speech()) hush();
  unlock(); apply(); changed();
}
export const getMix = () => mix;
export const tryVoice = () => speech() && say("Office", "Voices are on.", mix.voices.v / 100);
export const musicOn = () => !!playingNow() && !!ac && ac.state === "running";
export function nextStation() {                                    // the jukebox: music on, or the next station
  const ids = Object.keys(STATIONS), id = mix.on && mix.music.on ? ids[(ids.indexOf(mix.station) + 1) % ids.length] : mix.station;
  setMix({ on: true, station: id, music: { on: true } }); return STATIONS[id].label;
}
// Brings the running audio in line with the mix. Music and office sounds only exist while they are wanted.
let rest = 0;
function apply() {
  if (!ac) return;
  const t = ac.currentTime; clearTimeout(rest);
  master.gain.setTargetAtTime(VOLUME * level("fx"), t, 0.03);      // also cuts an effect that is playing
  for (const k of ["music", "office"]) if (level(k)) out[k].gain.setTargetAtTime(level(k), t, 0.05);   // off: the part fades itself out
  if (ac.state === "running" || !mix.on) { setMusic(ac, out.music, level("music") ? mix.station : null); setAmbience(ac, out.office, !!level("office")); }
  if (!mix.on) rest = setTimeout(() => { if (!mix.on) ac.suspend().catch(() => {}); }, 2500);   // silent: let the audio hardware sleep
}

// The audio graph: effects -> volume -> compressor (as they always were); music and office sounds -> volume ->
// duck; all into one last stage that changes nothing below 0.8 and rounds off what would clip above it.
function chain(A, to) {
  const g = A.createGain(), c = A.createDynamicsCompressor();
  g.gain.value = VOLUME; c.threshold.value = -10; c.knee.value = 8; c.ratio.value = 6; c.attack.value = 0.003; c.release.value = 0.2;
  const trim = A.createGain(); trim.gain.value = 0.85;              // headroom: the compressor adds its own make-up gain
  wire(g, c, trim, to); return g;
}
function graph(A) {
  const half = A.createGain(), shape = A.createWaveShaper(), curve = new Float32Array(2049), o = { last: half };
  for (let i = 0; i < 2049; i++) { const x = (i / 1024 - 1) * 2, a = Math.abs(x); curve[i] = a < 0.8 ? x : Math.sign(x) * (0.8 + 0.19 * Math.tanh((a - 0.8) / 0.19)); }
  half.gain.value = 0.5; shape.curve = curve; wire(half, shape, A.destination); o.fx = chain(A, half);
  for (const k of ["music", "office"]) { o[k] = A.createGain(); o[k + "Duck"] = A.createGain(); wire(o[k], o[k + "Duck"], half); }
  return o;
}
// Music and office sounds step back while somebody burns or speaks: name -> { until, music, office }
const ducks = new Map(); let ducked = { m: 1, o: 1 };
function duck(name, d) { if (d) ducks.set(name, d); else ducks.delete(name); duckTick(); }
function duckTick() {
  if (!ac) return;
  const t = ac.currentTime; let m = 1, o = 1;
  for (const [k, d] of ducks) if (d.until <= t) ducks.delete(k); else { m = Math.min(m, d.music); o = Math.min(o, d.office); }
  if (m === ducked.m && o === ducked.o) return;
  const slow = m < ducked.m ? 0.12 : 0.9; ducked = { m, o };
  out.musicDuck.gain.setTargetAtTime(m, t, slow); out.officeDuck.gain.setTargetAtTime(o, t, slow);
}
onSpeak((on) => duck("voice", on ? { until: Infinity, music: 0.35, office: 0.5 } : null));
let hearing = false;                                               // the microphone is on (command.js): no music, effects or voices in it
addEventListener("office:listening", (e) => { hearing = !!(e.detail && e.detail.on); if (hearing) hush(); duck("mic", hearing ? { until: Infinity, music: 0, office: 0 } : null); });
// ---------- fire ----------
// "Dun, dun, DUNNN": two D minor brass stabs, then a low D diminished chord that swells, sags in pitch and
// fades, over a beating sub drone. 4.2 s.
function sting(A, out, t) {
  const b = bus(A, out, t + 4.3);
  const chord = (at, dur, notes, level, cut, amp, sag) => {
    const lp = filter(A, "lowpass", 300, 1.5), g = env(A, at, amp.map(([s, v]) => [s, v * level]));
    line(lp.frequency, at, cut); wire(lp, g, b);
    for (const f of notes) for (const d of [-9, 8]) {
      const o = osc(A, "sawtooth", f, at, at + dur); o.detune.setValueAtTime(d, at); o.connect(lp);
      if (sag) { o.detune.setValueAtTime(d, at + dur * 0.45); o.detune.linearRampToValueAtTime(d - sag, at + dur); }
    }
  };
  const stab = [[0, 0], [0.02, 1], [0.12, 0.7], [0.24, 0]], blat = [[0, 350], [0.04, 2200], [0.22, 600]];
  chord(t, 0.26, [146.8, 174.6, 220], 0.11, blat, stab);
  chord(t + 0.3, 0.26, [146.8, 174.6, 220], 0.12, blat, stab);
  chord(t + 0.62, 3.6, [73.4, 103.8, 146.8, 174.6], 0.12, [[0, 300], [0.08, 1900], [0.5, 900], [1.2, 1700], [3.5, 250]],
    [[0, 0], [0.04, 1], [0.35, 0.6], [1.2, 0.9], [3.55, 0]], 130);
  const drum = osc(A, "sine", 95, t + 0.62, t + 1.5); drum.frequency.exponentialRampToValueAtTime(42, t + 1);
  wire(drum, env(A, t + 0.62, [[0, 0], [0.01, 0.55], [0.8, 0]]), b);
  const lp = filter(A, "lowpass", 220, 1); wire(lp, env(A, t, [[0, 0], [0.9, 0.16], [2.4, 0.16], [4.2, 0]]), b);
  for (const f of [55, 56.6]) osc(A, "sawtooth", f, t, t + 4.25).connect(lp);
  return t + 4.25;
}

function whoosh(A, out, t) {                                       // ignition: noise through a rising band, over a low "fwoom"
  const end = t + 1.2, b = bus(A, out, end), n = loop(A, "noise", t, end);
  const bp = filter(A, "bandpass", 180, 1.1);
  bp.frequency.setValueAtTime(180, t); bp.frequency.exponentialRampToValueAtTime(2800, t + 0.5); bp.frequency.exponentialRampToValueAtTime(700, end);
  wire(n, bp, env(A, t, [[0, 0], [0.28, 0.95], [0.5, 0.5], [1.15, 0]]), b);
  wire(n, filter(A, "lowpass", 260), env(A, t, [[0, 0], [0.15, 0.9], [1.15, 0]]), b);
  return end;
}

function burn(A, out, t, until = t + 3.5) {                        // flickering roar plus pops, fading over the last 0.9 s
  const end = Math.max(until, t + 1.3), d = end - t, b = bus(A, out, end);
  const shape = (v) => [[0, 0], [0.3, v], [d - 0.9, v * (d > 5 ? 0.45 : 0.85)], [d - 0.02, 0]];
  const flick = A.createGain(), lfo = A.createGain(); flick.gain.value = 1; lfo.gain.value = 1.6;
  wire(loop(A, "noise", t, end), filter(A, "lowpass", 7), lfo, flick.gain);      // slow random flicker
  wire(loop(A, "noise", t, end), filter(A, "bandpass", 420, 0.5), flick, env(A, t, shape(0.34)), b);
  wire(loop(A, "crackle", t, end), filter(A, "highpass", 500), env(A, t, shape(0.8)), b);
  return end;
}

// A voice: two detuned sawtooths with vibrato and random pitch jitter, soft-clipped for throat grit,
// through four parallel vowel formants. Bands are wide because a high scream has few harmonics to catch.
let grit = null;
function voice(A, out, t, o) {
  if (!grit) { grit = new Float32Array(513); for (let i = 0; i < 513; i++) grit[i] = Math.tanh(2.4 * (i / 256 - 1)); }
  const end = t + o.dur, b = bus(A, out, end, o.level), throat = A.createWaveShaper(), sum = A.createGain();
  throat.curve = grit;
  const bright = filter(A, "highshelf", 1600); bright.gain.value = 4; throat.connect(bright);   // a scream is far brighter than speech
  const vib = A.createGain(), jit = A.createGain();
  line(vib.gain, t, [[0, 10], [0.25, o.vib], [o.dur, o.vib * 1.3]]); jit.gain.value = 700;
  osc(A, "sine", o.rate || 7, t, end).connect(vib);
  wire(loop(A, "noise", t, end), filter(A, "lowpass", 28), jit);
  const mix = A.createGain(); mix.gain.value = 0.45; mix.connect(throat);
  for (const d of [-11, 12]) {
    const s = osc(A, "sawtooth", o.pitch[0][1], t, end); line(s.frequency, t, o.pitch); s.detune.value = d;
    vib.connect(s.detune); jit.connect(s.detune); s.connect(mix);
  }
  const breath = A.createGain(); breath.gain.value = 0.16; wire(loop(A, "noise", t, end), filter(A, "highpass", 900), breath);
  for (const [f0, f1, q, g] of o.formants) {
    const bp = filter(A, "bandpass", f0, q), lv = A.createGain(); lv.gain.value = g;
    line(bp.frequency, t, [[0, f0 * 0.75], [0.09, f0], [o.dur * 0.6, f0], [o.dur, f1]]);      // mouth opens, then droops
    bright.connect(bp); breath.connect(bp); wire(bp, lv, sum);
  }
  let tail = wire(sum, env(A, t, o.amp));
  if (o.wobble) {                                                  // bouncing "a-a-a-a" of someone running
    const am = A.createGain(), depth = A.createGain(); am.gain.value = 0.6; depth.gain.value = 0.4;
    wire(osc(A, "sine", o.wobble, t, end), depth, am.gain); tail = wire(tail, am);
  }
  tail.connect(b); return end;
}
// "ah" formants, drooping towards "oh"
const AH = [[1000, 750, 3, 0.75], [1500, 1100, 4, 0.9], [2900, 2600, 4, 1.1], [3900, 3700, 5, 0.7]];

function scream(A, out, t, dur = 1.5) {                            // "AAAAaaAAAH": scoops up, dips, cracks higher, falls off
  const k = dur / 1.5, v = 0.94 + Math.random() * 0.14, p = [[0, 320], [0.12, 580], [0.45, 540], [0.75, 420], [0.98, 490], [1.06, 680], [1.25, 620], [1.5, 280]];
  return voice(A, out, t, {
    dur, level: 0.85, vib: 75, rate: 7.2, formants: AH, pitch: p.map(([s, f]) => [s * k, f * v]),
    amp: [[0, 0], [0.05, 0.9], [0.5 * k, 1], [0.75 * k, 0.8], [1.06 * k, 1], [1.3 * k, 0.7], [dur - 0.01, 0]],
  });
}
function yelp(A, out, t, dur = 1.1, level = 1) {                              // running out: a yip, then a bouncing wail getting further away
  voice(A, out, t, { dur: 0.24, level: 0.8 * level, vib: 20, formants: AH, pitch: [[0, 420], [0.08, 760], [0.24, 480]], amp: [[0, 0], [0.02, 1], [0.14, 0.8], [0.23, 0]] });
  const d = Math.max(0.4, dur - 0.3);
  return voice(A, out, t + 0.3, { dur: d, level: 0.75 * level, vib: 45, wobble: 8, formants: AH, pitch: [[0, 430], [0.1, 540], [d, 400]], amp: [[0, 0], [0.04, 1], [d * 0.5, 0.75], [d - 0.01, 0.0]] });
}

function poof(A, out, t) {                                         // soft puff: noise through a falling lowpass, with a small thud
  const end = t + 0.65, b = bus(A, out, end), lp = filter(A, "lowpass", 3200, 0.5);
  lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(220, t + 0.5);
  wire(loop(A, "noise", t, end), lp, env(A, t, [[0, 0], [0.025, 0.6], [0.14, 0.3], [0.6, 0]]), b);
  const o = osc(A, "sine", 150, t, t + 0.3); o.frequency.exponentialRampToValueAtTime(55, t + 0.2);
  wire(o, env(A, t, [[0, 0], [0.01, 0.4], [0.28, 0]]), b);
  return end;
}

// ---------- hire, reports ----------
function chime(A, out, t) {                                        // two bell notes, C6 then E6, with inharmonic partials
  const b = bus(A, out, t + 1.4, 0.5);
  [[0, 1046.5], [0.17, 1318.5]].forEach(([s, f]) => {
    for (const [m, g, d] of [[1, 0.5, 1.1], [2.76, 0.14, 0.45], [5.4, 0.06, 0.15]]) {
      const a = A.createGain(), at = t + s; a.gain.setValueAtTime(0, at); a.gain.linearRampToValueAtTime(g, at + 0.004); a.gain.exponentialRampToValueAtTime(0.0005, at + d);
      wire(osc(A, "sine", f * m, at, at + d), a, b);
    }
  });
  return t + 1.4;
}
function thump(A, out, t) {                                        // cardboard box: low knock, dull body, a small flap
  const end = t + 0.35, b = bus(A, out, end), n = loop(A, "noise", t, end);
  const o = osc(A, "sine", 130, t, end); o.frequency.exponentialRampToValueAtTime(52, t + 0.14);
  wire(o, env(A, t, [[0, 0], [0.005, 0.8], [0.26, 0]]), b);
  wire(n, filter(A, "lowpass", 600, 1), env(A, t, [[0, 0], [0.004, 0.8], [0.1, 0]]), b);
  wire(n, filter(A, "bandpass", 1700, 2), env(A, t, [[0.07, 0], [0.08, 0.35], [0.15, 0]]), b);
  return end;
}
function swish(A, out, t) {
  const end = t + 0.3, b = bus(A, out, end), bp = filter(A, "bandpass", 900, 0.8);
  bp.frequency.setValueAtTime(900, t); bp.frequency.exponentialRampToValueAtTime(5000, t + 0.25);
  wire(loop(A, "noise", t, end), bp, env(A, t, [[0, 0], [0.09, 0.16], [0.28, 0]]), b); return end;
}

// Whole fire set. o: runAt, doorAt, endAt (context times), music/flames/voice (default true), calm (no run),
// yelps and poof (default true; live play does the poof itself), dry (unpanned output, for the music).
// A run can last over 10 s from a far desk, so the runner wails again every 2.6 s, a little quieter each time.
function fireSet(A, out, t, o = {}) {
  const runAt = Math.max(t + 0.9, o.runAt ?? t + 1.8), doorAt = Math.max(runAt, o.doorAt ?? runAt + 1.3), end = Math.max(doorAt + 1, o.endAt ?? 0);
  if (o.music !== false) sting(A, o.dry || out, t);
  if (o.flames !== false) { whoosh(A, out, t); burn(A, out, t + 0.2, end); }
  if (o.voice !== false) {
    scream(A, out, t + 0.2, Math.min(1.5, runAt - t - 0.25));
  }
  if (o.yelps !== false && !o.calm) for (let at = runAt, v = 1; doorAt - at > 0.5; at += 2.6, v = Math.max(0.35, v * 0.75)) yelp(A, out, at, Math.min(1.6, doorAt - at), v);
  if (o.poof !== false) poof(A, out, doorAt);
  return Math.max(end, t + 4.3);
}
function hireSet(A, out, t) { chime(A, out, t); thump(A, out, t + 0.75); return t + 1.5; }
export const SOUNDS = { fire: fireSet, sting, burn: (A, out, t) => { whoosh(A, out, t); return burn(A, out, t + 0.2, t + 4); }, scream, yelp, poof, hire: hireSet, chime, thump, swish };

// ---------- live playback ----------
// The first click or key press unlocks audio (browser rule); calling it outside a gesture is harmless
export function unlock() {
  try {
    if (!ac) {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
      live.ac = ac = new C(); out = graph(ac); master = out.fx; master.gain.value = VOLUME * level("fx"); buffers(ac);
      ac.addEventListener("statechange", () => { if (ac.state === "running") apply(); changed(); });
    }
    if (mix.on && ac.state !== "running" && ac.state !== "closed") ac.resume().catch(() => {});
  } catch { /* no audio on this device */ }
  return ac;
}
const ready = () => !hearing && level("fx") > 0 && ac && ac.state === "running";
export const isEnabled = () => mix.on && mix.fx.on;
export const setEnabled = (on) => setMix({ on: !!on });
export function setSwish(on) { swishOn = !!on; store.set(SWISH_KEY, swishOn ? "1" : null); }
export function play(name) { if (!ready() || !Object.hasOwn(SOUNDS, name)) return false; count(name); SOUNDS[name](ac, master, ac.currentTime + 0.03); return true; }

let musicAt = -99, yelpEnd = -99, screams = [], burns = [];
function panner(x, end) {
  const p = ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain();
  if (p.pan) p.pan.value = x || 0;
  p.connect(master); after(ac, end, () => p.disconnect()); return p;
}
// Plays the fire set; many at once share one sting, at most 2 screams, one wailing runner and 3 fires.
// Returns { pan, end } or null.
export function playFire(o = {}) {
  if (!ready()) return null;
  const now = ac.currentTime, t = now + 0.03;
  screams = screams.filter((x) => x > now); burns = burns.filter((x) => x > now);
  const music = now - musicAt > 4, voice = screams.length < MAX_SCREAMS, flames = burns.length < MAX_BURNS;
  const yelps = now > yelpEnd;
  if (!music && !voice && !flames) return null;
  const pan = panner(o.pan, Math.max(t + 4.3, (o.doorAt || t + 3.1) + 2, o.endAt || 0));
  const end = fireSet(ac, pan, t, { ...o, music, voice, flames, yelps, dry: master });
  if (yelps && !o.calm) yelpEnd = end;
  if (music) { musicAt = now; count("sting"); }
  if (voice) { screams.push(t + 2); count("scream"); }
  if (flames) { burns.push(end); count("burn"); }
  count("fire"); duck("fire", { until: end, music: 0.1, office: 0.25 });
  return { pan, end };
}
let hireAt = -99;
export function playHire() {
  if (!ready() || ac.currentTime - hireAt < 0.3) return false;
  hireAt = ac.currentTime; count("hire"); hireSet(ac, master, ac.currentTime + 0.03); return true;
}

// ---------- watcher ----------
let Motion = null, seeded = false, timer = 0, lastLink = null;
const seen = new Map(), runners = [], boxes = [];                  // id -> { first, fired, hired }; { id, pan, end }; { id, until }
const panFor = (x) => { const w = cv.clientWidth || innerWidth || 1; return Math.max(-0.8, Math.min(0.8, (x / w * 2 - 1) * 0.8)); };
const fireX = (id) => { try { const w = workers.get(id), p = w && w.fire && !w.fire.calm && Motion && Motion.fireSpot(w, clock()); return p && Number.isFinite(p.x) ? p.x : null; } catch { return null; } };

function fired(id) {
  if (!ready()) return;
  const f = (workers.get(id) || {}).fire, at = ac.currentTime - clock(), o = {}, x = fireX(id);
  if (f && f.calm) Object.assign(o, { calm: true, doorAt: ac.currentTime + 1.9 });
  else if (f && Number.isFinite(f.runT0) && Number.isFinite(f.doorT)) Object.assign(o, { runAt: f.runT0 + at, doorAt: f.doorT + at, endAt: Math.min(f.end + 0.8, f.doorT + 2) + at });
  if (x != null) o.pan = panFor(x);
  const live = o.runAt != null, r = playFire({ ...o, poof: !live });
  if (r && live) runners.push({ id, x: o.pan || 0, ...r });
}
function hired(id) {                                               // chime as they walk in; the box thumps when it lands on the desk
  if (!ready()) return;
  const w = workers.get(id);
  if (!w || !w.box || !Motion) { playHire(); return; }
  if (ac.currentTime - hireAt > 0.3) { hireAt = ac.currentTime; count("hire"); play("chime"); }
  boxes.push({ id, until: clock() + 25 });
}
function tick() {
  duckTick(); voiceTick(speech() && !hearing, mix.voices.v / 100);
  if (st.first) return;                                            // no server data yet
  const now = Date.now(), server = now - (st.offset || 0), list = st.data.agents || [], ids = new Set();
  for (const a of list) {
    ids.add(a.id); let s = seen.get(a.id);
    if (!s) seen.set(a.id, s = { first: now, fired: !seeded && !!a.fired, hired: !seeded });   // there on page load: silent
    if (a.fired && !s.fired) { s.fired = true; if (server - (+a.firedAt || server) < 5000) fired(a.id); }
    if (a.hired && !s.hired) { s.hired = true; if (!a.fired && now - s.first < 10000) hired(a.id); }
  }
  seeded = true;
  // forget agents long gone, but not at once: one that drops out of a message and returns must stay silent
  if (seen.size > 500) for (const [id, s] of seen) if (!ids.has(id) && now - s.first > 3600e3) seen.delete(id);
  for (let i = runners.length; i--;) {
    const r = runners[i], x = fireX(r.id), f = (workers.get(r.id) || {}).fire, left = f ? f.doorT - clock() : -1;   // read live: a new layout re-plans the run
    if (x != null) { r.x = panFor(x); if (r.pan.pan) r.pan.pan.setTargetAtTime(r.x, ac.currentTime, 0.08); }
    if (left > 0.1) continue;
    if (ready()) { const t = ac.currentTime + Math.max(0.02, left); poof(ac, panner(r.x, t + 1), t); count("poof"); }
    runners.splice(i, 1);
  }
  for (let i = boxes.length; i--;) {
    const b = boxes[i], w = workers.get(b.id); let p = null;
    try { p = w && Motion.spot(b.id, w, clock()); } catch { /* layout changing */ }
    const landed = p && (p.unpack != null || p.unpacked);
    if (landed) play("thump");
    if (landed || !w || w.fired || clock() > b.until) boxes.splice(i, 1);
  }
  const L = linkLog[linkLog.length - 1];
  if (L !== lastLink) { if (swishOn && lastLink && L && L.link && L.link.kind === "report") play("swish"); lastLink = L; }
}
export function startWatcher() {
  if (timer) return;
  for (const e of ["pointerdown", "keydown"]) addEventListener(e, unlock, { capture: true });
  import("./motion.js").then((m) => { Motion = m; }).catch(() => { /* default timing, no panning */ });
  timer = setInterval(() => { try { tick(); } catch (e) { stats.error = String(e); } }, 100);
  window.officeSound = { stats, context: () => ac, play, playFire, playHire, renderOffline };
}

// ---------- checks ----------
// Renders without playing, through the real volumes and last stage -> { seconds, peak, rms, buffer, ms }.
// name: one of SOUNDS, "music:<station>", or "office:<scene>" (empty, busy, lounge). o: solo (one instrument), random
const rig = (n) => Array.from({ length: n }, (_, i) => ({ id: "t" + i, rate: 0.9, pan: (i % 5) * 0.3 - 0.6, level: 1 }));
const SCENES = {
  empty: {}, one: { typists: rig(1) }, busy: { typists: rig(7) }, cat: { acts: { purr: [0] } }, nap: { acts: { nap: [0] } }, game: { acts: { game: [0] } }, paint: { acts: { paint: [0] } },
  lounge: { typists: rig(3), acts: { coffee: [-0.4], arcade: [0.5], nap: [0.3], paint: [0.6], game: [0.7], purr: [0] }, pong: { pan: 0.2, phase: 0.4 } },
};
export async function renderOffline(name, seconds = 6, o = {}) {
  const C = window.OfflineAudioContext || window.webkitOfflineAudioContext, A = new C(2, 44100 * seconds, 44100), to = graph(A), [what, which] = name.split(":");
  let end = seconds;
  const feed = (part) => { for (let t = 0.5; t < seconds; t += 0.5) A.suspend(t).then(() => { part.pump(t + 3); A.resume(); }); part.pump(3); };   // a few seconds ahead, as in the page
  if (what === "music") { const p = player(A, to.music, which, o); await p.ready; feed(p); }
  else if (what === "office") { const a = ambience(A, to.office); a.set({ typists: [], pong: null, acts: {}, ...SCENES[which] }); if (SCENES[which]) feed(a); else a.play(which, 0.5, 0); }
  else end = SOUNDS[name](A, to.fx, 0.02);
  const t0 = performance.now(), buffer = await A.startRendering(), ms = Math.round(performance.now() - t0), n = Math.min(buffer.length, Math.ceil(end * 44100));
  let peak = 0, sq = 0;
  for (let c = 0; c < 2; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) { const v = Math.abs(d[i]); if (!(v <= peak)) peak = v; sq += v * v; } }
  return { seconds: +end.toFixed(2), peak: +peak.toFixed(3), rms: +Math.sqrt(sq / n / 2).toFixed(4), ms, buffer };
}
