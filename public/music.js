// Office music, composed as it plays. Nothing is recorded and nothing loops: each station keeps writing
// short pieces (a key, two chord progressions, a small tune that comes back with changes, parts that come and
// go) and schedules them a few seconds ahead on the audio clock. The instruments are in instruments.js.
//   setMusic(A, out, station | null)    start, change or fade out; costs nothing once it is off
//   player(A, out, station, o)          the composer itself, also used by the offline check
import { build, sample, hz, crackle, room } from "./instruments.js";

// Chords are "<semitones above the key><kind>"; a bar holds one, or two as "a/b".
// kind -> [notes of the chord, notes a tune may rest on]
const KINDS = {
  M9: [[0, 4, 7, 11, 14], [0, 2, 4, 7, 9]], M6: [[0, 4, 7, 9, 14], [0, 2, 4, 7, 9]], add: [[0, 4, 7, 14], [0, 2, 4, 7, 9]],
  m9: [[0, 3, 7, 10, 14], [0, 3, 5, 7, 10]], m7: [[0, 3, 7, 10], [0, 3, 5, 7, 10]], m11: [[0, 3, 7, 10, 17], [0, 3, 5, 7, 10]], m6: [[0, 3, 7, 9, 14], [0, 2, 3, 7, 9]],
  d13: [[0, 4, 10, 14, 21], [0, 2, 4, 7, 10]], b9: [[0, 4, 7, 10, 13], [0, 4, 7, 10]], sus: [[0, 5, 10, 14], [0, 2, 5, 7, 10]], h7: [[0, 3, 6, 10], [0, 3, 6, 10]],
};
const chord = (s, key) => { const [, n, k] = /^(\d+)(.+)$/.exec(s), [notes, scale] = KINDS[k]; return { root: (key + +n) % 12, notes, scale }; };

