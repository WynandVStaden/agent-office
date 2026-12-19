// Short spoken reports: one line when an agent finishes, or when it answers a message from the user.
// Only voices that live on this computer are used, so nothing an agent wrote is sent anywhere to be spoken.
import { st } from "./state.js";

const synth = window.speechSynthesis || null, MAX_WAIT = 2;
let seen = null, duck = () => {};
const waiting = new Map();                                         // agent id -> when a message reached it
export const onSpeak = (fn) => { duck = fn; };

const localVoices = () => (synth ? synth.getVoices().filter((v) => v.localService) : []);
export const canSpeak = () => localVoices().length > 0;
function voiceFor(name) {                                           // the same agent keeps its voice and pitch
  const lang = (navigator.language || "en").slice(0, 2), all = localVoices(), mine = all.filter((v) => v.lang.toLowerCase().startsWith(lang));
  const plain = /samantha|daniel|karen|moira|tessa|rishi|alex|fiona|zira|david|mark|hazel|aria|jenny|guy/i, good = mine.filter((v) => plain.test(v.name)), list = good.length ? good : mine.filter((v) => v.default).concat(mine, all);
  let h = 7; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return { voice: good.length ? list[h % list.length] : list[0], pitch: 0.92 + (h % 7) * 0.04 };
}
// First sentence, without code, links, paths and markup
export function oneLine(text, max = 130) {
  const s = String(text || "").replace(/```[\s\S]*?(```|$)/g, " ").replace(/https?:\/\/\S+/g, "a link").replace(/(?:~|\.{0,2})\/(?:[\w.@-]+\/)+([\w.@-]+)/g, "$1").replace(/[*_`#>|]+/g, "").replace(/\s+/g, " ").trim();
  const one = (/^.{12,}?[.!?](?=\s|$)/.exec(s) || [s])[0];
  return one.length > max ? one.slice(0, max).replace(/\s+\S*$/, "") : one;
}
let queued = 0;
export function say(name, text, volume) {
  if (!canSpeak() || queued >= MAX_WAIT) return false;
  const u = new SpeechSynthesisUtterance(text), v = voiceFor(name); Object.assign(u, { voice: v.voice, lang: v.voice.lang, pitch: v.pitch, rate: 1.02, volume });
  const end = () => { if (u.over) return; u.over = true; queued = Math.max(0, queued - 1); if (!queued) duck(false); };
  u.onstart = () => duck(true); u.onend = u.onerror = end; queued++; synth.speak(u); setTimeout(end, 20000); return true;
}
export function hush() { if (synth) synth.cancel(); queued = 0; duck(false); }

// Looks at the office once per tick. Keeps watching while off, so turning it on never reads out old news.
export function voiceTick(on, volume) {
  if (st.first) return;
  const now = new Map(), news = [];
  for (const m of st.data.messages || []) if (m.agentId && m.deliveredAt && m.state !== "failed" && (m.state === "delivered" || m.state === "resumed")) waiting.set(m.agentId, Math.max(waiting.get(m.agentId) || 0, m.deliveredAt));
  for (const a of st.data.agents || []) {
    const old = seen && seen.get(a.id), asked = waiting.get(a.id) || 0, fin = a.state === "done", line = oneLine(a.said), s = { fin, answered: old ? old.answered : asked };
    if (asked > s.answered && a.said && (a.saidAt || 0) >= asked) { s.answered = asked; news.push([a.name, line]); }
    else if (old && fin && !old.fin && !a.fired) news.push([a.name, line || "I am done."]);
    now.set(a.id, s);
  }
  seen = now; for (const id of waiting.keys()) if (!now.has(id)) waiting.delete(id);
  if (on) for (const [name, line] of news) say(name, `${name}: ${line}`, volume);
}
