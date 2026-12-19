// Office sounds that follow what is really on screen: typing from the desks that work, a room hum, the
// printer when somebody finishes, a distant phone when a message goes out, and in the lounge and playground
// coffee, table tennis, games, painting and naps only while people do that, plus a purr while the cat sleeps.
//   setAmbience(A, out, on)     live, reading the office a few times a second
//   ambience(A, out)            the same without the page: .set(scene), .pump(until), .stop(); used by the offline check
// scene = { typists: [{ id, rate 0..1, pan, level }], pong: { pan, phase } | null, acts: { coffee: [pan], arcade, game, nap, paint, purr } }
import { st, workers, linkLog, clock, cv } from "./state.js";
import { run, osc, filter, env, wire, bus, loop, after, count } from "./audio.js";

const MAX_TYPISTS = 7, PONG_T = 8 / 6, PONG_HIT = 2.4 / 6, BOUNCE = 0.64;   // the rally as workers.js draws it
const TYPING = { edit: 1, run: 0.6, git: 0.6, report: 0.8, test: 0.4, web: 0.45, read: 0.15, think: 0.12 };
const rnd = (a, b) => a + Math.random() * (b - a), pick = (l) => l[Math.floor(Math.random() * l.length)];

// ---------- one-off sounds ----------
let keys = null;
function keyBuffers() {                                             // a dozen soft key presses: a tick, a hollow knock, the key coming back up
  if (keys) return keys;
  const sr = 32000; keys = [];
  for (let k = 0; k < 12; k++) {
    const b = new AudioBuffer({ length: sr * 0.13, sampleRate: sr }), d = b.getChannelData(0), up = rnd(0.055, 0.085);
    const modes = [[rnd(1500, 2300), 0.2, 0.0035], [rnd(620, 900), 0.4, 0.007], [rnd(210, 300), 0.5, 0.011]]; let l = 0;
    for (const [t0, v] of [[0, 1], [up, 0.3]]) for (let i = Math.floor(t0 * sr), n = i; i < d.length; i++) {
      const t = (i - n) / sr, on = Math.min(1, t / 0.0008); l += 0.5 * (Math.random() * 2 - 1 - l);
      d[i] += v * on * (l * 0.5 * Math.exp(-t / 0.0025) + modes.reduce((s, [f, a, tau]) => s + a * Math.sin(6.283 * f * t) * Math.exp(-t / tau), 0));
    }
    for (let i = 0; i < 300; i++) d[d.length - 1 - i] *= i / 300;
    keys.push(b);
  }
  return keys;
}
function key(A, out, t, vel, rate = 1) {
  const s = A.createBufferSource(), g = A.createGain(); s.buffer = pick(keyBuffers()); s.playbackRate.value = rate * rnd(0.94, 1.06); g.gain.value = vel;
  wire(s, g, out); run(A, s, t, t + 0.16);
}
function at(A, out, pan, end, level = 1) {                          // a place in the room
  const b = bus(A, out, end, level), p = A.createStereoPanner(); p.pan.value = pan || 0; p.connect(b); return p;
}
function ping(A, out, t, f, level, tau, type = "sine") {
  const g = A.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + 0.002); g.gain.setTargetAtTime(0, t + 0.002, tau);
  wire(osc(A, type, f, t, t + tau * 8 + 0.01), g, out);
}
const PAUSE = { coffee: [25, 55], arcade: [1.5, 6], game: [3, 9], nap: [0.2, 0.5], paint: [0.8, 3.5], purr: [0, 0] };   // seconds between two of them
const BITS = {
  printer(A, out, t, pan) {                                         // three passes of the head, the paper feed, the sheet drops
    const end = t + 3.4, p = at(A, out, pan, end, 0.65), lp = filter(A, "lowpass", 2600); lp.connect(p);
    wire(osc(A, "triangle", 118, t, end), env(A, t, [[0, 0], [0.3, 0.05], [2.9, 0.05], [3.3, 0]]), lp);
    for (let k = 0; k < 3; k++) {
      const s = t + 0.3 + k * 0.82, g = env(A, s, [[0, 0], [0.06, 0.24], [0.5, 0.2], [0.58, 0]]), am = A.createGain(), d = A.createGain(); am.gain.value = 0.6; d.gain.value = 0.4;
      wire(osc(A, "square", 31 + k, s, s + 0.6), filter(A, "lowpass", 160), d, am.gain); wire(loop(A, "noise", s, s + 0.6), filter(A, "bandpass", 1250, 1.2), am, g, lp);
      wire(osc(A, "triangle", k % 2 ? 320 : 290, s + 0.6, s + 0.76), env(A, s + 0.6, [[0, 0], [0.02, 0.06], [0.13, 0.05], [0.15, 0]]), lp);
    }
    wire(loop(A, "noise", t + 2.75, end), filter(A, "bandpass", 900, 0.8), env(A, t + 2.75, [[0, 0], [0.05, 0.14], [0.25, 0.06], [0.5, 0]]), lp); return end;
  },
  phone(A, out, t, pan) {                                           // two rings from another room
    const end = t + 4.2, p = at(A, out, pan, end, 0.24), lp = filter(A, "lowpass", 1150, 0.5); lp.connect(p);
    for (const s of [t, t + 2]) for (const [d, len] of [[0, 0.42], [0.62, 0.42]]) {
      const a = s + d, g = env(A, a, [[0, 0], [0.02, 0.22], [len - 0.05, 0.2], [len + 0.25, 0]]), am = A.createGain(), k = A.createGain(); am.gain.value = 0.65; k.gain.value = 0.35;
      wire(osc(A, "sine", 19, a, a + len + 0.3), k, am.gain); for (const f of [587, 784]) osc(A, "sine", f, a, a + len + 0.3).connect(am); wire(am, g, lp);
    }
    return end;
  },
  coffee(A, out, t, pan) {                                          // steam, the pour, a cup on its saucer
    const end = t + 6.2, p = at(A, out, pan, end, 0.5), n = loop(A, "noise", t, end);
    wire(n, filter(A, "bandpass", 2300, 0.6), env(A, t, [[0, 0], [0.5, 0.07], [1.3, 0.05], [1.7, 0]]), p);
    wire(osc(A, "triangle", 52, t, t + 5), env(A, t, [[0, 0], [0.3, 0.12], [4.4, 0.1], [4.9, 0]]), p);
    const am = A.createGain(), d = A.createGain(); am.gain.value = 0.55; d.gain.value = 5;
    wire(loop(A, "noise", t + 1.6, end), filter(A, "lowpass", 9), d, am.gain); wire(n, filter(A, "bandpass", 520, 1.6), am, env(A, t, [[1.6, 0], [2, 0.2], [4.4, 0.2], [4.8, 0]]), p);
    for (const [s, v] of [[5.2, 1], [5.34, 0.5]]) for (const [f, a] of [[2130, 0.05], [3470, 0.025], [4980, 0.008]]) ping(A, p, t + s, f, a * v, 0.06); return end;
  },
  pock(A, out, t, pan, bat) {                                       // the ball on a bat, or a little higher on the table
    const p = at(A, out, pan, t + 0.2, bat ? 0.22 : 0.14), f = (bat ? 880 : 1240) * rnd(0.97, 1.03);
    ping(A, p, t, f, 0.5, 0.013); ping(A, p, t, f * 2.3, 0.12, 0.006); ping(A, p, t, f * 0.37, 0.3, 0.01);
  },
  arcade(A, out, t, pan) {                                          // a few soft blips, now and then a happy run upwards
    const scale = [0, 3, 5, 7, 10, 12, 15, 17], win = Math.random() < 0.25, n = win ? 6 : 2 + Math.floor(Math.random() * 4), end = t + n * 0.1 + 0.4;
    const p = at(A, out, pan, end, 0.34), lp = filter(A, "lowpass", 1700); lp.connect(p);
    for (let k = 0; k < n; k++) ping(A, lp, t + k * 0.1, 330 * 2 ** (scale[win ? k + 1 : Math.floor(Math.random() * 8)] / 12), 0.5, win && k === n - 1 ? 0.07 : 0.03, "square"); return end;
  },
  game(A, out, t, pan) {                                            // a laptop game on a beanbag: two or three small round notes
    const n = 2 + Math.floor(Math.random() * 2), end = t + n * 0.13 + 0.5, p = at(A, out, pan, end, 0.06), base = pick([392, 440, 523]);
    for (let k = 0; k < n; k++) ping(A, p, t + k * 0.13, base * 2 ** (pick([0, 4, 7, 12]) / 12), 0.5, 0.05, "triangle"); return end;
  },
  nap(A, out, t, pan) {                                             // slow breath in with a tiny snore, and out
    const end = t + 3.4, p = at(A, out, pan, end, 0.24), n = loop(A, "noise", t, end), am = A.createGain(), d = A.createGain(); am.gain.value = 0.6; d.gain.value = 0.4;
    wire(osc(A, "triangle", 31, t, end), d, am.gain);
    wire(n, filter(A, "bandpass", 340, 1.6), am, env(A, t, [[0, 0], [0.8, 0.5], [1.2, 0.35], [1.45, 0]]), p); wire(n, filter(A, "bandpass", 620, 0.8), env(A, t, [[1.7, 0], [2.1, 0.22], [3.3, 0]]), p); return end;
  },
  paint(A, out, t, pan) {                                           // a few strokes of the brush
    const n = 2 + Math.floor(Math.random() * 3), end = t + n * 0.42 + 0.1, p = at(A, out, pan, end, 0.14), s = loop(A, "noise", t, end), g = env(A, t, Array.from({ length: n }, (_, k) => [[k * 0.42, 0], [k * 0.42 + 0.12, rnd(0.3, 0.5)], [k * 0.42 + 0.34, 0]]).flat());
    wire(s, filter(A, "bandpass", 1500, 0.9), g, p); return end;
  },
  purr(A, out, t, pan) {                                            // one breath in, one out
    const end = t + 2.7, p = at(A, out, pan, end, 0.36), am = A.createGain(), d = A.createGain(); am.gain.value = 0.5; d.gain.value = 0.5;
    wire(osc(A, "sawtooth", 25, t, end), filter(A, "lowpass", 90), d, am.gain);
    const g = env(A, t, [[0, 0], [0.25, 0.75], [1.05, 0.6], [1.25, 0.08], [1.5, 0.5], [2.3, 0.38], [2.65, 0]]); wire(am, g, p);
    wire(loop(A, "noise", t, end), filter(A, "bandpass", 190, 0.8), filter(A, "lowpass", 700), am); wire(osc(A, "triangle", 75, t, end), env(A, t, [[0, 0.12], [2.6, 0.12]]), am); return end;
  },
};