// parts: c chords, b bass, d drums, h hats only, m tune, p pad, a arpeggio. form: [progression, parts] per pass.
// mix: instrument -> [level, pan, reverb, echo]
export const STATIONS = {
  lofi: {
    label: "Lo-fi", bpm: [72, 80], beat: 0.5, swing: 0.58, tone: 4800, wow: true, level: 0.98, dust: 0.5, mid: 73, gaps: [0.5, 0.5, 0.75, 1, 1.5, 2], leads: ["vibes", "string", "keys"], draw: lofi,
    mix: { keys: [0.5, -0.1, 0.22, 0], vibes: [0.4, 0.28, 0.4, 0.3], string: [0.7, 0.25, 0.35, 0.25], bass: [0.62, 0, 0.03, 0], kick: [0.45, 0, 0.02, 0], snare: [0.42, 0.05, 0.2, 0], rim: [0.3, -0.15, 0.25, 0], hat: [0.32, 0.2, 0.05, 0], open: [0.14, 0.2, 0.1, 0] },
    progs: [["5M9 4m7 2m9 0M9", "2m9 4m7 5M9 7sus"], ["2m9 7d13 0M9 9m9", "5M9 4m7 9m9 9m9"], ["5M9 7d13 4m7 9m9", "2m9 2m9 5M9 5m6"], ["0M9 9m9 5M9 7sus", "5M9 5m6 4m7 9b9"], ["9m9 2m9 5M9 4m7", "2m9 7sus 0M9 0M6"], ["0M9 4m7 5M9 5m6", "9m9 4m7 2m9 7d13"]],
    forms: [["Ac", "Ach", "Acbd", "Acbdm", "Bcbd", "Bcbdm", "Acb", "Acbdm", "Bcbdm", "Acbd", "Ach"], ["Ach", "Acbd", "Bcbdm", "Acbdm", "Bcm", "Acbd", "Acbdm", "Bcbd", "Acbdm", "Ac"]],
  },
  jazz: {
    label: "Jazz cafe", bpm: [104, 122], beat: 1, swing: 0.64, tone: 7500, level: 0.78, mid: 74, gaps: [0.5, 0.5, 0.5, 1, 1, 1.5, 2.5], leads: ["felt", "string", "vibes"], draw: jazz,
    mix: { felt: [0.6, -0.15, 0.2, 0], string: [0.75, 0.25, 0.25, 0], vibes: [0.4, 0.25, 0.3, 0], bass: [0.75, 0.05, 0.08, 0], ride: [0.26, 0.3, 0.12, 0], brush: [0.4, -0.1, 0.15, 0], hat: [0.3, -0.25, 0.08, 0], kick: [0.2, 0, 0.05, 0], rim: [0.12, -0.15, 0.25, 0] },
    progs: [["2m9 7d13 0M9 9b9 2m9 7d13 0M6 0M6", "5M9 5m6 4m7 9b9 2m9 7d13 0M9 7sus"], ["0M9 9b9 2m9 7d13 4m7 9b9 2m9 7d13", "5M9 5M9 4m7 9b9 2m9 2m9 7sus 7d13"], ["9m9 2m9 7d13 0M9 5M9 11h7 4b9 9m9", "2m9 7d13 0M9 0M6 11h7 4b9 9m9 9m9"], ["0M9 0M6 2d13 2d13 2m9 7d13 0M9 7sus", "5M9 5m6 0M9 9m9 2d13 2d13 2m9 7d13"]],
    forms: [["Acb", "Acbdm", "Bcbdm", "Acbd", "Acbdm", "Bcbd", "Acbdm", "Acb"], ["Acbh", "Acbdm", "Acbdm", "Bcbd", "Bcbdm", "Acbdm", "Acb"]],
  },
  night: {
    label: "Night shift", bpm: [80, 88], beat: 0.5, swing: 0.5, tone: 5600, level: 1.05, mid: 74, gaps: [1, 1, 1.5, 2, 3], leads: ["vibes", "keys", "pluck"], draw: night,
    mix: { pad: [0.3, 0, 0.35, 0], pluck: [0.42, 0.2, 0.3, 0.35], vibes: [0.34, -0.25, 0.5, 0.4], keys: [0.5, -0.25, 0.45, 0.4], bass: [0.6, 0, 0.02, 0], kick: [0.44, 0, 0.04, 0], snare: [0.3, 0, 0.5, 0], hat: [0.26, 0.25, 0.1, 0.1] },
    progs: [["0m9 8M9 3M9 10add", "5m9 0m7 8M9 10sus"], ["8M9 10add 0m9 0m7", "5m9 7m7 8M9 8M9"], ["0m9 5m9 8M9 7sus", "3M9 10add 5m9 5m9"], ["0m9 3M9 5m9 8M9", "8M9 3M9 10add 10sus"]],
    forms: [["Ap", "Apa", "Apab", "Apabd", "Apabdm", "Bpbd", "Bpabdm", "Apa", "Apabdm", "Bpabdm", "Apab", "Apa"], ["Apa", "Bpa", "Apabh", "Apabdm", "Bpabd", "Bpam", "Apabdm", "Apbdm", "Bpab", "Ap"]],
  },
  focus: {
    label: "Focus", bpm: [56, 62], beat: 1, swing: 0.5, tone: 5200, level: 1.15, mid: 71, gaps: [1, 1.5, 2, 3], leads: ["felt"], draw: focus, seamless: true,
    mix: { pad: [0.36, 0, 0.4, 0], felt: [0.62, -0.1, 0.5, 0.25], vibes: [0.2, 0.3, 0.7, 0.4] },
    progs: [["0M9 0add 5M9 5M6", "9m9 9m7 5M9 7sus"], ["5M9 5M9 0M9 0add", "2m11 2m9 0M9 0M6"], ["0add 4m7 5M9 5M6", "9m11 9m7 2m9 7sus"], ["0M9 2m11 0M9 5M6", "5M9 4m7 2m9 0add"]],
    forms: [["Ap", "Apc", "Bpc", "Apcm", "Bp", "Apc", "Bpcm", "Apm"], ["Apc", "Bpcm", "Ap", "Bpc", "Apcm", "Bpm"]],
  },
};

