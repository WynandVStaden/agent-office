// The band: every instrument is worked out once as a short sample in plain JavaScript, then played back
// at the pitch needed. That keeps playback down to one buffer source and one gain per note.
const RATE = 32000, TAU = Math.PI * 2;
export const hz = (m) => 440 * 2 ** ((m - 69) / 12);

function buffer(sec, channels = 1, rate = RATE) { return new AudioBuffer({ length: Math.ceil(sec * rate), numberOfChannels: channels, sampleRate: rate }); }
// Adds a sine that dies away: frequency, level, seconds to fall to a third. A two-term recurrence, so no sin() per sample.
function ring(d, rate, f, amp, tau, phase = 0) {
  if (f > rate * 0.45) return;
  const w = TAU * f / rate, r = Math.exp(-1 / (tau * rate)), k = 2 * r * Math.cos(w), r2 = r * r, n = Math.min(d.length, Math.ceil(tau * rate * 8));
  let a = amp * Math.sin(phase - w) / r, b = amp * Math.sin(phase - 2 * w) / r2;
  for (let i = 0; i < n; i++) { const y = k * a - r2 * b; d[i] += y; b = a; a = y; }
}
function hiss(d, rate, amp, tau, low = 0, high = 0) {               // a burst of noise; low / high: one-pole filter corners in Hz
  const n = Math.min(d.length, Math.ceil(tau * rate * 8)), a = low ? 1 - Math.exp(-TAU * low / rate) : 1, b = high ? 1 - Math.exp(-TAU * high / rate) : 0;
  let l = 0, l2 = 0, h = 0;
  for (let i = 0; i < n; i++) { l += a * (Math.random() * 2 - 1 - l); l2 += a * (l - l2); h += b * (l2 - h); d[i] += (l2 - h) * amp * Math.exp(-i / (tau * rate)); }
}
function finish(buf, peak, attack = 0.003, tail = 0.08) {           // soft start, silent end, known peak
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c), n = d.length, a = attack * buf.sampleRate, z = tail * buf.sampleRate; let m = 1e-9;
    for (let i = 0; i < a; i++) d[i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / a);
    for (let i = 0; i < z; i++) d[n - 1 - i] *= i / z;
    for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(d[i]));
    for (let i = 0; i < n; i++) d[i] *= peak / m;
  }
  return buf;
}
const struck = (sec, f, parts, o = {}) => {
  const b = buffer(sec), d = b.getChannelData(0); for (const [r, amp, tau] of parts) ring(d, RATE, f * r, amp, tau, r * 1.7);
  if (o.knock) hiss(d, RATE, o.knock, 0.012, 900);
  return finish(b, 0.5, o.attack);
};