let hum = null;
function humBuffer() {                                              // seven seconds of air conditioning, the ends blended so it has no seam
  if (hum) return hum;
  const sr = 16000, n = sr * 7, x = sr; hum = new AudioBuffer({ length: n, sampleRate: sr, numberOfChannels: 2 });
  for (let c = 0; c < 2; c++) {
    const d = hum.getChannelData(c), raw = new Float32Array(n + x); let a = 0, b = 0;
    for (let i = 0; i < raw.length; i++) { a += 0.06 * (Math.random() * 2 - 1 - a); b += 0.12 * (a - b); raw[i] = b * 2 + a * 0.12; }
    for (let i = 0; i < n; i++) { const k = i / x; d[i] = i < x ? raw[i] * Math.sqrt(k) + raw[n + i] * Math.sqrt(1 - k) : raw[i]; }
  }
  return hum;
}

// ---------- the office ----------
export function ambience(A, out) {
  const g = A.createGain(), air = A.createBufferSource(), quiet = A.createGain(), far = filter(A, "lowpass", 3400, 0.5), t0 = A.currentTime;
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(1, t0 + 1.5); g.connect(out); far.connect(g);
  air.buffer = humBuffer(); air.loop = true; quiet.gain.value = 0.04; wire(air, quiet, g); air.start();
  let scene = { typists: [], pong: null, acts: {} };
  const next = { pong: -1 };
  const typists = new Map();                                        // id -> { t: next key, left: keys in this burst, pan, pace }
  const play = (what, t, pan) => { count(what); return BITS[what](A, what === "purr" ? g : far, t, pan); };
  return {
    set(s) { for (const k in s.acts) if (s.acts[k].length > (scene.acts[k] || []).length) next[k] = Math.min(next[k] || 0, A.currentTime + 0.4); scene = s; },
    play,
    pump(until) {
      const now = A.currentTime + 0.05, team = scene.typists.slice(0, MAX_TYPISTS), each = 0.24 / Math.max(1, team.length) ** 0.3;
      for (const [id, y] of typists) if (!team.some((p) => p.id === id)) { after(A, y.t + 0.3, () => y.out.disconnect()); typists.delete(id); }
      for (const p of team) {
        let y = typists.get(p.id); if (!y) { const o = A.createStereoPanner(); o.connect(far); typists.set(p.id, y = { t: now + rnd(0, 2), left: 4, pace: rnd(0.12, 0.17), out: o }); }
        y.out.pan.value = p.pan; if (y.t < now) y.t = now + rnd(0, 0.3);
        while (y.t < until) {
          const space = Math.random() < 0.15; key(A, y.out, y.t, each * p.level * rnd(0.5, 1) * (space ? 1.15 : 1), space ? 0.72 : 1); count("key");
          y.t += --y.left > 0 ? y.pace * rnd(0.65, 1.5) : rnd(0.5, 2.2) / Math.max(0.08, p.rate); if (y.left <= 0) y.left = Math.floor(rnd(3, 5 + 14 * p.rate));
        }
      }
      for (const [k, pans] of Object.entries(scene.acts)) if (pans.length && (next[k] || 0) < until) next[k] = play(k, Math.max(now, next[k] || 0), pick(pans)) + rnd(...PAUSE[k]);
      if (scene.pong) {                                             // in step with the ball on screen: bat, table, bat, table
        const half = PONG_T / 2, from = Math.max(now, next.pong), p = scene.pong;
        for (let k = Math.floor((from - p.phase) / half); p.phase + k * half < until; k++) for (const [d, bat] of [[0, true], [BOUNCE * half, false]]) {
          const t = p.phase + k * half + d, side = (k % 2 === 0) === bat ? -0.12 : 0.12; if (t >= from && t < until) { BITS.pock(A, far, t, Math.max(-1, Math.min(1, p.pan + side)), bat); count("pock"); }
        }
        next.pong = until;
      }
    },
    stop() { const t = A.currentTime; g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, 0.25); setTimeout(() => { try { air.stop(); } catch { /* gone */ } g.disconnect(); for (const y of typists.values()) y.out.disconnect(); typists.clear(); }, 1700); },
  };
}