// ---------- composing ----------
// The notes of a chord as close as possible to the ones held before, so the hands hardly move
function voicing(c, prev, lo, hi) {
  const pcs = [...new Set((c.notes.length > 4 ? c.notes.slice(1) : c.notes).map((n) => (c.root + n) % 12))].sort((a, b) => a - b), mid = (lo + hi) / 2;
  let best = null, cost = 1e9;
  for (let first = lo; first < lo + 12; first++) {
    const i = pcs.indexOf(first % 12); if (i < 0) continue;
    const v = [first]; for (let k = 1; k < pcs.length; k++) v.push(v[k - 1] + ((pcs[(i + k) % pcs.length] - v[k - 1]) % 12 + 12) % 12);
    if (v[v.length - 1] > hi) continue;
    const top = v[v.length - 1] - v[v.length - 2] < 2 ? 5 : 0;        // no half step on top, it bites
    const move = prev ? v.reduce((s, n) => s + Math.min(...prev.map((p) => Math.abs(p - n))), 0) : 0, q = move + top + 0.6 * Math.abs(v.reduce((s, n) => s + n, 0) / v.length - mid);
    if (q < cost) { cost = q; best = v; }
  }
  return best || pcs.map((p) => lo + ((p - lo) % 12 + 12) % 12).sort((a, b) => a - b);
}
const low = (pc, from) => from + ((pc - from) % 12 + 12) % 12;        // the first such note from `from` up
const pool = (c, lo, hi) => { const o = []; for (let m = lo; m <= hi; m++) if (c.scale.includes(((m - c.root) % 12 + 12) % 12)) o.push(m); return o; };

// A tune is two bars of steps up and down, played over whatever chord comes: so it comes back, but never the same
function motif(S, r) {
  const out = []; let at = r.pick([0, 0.5, 1, 1.5]), deg = r.pick([-1, 0, 1, 2]);
  const want = 4 + Math.floor(r() * 4);
  while (out.length < want && at < 6.5) { const d = r.pick(S.gaps); out.push({ at, d, deg }); at += d; deg += r.pick([-2, -1, -1, 1, 1, 2]) - (Math.abs(deg) > 2 ? Math.sign(deg) * 2 : 0); }
  return out;
}