// name: { roots: the notes that are really built, make(f) }
const TONES = {
  keys: { roots: [43, 49, 55, 61, 67, 73, 79], make(f) {             // electric piano: a round tone with a small bell on top
    const k = Math.sqrt(220 / f); return struck(4, f, [[1, 1, 1.5 * k], [1.002, 0.35, 2.2 * k], [2, 0.4, 0.7 * k], [3, 0.22, 0.45 * k], [4, 0.1, 0.3 * k], [5, 0.04, 0.2 * k], [7.02, 0.07, 0.1], [12.1, 0.02, 0.04]]); } },
  felt: { roots: [36, 43, 50, 57, 64, 71, 78, 85], make(f) {         // a soft piano, felt between hammer and string
    const k = Math.sqrt(220 / f), p = [];
    for (let n = 1; n < 10; n++) { const r = n * Math.sqrt(1 + 0.0004 * n * n), a = n ** -1.45 * (f > 500 ? 0.75 ** (n - 1) : 1); p.push([r, a, 0.45 * k / n ** 0.5], [r * 1.0006, a * 0.5, 1.9 * k / n ** 0.7]); }
    return struck(4.5, f, p, { knock: 0.25, attack: 0.004 }); } },
  vibes: { roots: [60, 66, 72, 78, 84], make(f) {                   // vibraphone, with its slow shimmer
    const b = struck(3.6, f, [[1, 1, 1.1], [4, 0.14, 0.28], [10, 0.025, 0.05]], { attack: 0.004 }), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] *= 0.88 + 0.12 * Math.cos(TAU * 4.6 * i / RATE); return b; } },
  string: { roots: [52, 57, 62, 67, 72, 77, 82], make(f) {            // nylon string: a short noise going round a damped delay line
    const b = buffer(3), d = b.getChannelData(0), N = Math.round(RATE / f - 0.5), q = new Float64Array(N); let l = 0, s = 0;
    for (let i = 0; i < N; i++) { l += 0.28 * (Math.random() * 2 - 1 - l); q[i] = l; } for (const v of q) s += v / N; for (let i = 0; i < N; i++) q[i] -= s;
    const damp = Math.exp(-N / RATE / 0.9);
    for (let i = 0, j = 0; i < d.length; i++) { const k = j + 1 === N ? 0 : j + 1; d[i] = q[j]; q[j] = damp * 0.5 * (q[j] + q[k]); j = k; }
    finish(b, 0.5, 0.002); b.tuned = RATE / (N + 0.5); return b; } },
  bass: { roots: [28, 34, 40, 46], make(f) {                        // upright bass: the low harmonics carry it on small speakers
    return struck(2.4, f, [[1, 1, 0.75], [2, 0.62, 0.5], [3, 0.3, 0.3], [4, 0.13, 0.18], [5, 0.06, 0.1]], { knock: 0.8, attack: 0.006 }); } },
  pluck: { roots: [52, 59, 66, 73, 80], make(f) {                   // synth pluck: the filter closes as it dies
    const p = []; for (let n = 1; n < 12; n++) p.push([n, n ** -1.25, 0.7 / n ** 0.95], [n * 1.003, 0.6 * n ** -1.25, 0.6 / n ** 0.95]); return struck(2.4, f, p, { attack: 0.004 }); } },
  // Strings-like pad: every harmonic is a small cloud of sines. All frequencies fit the buffer a whole number
  // of times, so it repeats without a seam.
  pad: { loop: true, roots: [43, 50, 57, 64, 71], make(f) {
    const sec = 5, b = buffer(sec, 2), n = b.length;
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c); let m = 0;
      for (let h = 1; h < 12 && f * h < 6000; h++) for (let j = 0; j < 4; j++) {
        const g = Math.round((f * h + (Math.random() * 2 - 1) * (0.5 + 0.0035 * f * h)) * sec), w = TAU * g / n, k = 2 * Math.cos(w), p = Math.random() * TAU, amp = h ** -1.25 * (0.6 + 0.4 * Math.random());
        let a = amp * Math.sin(p - w), z = amp * Math.sin(p - 2 * w); for (let i = 0; i < n; i++) { const y = k * a - z; d[i] += y; z = a; a = y; }
      }
      let sq = 0; for (let i = 0; i < n; i++) sq += d[i] * d[i]; m = 0.16 / Math.sqrt(sq / n); for (let i = 0; i < n; i++) d[i] *= m;
    }
    b.tuned = Math.round(f * sec) / sec; return b; } },
};
const DRUMS = {
  kick: () => { const b = buffer(0.5), d = b.getChannelData(0); let p = 0; for (let i = 0; i < d.length; i++) { const t = i / RATE; p += TAU * (46 + 75 * Math.exp(-t / 0.028)) / RATE; d[i] = Math.sin(p) * Math.exp(-t / 0.11); } hiss(d, RATE, 0.5, 0.004, 1800); return finish(b, 0.8, 0.002); },
  snare: () => { const b = buffer(0.4), d = b.getChannelData(0); ring(d, RATE, 186, 0.5, 0.05); ring(d, RATE, 291, 0.22, 0.035); hiss(d, RATE, 1.5, 0.06, 5200, 700); return finish(b, 0.6, 0.002); },
  rim: () => { const b = buffer(0.2), d = b.getChannelData(0); ring(d, RATE, 830, 0.6, 0.014); ring(d, RATE, 1640, 0.25, 0.008); hiss(d, RATE, 0.4, 0.004, 4000, 500); return finish(b, 0.5, 0.0015); },
  hat: () => { const b = buffer(0.12), d = b.getChannelData(0); hiss(d, RATE, 1, 0.017, 9000, 5200); return finish(b, 0.35, 0.001, 0.03); },
  open: () => { const b = buffer(0.5), d = b.getChannelData(0); hiss(d, RATE, 1, 0.09, 9000, 5200); return finish(b, 0.3, 0.002); },
  ride: () => { const b = buffer(1.8), d = b.getChannelData(0); for (const [f, a, t] of [[421, 0.10, 0.5], [823, 0.12, 0.6], [1377, 0.1, 0.5], [2153, 0.12, 0.6], [3121, 0.14, 0.55], [4099, 0.14, 0.5], [5381, 0.14, 0.4], [6673, 0.1, 0.3]]) { ring(d, RATE, f, a, t, f); ring(d, RATE, f * 1.013, a * 0.7, t, f * 2); } hiss(d, RATE, 0.7, 0.03, 9000, 4500); return finish(b, 0.4, 0.0015); },
  brush: () => { const b = buffer(0.5), d = b.getChannelData(0); hiss(d, RATE, 1, 0.13, 5200, 1200); return finish(b, 0.35, 0.05); },
};
export function crackle(sec) {                                      // an old record: a breath of hiss and a few soft ticks
  const b = buffer(sec, 2);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let l = 0; for (let i = 0; i < d.length; i++) { l += 0.4 * (Math.random() * 2 - 1 - l); d[i] = l * 0.012; }
    for (let k = 0; k < sec * 5; k++) { const at = Math.floor(Math.random() * (d.length - 400)), v = 0.05 + 0.22 * Math.random() ** 3, q = 10 + Math.random() * 25; for (let i = 0; i < 300; i++) d[at + i] += v * Math.sin(i * 0.55) * Math.exp(-i / q); }
  }
  return b;
}
export function room(A, sec = 2.2) {                                // reverb: noise dying away, the treble first
  const b = new AudioBuffer({ length: sec * A.sampleRate, numberOfChannels: 2, sampleRate: A.sampleRate });
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let l = 0; for (let i = 0; i < d.length; i++) { const k = i / d.length; l += (0.42 - 0.36 * k) * (Math.random() * 2 - 1 - l); d[i] = l * Math.exp(-5.5 * k) * Math.min(1, i / 400); } }
  return b;
}

const made = {};                                                   // name -> [{ m, buf, f }], built on first use
const turn = new MessageChannel(), queue = []; turn.port1.onmessage = () => queue.shift()();
const breathe = () => new Promise((r) => { queue.push(r); turn.port2.postMessage(0); });   // not a timer: those crawl in a hidden tab
export async function build(names) {                               // one sample per turn, so the page never stutters
  for (const name of names) {
    if (made[name]) continue;
    const T = TONES[name], list = [];
    if (!T) list.push({ buf: DRUMS[name]() });
    else for (const m of T.roots) { const buf = T.make(hz(m)); list.push({ m, buf, f: buf.tuned || hz(m), loop: T.loop }); await breathe(); }
    made[name] = list;
  }
}
export function sample(name, m) { const l = made[name]; return m == null ? l[0] : l.reduce((a, b) => (Math.abs(b.m - m) < Math.abs(a.m - m) ? b : a)); }