// ---------- live ----------
const AHEAD = 1.4;
let on = null, timer = 0, Life = null, Cat = null, done = null, lastLink = null, lastMsg = null, printAt = 0, ringAt = 0;
const panOf = (x) => { const w = cv.clientWidth || 1000; return Math.max(-0.7, Math.min(0.7, (x / w * 2 - 1) * 0.7)); };
function look(A) {
  const s = { typists: [], pong: null, acts: { coffee: [], arcade: [], game: [], nap: [], paint: [], purr: [] } }, now = clock();
  const away = (id) => { const w = workers.get(id); return !!w && w.phase !== "seated"; };
  for (const a of st.data.agents || []) {
    if (a.state !== "working" || a.fired || (a.break && a.break.state === "on") || away(a.id)) continue;
    const L = st.office.byId[a.id]; s.typists.push({ id: a.id, rate: TYPING[a.kind] || 0.15, pan: L ? panOf(L.desk.seatX) : 0, level: L ? 1 : 0.45 });   // on another floor: fainter
  }
  const pong = [];
  if (Life) for (const p of Life.loungeWorkers(now)) {
    const g = (workers.get(p.id) || {}).lg; if (!g || g.mode !== "at" || !g.spot) continue;             // not while walking there
    if (g.spot.pose === "pingpong") pong.push(p.x); else if (s.acts[g.spot.act]) s.acts[g.spot.act].push(panOf(p.x));
  }
  if (pong.length > 1) s.pong = { pan: panOf((pong[0] + pong[1]) / 2), phase: A.currentTime - now + PONG_HIT };
  s.typists.sort((a, b) => b.rate * b.level - a.rate * a.level);
  const c = Cat && Cat.catState(), here = c && c.place && (c.place === "@lounge" ? st.office.lounge : st.office.floors.some((f) => f.project === c.place));
  if (here && c.mode === "sleep") s.acts.purr.push(0);
  return s;
}
function events(A, amb) {                                           // things that happen once
  const now = clock(), agents = st.data.agents || [], fin = new Set(agents.filter((a) => a.state === "done" && !a.fired).map((a) => a.id));
  const L = linkLog[linkLog.length - 1] || null, msgs = st.data.messages || [], M = (msgs[msgs.length - 1] || {}).id || null;
  if (st.first) return;
  if (done) {
    if (now > printAt) for (const id of fin) if (!done.has(id)) { const d = st.office.byId[id]; amb.play("printer", A.currentTime + 1.2, d ? -panOf(d.desk.seatX) : 0.4); printAt = now + 15; break; }
    const call = M && M !== lastMsg || L && L !== lastLink && L.link && L.link.kind === "message";
    if (call && now > ringAt) { amb.play("phone", A.currentTime + 0.4, pick([-0.6, 0.6])); ringAt = now + 40; }
  }
  done = fin; lastLink = L; lastMsg = M;
}
export function setAmbience(A, out, want) {
  if (!!on === !!want) return;
  clearInterval(timer);
  if (!want) { on.stop(); on = null; return; }
  if (!Life) { import("./life.js").then((m) => { Life = m; }).catch(() => { /* no lounge sounds */ }); import("./cat.js").then((m) => { Cat = m; }).catch(() => { /* no purr */ }); }
  const a = on = ambience(A, out); done = null;
  const tick = () => { if (A.state !== "running") return; try { a.set(look(A)); events(A, a); a.pump(A.currentTime + AHEAD); } catch (e) { console.warn("Office sounds:", e); } };
  tick(); timer = setInterval(tick, 250);
}