export function player(A, out, name, o = {}) {
  const S = STATIONS[name], r = o.random || (() => Math.random());
  r.pick = (l) => l[Math.floor(r() * l.length)];
  const bpm = S.bpm[0] + r() * (S.bpm[1] - S.bpm[0]), spb = 60 / bpm, playing = new Set(), nodes = [];
  const node = (n, set = {}) => { for (const k in set) n[k].value = set[k]; nodes.push(n); return n; };
  // channels -> sum -> (tape wobble) -> tone -> fade -> out, with one reverb and one echo to share
  const fade = node(A.createGain(), { gain: 0 }), tone = node(A.createBiquadFilter(), { frequency: S.tone, Q: 0.5 }), hp = node(A.createBiquadFilter(), { frequency: 42 }), mud = node(A.createBiquadFilter(), { frequency: 300, Q: 0.6, gain: -4 }), sum = node(A.createGain(), { gain: S.level });
  hp.type = "highpass"; mud.type = "peaking"; tone.connect(mud); mud.connect(hp); hp.connect(fade); fade.connect(out);
  if (S.wow) {
    const d = node(A.createDelay(0.05), { delayTime: 0.012 }); sum.connect(d); d.connect(tone);
    for (const [f, depth] of [[0.43, 0.0011], [0.17, 0.002]]) { const l = node(A.createOscillator(), { frequency: f }), g = node(A.createGain(), { gain: depth }); l.connect(g); g.connect(d.delayTime); l.start(); playing.add(l); }
  } else sum.connect(tone);
  const rev = node(A.createConvolver()), echo = node(A.createDelay(2), { delayTime: spb * 0.75 }), back = node(A.createGain(), { gain: 0.36 }), dark = node(A.createBiquadFilter(), { frequency: 2400 });
  rev.normalize = true; rev.buffer = room(A); rev.connect(sum);
  echo.connect(dark); dark.connect(back); back.connect(echo); dark.connect(sum); dark.connect(rev);
  const ch = {};
  for (const [k, [level, pan, wet, rep]] of Object.entries(S.mix)) {
    const g = ch[k] = node(A.createGain(), { gain: o.solo && o.solo !== k ? 0 : level }), p = node(A.createStereoPanner(), { pan });
    g.connect(p); p.connect(sum); for (const [v, to] of [[wet, rev], [rep, echo]]) if (v) { const s = node(A.createGain(), { gain: v }); p.connect(s); s.connect(to); }
  }

  const P = { A, S, r, spb, t: 0, bar: 0, bars: 0, hand: null, key: Math.floor(r() * 12), lead: null, ch };
  const swing = (b) => { const u = b / S.beat, i = Math.floor(u + 1e-6), f = u - i; return S.beat * (i + (f < 0.5 ? f * 2 * S.swing : S.swing + (f - 0.5) * 2 * (1 - S.swing))); };
  // One note: beat within the bar, length in beats, loudness; loose is how far it may stray from the beat in seconds
  P.note = (inst, m, beat, len, vel, { rel = 0.12, att = 0, loose = 0.007, late = 0 } = {}) => {
    const s = sample(inst, m), t = Math.max(P.t, P.t + swing(beat) * spb + late + (r() - 0.5) * 2 * loose), end = t + Math.max(len * spb, att), g = A.createGain(), src = A.createBufferSource();
    const off = s.loop ? r() * 4 : 0, stop = len ? end + rel * 8 : t + s.buf.duration;
    src.buffer = s.buf; src.loop = !!s.loop; if (m != null) src.playbackRate.value = hz(m) / s.f;
    if (att) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + att); } else g.gain.setValueAtTime(vel, t);
    if (len) g.gain.setTargetAtTime(0, end, rel);
    src.connect(g); g.connect(ch[inst]); src.start(t, off); src.stop(stop); playing.add(src);
    src.onended = () => { playing.delete(src); src.disconnect(); g.disconnect(); };
  };
  P.hit = (d, beat, vel, late) => P.note(d, null, beat, 0, vel, { loose: 0.004, late });
  P.hold = (c, lo = 53, hi = 73) => (P.hand = voicing(c, P.hand, lo, hi));
  P.tune = (lead, bar, vel) => {                                    // bars in pairs: the tune, then an answer, an echo or a rest
    const pair = bar >> 1, plan = P.plan[pair % P.plan.length]; if (!plan) return;
    for (const n of plan.notes) {
      const b = n.at - (bar % 2) * 4; if (b < 0 || b >= 4) continue;
      const c = P.at(b), list = pool(c, S.mid - 10, S.mid + 12), home = list.reduce((a, x, i) => (Math.abs(x - S.mid) < Math.abs(list[a] - S.mid) ? i : a), 0);
      const i = Math.max(0, Math.min(list.length - 1, home + n.deg + plan.shift));
      P.note(lead, list[i], b, n.d * 0.95, vel * (b % 1 ? 0.75 : 1) * (0.85 + r() * 0.3), { rel: 0.25, loose: 0.012 });
    }
  };
  function piece() {
    P.progs = r.pick(S.progs.filter((p) => p !== P.progs));
    P.key = (P.key + r.pick([5, 7, 2, 10, 3, 9])) % 12; P.form = r.pick(S.forms); P.lead = o.lead || r.pick(S.leads); P.style = r(); P.hand = null;
    const m1 = motif(S, r), m2 = motif(S, r), tail = (m) => [...m.slice(0, -2), ...m.slice(-2).map((n) => ({ ...n, deg: n.deg + r.pick([-2, -1, 1]) }))];
    P.plan = [{ notes: m1, shift: 0 }, { notes: tail(m1), shift: 0 }, { notes: m1, shift: r.pick([-1, 1]) }, r() < 0.4 ? null : { notes: m2, shift: 0 }, { notes: m2, shift: 1 }, { notes: tail(m2), shift: 0 }, r() < 0.5 ? null : { notes: m1, shift: 0 }];
    P.bar = 0; P.unit = P.progs[0].split(" ").length; P.bars = P.form.length * P.unit;
  }
  function nextBar() {
    if (P.bar >= P.bars) piece();
    const pass = P.form[Math.floor(P.bar / P.unit)], i = P.bar % P.unit, prog = P.progs["AB".indexOf(pass[0])].split(" ");
    const bars = (s) => s.split("/").map((c) => chord(c, P.key)), now = bars(prog[i]);
    const follow = P.form[Math.floor((P.bar + 1) / P.unit)] || pass;
    P.has = (x) => pass.includes(x, 1); P.at = (b) => now[Math.min(now.length - 1, Math.floor(b / 4 * now.length))]; P.chords = now;
    P.next = bars(i + 1 < P.unit ? prog[i + 1] : P.progs["AB".indexOf(follow[0])].split(" ")[0])[0];
    P.i = i; P.last = P.bar === P.bars - 1; P.fill = i === P.unit - 1;
    S.draw(P); P.t += 4 * spb; P.bar++;
    if (P.bar >= P.bars && !S.seamless) {                           // a last long chord, then a short breath before the next piece
      const home = chord(name === "night" ? "0m9" : "0M9", P.key), hand = P.hold(home);
      hand.forEach((m, k) => P.note(S.mix.pad ? "pad" : S.mix.keys ? "keys" : "felt", m, k * 0.12, 3.5, 0.4, S.mix.pad ? { att: 0.6, rel: 0.7 } : { rel: 0.5 }));
      if (S.mix.bass) P.note("bass", low(home.root, 31), 0, 3.5, 0.5, { rel: 0.4 });
      P.t += 5 * spb;
    }
  }
  const need = [...new Set([...Object.keys(S.mix), ...S.leads])];
  const self = {
    name, nodes, playing, ready: build(need).then(() => {
      if (self.stopped) return; P.t = A.currentTime + 0.15;
      if (S.dust) { const s = node(A.createBufferSource()), g = node(A.createGain(), { gain: S.dust }); s.buffer = crackle(11); s.loop = true; s.connect(g); g.connect(tone); s.start(); playing.add(s); }
      fade.gain.setValueAtTime(0, A.currentTime); fade.gain.linearRampToValueAtTime(1, A.currentTime + 2.5); self.on = true;
    }),
    pump(until) { if (!self.on || self.stopped) return; if (P.t < A.currentTime) P.t = A.currentTime + 0.1; while (P.t < until) nextBar(); },
    stop(sec = 1.6) {
      self.stopped = true; const t = A.currentTime; fade.gain.cancelScheduledValues(t); fade.gain.setTargetAtTime(0, t, sec / 5);
      setTimeout(() => { for (const s of playing) { s.onended = null; try { s.stop(); } catch { /* not started */ } s.disconnect(); } playing.clear(); for (const n of nodes) n.disconnect(); }, sec * 1000 + 200);
    },
  };
  return self;
}

