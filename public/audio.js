// Small Web Audio helpers shared by the effects (sound.js) and the office sounds (ambience.js).
// Builders are (A, out, t, ...), so the same code plays live or renders in an OfflineAudioContext.
export const live = { ac: null };                                  // the page's one AudioContext
export const stats = { live: 0, started: 0, played: {} };          // debug: running source nodes, total started, sounds played
export const count = (k) => { stats.played[k] = (stats.played[k] || 0) + 1; };

export const after = (A, t, fn) => { if (A === live.ac) setTimeout(fn, Math.max(0, t - A.currentTime + 0.3) * 1000); };
export function bus(A, out, end, level = 1) {                             // one per sound: cutting it frees the whole graph
  const g = A.createGain(); g.gain.value = level; g.connect(out); after(A, end, () => g.disconnect()); return g;
}
export function run(A, src, t, end, offset) {
  offset == null ? src.start(t) : src.start(t, offset); src.stop(end);
  if (A === live.ac) { stats.live++; stats.started++; src.onended = () => { stats.live--; src.disconnect(); }; }
  return src;
}
export function osc(A, type, f, t, end) { const o = A.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); return run(A, o, t, end); }
export function filter(A, type, f, q = 0.7) { const b = A.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
// Gain envelope from [seconds after t, level] points, straight lines between them
export function env(A, t, pts) { const g = A.createGain(); g.gain.value = 0; line(g.gain, t, pts); return g; }
export function line(param, t, pts) { param.setValueAtTime(pts[0][1], t + pts[0][0]); for (const [s, v] of pts.slice(1)) param.linearRampToValueAtTime(v, t + s); }
export const wire = (...n) => { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; };

const cache = new WeakMap();                                       // per context: buffers built once
export function buffers(A) {
  let b = cache.get(A); if (b) return b;
  const sr = A.sampleRate, n = sr * 2;
  const noise = A.createBuffer(1, n, sr), N = noise.getChannelData(0);
  for (let i = 0; i < n; i++) N[i] = Math.random() * 2 - 1;
  const crackle = A.createBuffer(1, n, sr), C = crackle.getChannelData(0);
  for (let k = 0; k < 70; k++) {                                   // 35 pops a second: many tiny ticks, a few fat snaps
    const fat = Math.random() < 0.18, len = Math.floor(sr * (fat ? 0.012 + Math.random() * 0.02 : 0.001 + Math.random() * 0.004));
    const at = Math.floor(Math.random() * (n - len)), amp = fat ? 0.6 + Math.random() * 0.4 : 0.15 + Math.random() * 0.45;
    for (let i = 0; i < len; i++) C[at + i] += (Math.random() * 2 - 1) * amp * Math.exp(-5 * i / len);
  }
  b = { noise, crackle }; cache.set(A, b); return b;
}
export function loop(A, which, t, end) {
  const s = A.createBufferSource(); s.buffer = buffers(A)[which]; s.loop = true;
  return run(A, s, t, end, Math.random() * 1.9);
}
