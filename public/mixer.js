// The Sound menu: one button in the top bar and a small panel under it, with a switch for everything and a
// switch and slider each for music, office sounds, effects and voices. The sound itself is in sound.js.
import { el } from "./state.js";
import { STATIONS, PARTS, getMix, setMix, onMix, startWatcher, musicOn, canSpeak, play, tryVoice, unlock } from "./sound.js";

const LABEL = { music: "Music", office: "Office sounds", fx: "Effects", voices: "Voices" };
const NOTE = { office: "Typing, the printer, people on a break", fx: "When someone is fired or hired", voices: "Reads out a short report" };
let btn = null, box = null, rows = {}, byKey = false;

const input = (type, label, attrs = {}) => { const i = el("input"); i.type = type; i.setAttribute("aria-label", label); for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v); return i; };
const toggle = (label) => input("checkbox", label, { role: "switch", class: "sw" });

function row(k) {
  const r = el("div", null, "mixRow"), name = el("label", null, "mixName"), sw = toggle(LABEL[k]), vol = input("range", LABEL[k] + " volume", { min: 0, max: 100, step: 5 });
  sw.id = "mix-" + k; name.htmlFor = sw.id; name.append(el("b", LABEL[k])); if (NOTE[k]) name.append(el("small", NOTE[k]));
  sw.addEventListener("change", () => { setMix({ ...(sw.checked ? { on: true } : {}), [k]: { on: sw.checked } }); if (sw.checked) sampleOf(k); });
  vol.addEventListener("input", () => setMix({ [k]: { v: +vol.value, on: true }, on: true }));   // moving a slider means you want to hear it
  vol.addEventListener("change", () => sampleOf(k));
  r.append(name, sw, vol); rows[k] = { r, sw, vol, name }; return r;
}
// Effects and voices are silent most of the time: a short sample says how loud they are
let soon = 0;
function sampleOf(k) { if (k !== "fx" && k !== "voices") return; clearTimeout(soon); soon = setTimeout(() => (k === "fx" ? play("chime") : tryVoice()), 250); }

function build() {
  box = el("div"); box.id = "mixer"; box.hidden = true; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Sound");
  const head = el("div", null, "mixRow mixAll"), name = el("label", null, "mixName"), all = toggle("All sound");
  all.id = "mix-all"; name.htmlFor = all.id; name.append(el("b", "All sound")); all.addEventListener("change", () => setMix({ on: all.checked })); head.append(name, all);
  const list = el("div", null, "mixStations"); list.setAttribute("role", "radiogroup"); list.setAttribute("aria-label", "Kind of music");
  rows.stations = {};
  for (const [id, s] of Object.entries(STATIONS)) {
    const l = el("label"), i = input("radio", s.label, { name: "station", value: id });
    i.addEventListener("change", () => setMix({ on: true, station: id, music: { on: true } })); l.append(i, el("span", s.label)); list.append(l); rows.stations[id] = i;
  }
  rows.all = all; box.append(head, row("music"), list, ...PARTS.slice(1).map(row)); document.body.append(box);
  box.addEventListener("keydown", (e) => {
    e.stopPropagation();                                            // the office's own keys (1-9, F, H) stay out of the menu
    if (e.key === "Escape") { e.preventDefault(); close(true); }
    if (e.key !== "Tab") return;
    const f = [...box.querySelectorAll("input:not(:disabled)")].filter((i) => i.type !== "radio" || i.checked), i = f.indexOf(document.activeElement);
    const to = e.shiftKey ? (i <= 0 ? f.length - 1 : -1) : i === f.length - 1 ? 0 : -1; if (to >= 0) { e.preventDefault(); f[to].focus(); }
  });
}
function show(m) {
  if (!box) return;
  rows.all.checked = m.on; box.classList.toggle("off", !m.on);
  for (const k of PARTS) { const { r, sw, vol } = rows[k]; sw.checked = m[k].on; if (+vol.value !== m[k].v) vol.value = m[k].v; vol.style.setProperty("--v", m[k].v + "%"); vol.setAttribute("aria-valuetext", m[k].v + " percent"); r.classList.toggle("off", !m[k].on); }
  for (const [id, i] of Object.entries(rows.stations)) i.checked = m.station === id;
  box.querySelector(".mixStations").classList.toggle("off", !m.music.on);
  const can = canSpeak(), v = rows.voices; v.sw.disabled = v.vol.disabled = !can; v.name.querySelector("small").textContent = can ? NOTE.voices : "No voice on this device";
}
function label(m) {
  const on = m.on && PARTS.some((k) => m[k].on), music = musicOn();
  btn.classList.toggle("mute", !on); btn.classList.toggle("playing", music);
  btn.title = !on ? "Sound is off" : m.music.on ? (music ? "Playing " + STATIONS[m.station].label : "Music starts with your first click") : "Music and sounds";
}
function place() {                                                  // under the button, never past the window's edge
  const b = btn.getBoundingClientRect(), w = box.offsetWidth, top = Math.max(8, Math.min(b.bottom + 8, innerHeight - 240));
  box.style.left = Math.max(8, Math.min(b.left, innerWidth - w - 8)) + "px"; box.style.top = top + "px"; box.style.maxHeight = innerHeight - top - 8 + "px";
}
function open() { unlock(); show(getMix()); box.hidden = false; btn.setAttribute("aria-expanded", "true"); place(); if (byKey) rows.all.focus(); }
function close(back) { if (box.hidden) return; box.hidden = true; btn.setAttribute("aria-expanded", "false"); if (back) btn.focus(); }

export function initMixer() {
  if (btn) return btn;
  if (![...document.styleSheets].some((s) => (s.href || "").includes("mixer.css"))) { const l = el("link"); l.rel = "stylesheet"; l.href = "mixer.css"; document.head.append(l); }
  btn = el("button"); btn.id = "soundBtn"; btn.type = "button"; btn.setAttribute("aria-haspopup", "dialog"); btn.setAttribute("aria-expanded", "false");
  const bars = el("i", null, "bars"); bars.setAttribute("aria-hidden", "true"); bars.append(el("i"), el("i"), el("i")); btn.append("Sound", bars);
  btn.addEventListener("click", (e) => { byKey = e.detail === 0; if (box.hidden) open(); else close(false); });
  (document.querySelector(".bar .tools") || document.body).append(btn);
  build(); onMix((m) => { label(m); show(m); }); setInterval(() => label(getMix()), 1000);
  addEventListener("pointerdown", (e) => { if (!box.contains(e.target) && !btn.contains(e.target)) close(false); }, true);
  addEventListener("resize", () => { if (!box.hidden) place(); });
  if (window.speechSynthesis) speechSynthesis.addEventListener?.("voiceschanged", () => show(getMix()));
  startWatcher(); return btn;
}