// ---------- the four bands: each draws one bar ----------
function lofi(P) {
  const { r, note, hit, S } = P;
  if (P.has("c")) {
    const hand = P.hold(P.chords[0]), push = P.style < 0.5 ? [0, 2.5] : [0, 1.75];
    hand.forEach((m, k) => note("keys", m, 0, push[1], 0.42 + r() * 0.08, { late: k * 0.014, rel: 0.2 }));        // gently rolled
    if (r() < 0.75) hand.forEach((m, k) => k && note("keys", m, push[1], 4 - push[1] - 0.2, 0.27 + r() * 0.07, { late: k * 0.008, rel: 0.2 }));
  }
  if (P.has("b")) {
    const a = low(P.chords[0].root, 31); note("bass", a, 0, 1.6, 0.62);
    if (r() < 0.7) note("bass", a, 2.5, 0.8, 0.45); else note("bass", a + 7 > 46 ? a - 5 : a + 7, 2.5, 0.9, 0.45);
    if (r() < 0.45) note("bass", low(P.next.root, 31) + r.pick([-2, -1, 2]), 3.5, 0.45, 0.4);
  }
  if (P.has("d") || P.has("h")) {
    for (let b = 0; b < 4; b += 0.5) if (r() < 0.93) hit("hat", b, (b % 1 ? 0.75 : 0.45) * (0.8 + r() * 0.4));
    if (r() < 0.3) hit("hat", r.pick([1.75, 2.25, 3.75]), 0.3);
  }
  if (P.has("d")) {
    for (const b of P.style < 0.4 ? [0, 2.5] : P.style < 0.75 ? [0, 1.75, 2.5] : [0, 0.75, 2.5]) if (!b || r() < 0.88) hit("kick", b, b ? 0.6 : 0.85);
    for (const b of [1, 3]) { hit("snare", b, 0.7 + r() * 0.15, 0.012); if (P.style > 0.5) hit("rim", b, 0.4, 0.004); }
    if (P.fill) { hit("open", 3.5, 0.6); if (r() < 0.6) { hit("snare", 3.75, 0.22); hit("snare", 2.75, 0.18); } }
  }
  if (P.has("m")) P.tune(P.lead, P.i, P.lead === "keys" ? 0.42 : 0.6);
}
function jazz(P) {
  const { r, note, hit } = P, root = low(P.chords[0].root, 31);
  if (P.has("c")) {
    const soft = P.has("m") ? 0.26 : 0.36, hits = r.pick([[0, 1.5], [1.5], [0, 2.5], [0.5, 2], [1.5, 3.5], [0]]);
    for (const b of hits) { const hand = P.hold(b > 3 ? P.next : P.chords[0], 52, 71), len = r.pick([0.4, 0.8, 1.6]); hand.forEach((m, k) => note("felt", m, b, len, soft + r() * 0.07, { late: k * 0.005, rel: 0.14 })); }
  }
  if (P.has("b")) {                                                 // walking: root, two steps through the chord, then lean into the next root
    const goal = low(P.next.root, 31), step = goal > root ? 1 : -1, way = [root, root + r.pick(P.chords[0].notes.slice(1, 3)), root + P.chords[0].notes[2] - (r() < 0.5 && root > 36 ? 12 : 0), goal + r.pick([-1, 1, 2, -2 * step])];
    if (way[2] === way[1]) way[2] = root + 12 > 48 ? root : root + 12;
    way.forEach((m, b) => note("bass", Math.max(28, Math.min(50, m)), b, 0.92, b ? 0.5 : 0.6, { rel: 0.07, loose: 0.006 }));
    if (r() < 0.15) note("bass", way[2], 2.5, 0.3, 0.3);
  }
  if (P.has("d") || P.has("h")) for (const b of [1, 3]) hit("hat", b, 0.6);
  if (P.has("d")) {
    for (const b of [0, 1, 1.5, 2, 3, 3.5]) if (b % 1 === 0 || r() < 0.8) hit("ride", b, (b % 2 === 1 ? 0.75 : b % 1 ? 0.4 : 0.55) * (0.85 + r() * 0.3));
    for (const b of [1, 3]) hit("brush", b, 0.5 + r() * 0.2);
    if (r() < 0.3) hit("brush", r.pick([0.5, 2.5]), 0.25);
    if (r() < 0.2) hit("rim", r.pick([1.5, 2.5, 3.5]), 0.5);
    hit("kick", 0, 0.5); if (P.fill) for (const b of [2.5, 3, 3.5]) hit("brush", b, 0.35 + b * 0.08);
  }
  if (P.has("m")) P.tune(P.lead, P.i, P.lead === "felt" ? 0.55 : 0.7);
}
function night(P) {
  const { r, note, hit } = P, c = P.chords[0], hand = P.hold(c, 52, 72);
  if (P.has("p")) hand.forEach((m) => note("pad", m, 0, 3.6, 0.42, { att: 0.5, rel: 0.5, loose: 0 }));
  if (P.has("a")) {                                                 // sixteenths up and down the chord, with holes, breathing over eight bars
    const notes = [...hand, hand[0] + 12, hand[1] + 12], up = P.style < 0.5, swell = 0.36 + 0.14 * Math.sin(P.bar * Math.PI / 4);
    for (let k = 0; k < 16; k++) { if ((k * 5 + Math.floor(P.style * 8)) % 8 > 5 || r() < 0.06) continue; const n = notes.length * 2 - 2, j = k % n; note("pluck", notes[up ? (j < notes.length ? j : n - j) : (k * 2 + (k >> 2)) % notes.length], k / 4, 0.3, swell * (k % 4 ? 0.75 : 1), { loose: 0.002, rel: 0.1 }); }
  }
  if (P.has("b")) { const a = low(c.root, 29); for (const b of P.style < 0.5 ? [0, 1.5, 2.5] : [0, 2.5]) note("bass", a, b, 1.1, b ? 0.42 : 0.6, { rel: 0.15 }); }
  if (P.has("d")) { hit("kick", 0, 0.8); hit("kick", 2.5, 0.55); if (r() < 0.3) hit("kick", 1.75, 0.35); hit("snare", 2, 0.8); }
  if (P.has("d") || P.has("h")) for (let b = 0.5; b < 4; b += 1) { hit("hat", b, 0.65); if (r() < 0.5) hit("hat", b + 0.25, 0.3); }
  if (P.has("m")) P.tune(P.lead, P.i, 0.6);
}
function focus(P) {
  const { r, note } = P, c = P.chords[0], hand = P.hold(c, 52, 71);
  if (P.has("p")) { for (const m of [low(c.root, 41), ...hand]) note("pad", m, 0, 3.9, m < 53 ? 0.4 : 0.34, { att: 1.6, rel: 1.1, loose: 0 }); }
  if (P.has("c")) { const order = P.style < 0.5 ? [0, 2, 1, 3] : [0, 1, 2, 3], at = r.pick([[0, 1, 2, 3], [0, 1.5, 3], [0, 0.5, 1, 2.5], [0, 2]]); at.forEach((b, k) => note("felt", hand[order[k] % hand.length], b, 4, 0.3 + r() * 0.1, { rel: 0.5, loose: 0.03 })); }
  if (P.has("m")) P.tune("felt", P.i, 0.4);
  if (r() < 0.22) note("vibes", r.pick(pool(c, 76, 86)), r.pick([1, 2.5, 3]), 4, 0.6, { rel: 0.6 });
}

// ---------- live ----------
const AHEAD = 3.5;                                                  // seconds scheduled ahead: a hidden tab's timers only run once a second
let on = null, timer = 0;
export const playingNow = () => (on ? on.name : null);
export function setMusic(A, out, name) {
  if ((on && on.name) === name || (!on && !name)) return;
  if (on) on.stop(); on = null; clearInterval(timer);
  if (!name || !STATIONS[name]) return;
  const p = on = player(A, out, name), pump = () => p.pump(A.currentTime + AHEAD);
  p.ready.then(() => { if (on !== p) return; pump(); timer = setInterval(pump, 400); });
}
export { setAmbience } from "./ambience.js";
