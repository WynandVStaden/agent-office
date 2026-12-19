// Small things in the air: your messages (an envelope flies from the prompt bar to the desk, lies there
// while the message waits, and opens with a "!" when it is really delivered), the "break after this
// step" note, confetti for a cheer, and a paper plane now and then. All drawn from the page clock.
import { st, $, cv, still, workers, clamp01, easeOutCubic, easeInOutSine, isLead, clock } from "./state.js";
import * as M from "./motion.js";
import * as S from "./sprites.js";
import { endpoint } from "./linkfx.js";
import { loungeAt, loungeZoom } from "./life.js";

const FLY = 1.1, OPEN = 2.4, FAIL = 1.2, FRESH = 20e3, PLANE = 4.2, WORDS = 3.5;
const INK = "#10141c", PAPER = "#f4f1e6", FONT = 'ui-rounded, "SF Pro Rounded", "Segoe UI", system-ui, sans-serif';
const rnd = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const u = (id) => (loungeAt(id) ? loungeZoom() : st.office.zoom || st.sc || 1);

// ---------- messages ----------
const mails = new Map();                                             // message id -> { who, state, t0, from, openT }
const whoOf = (m) => m.agentId || (m.to && (m.to.id || m.to.agentId)) || null;
export function syncMail(now) {
  const all = Array.isArray(st.data.messages) ? st.data.messages : [], seen = new Set();
  for (const m of all) {
    if (!m || m.id == null) continue; seen.add(m.id);
    let e = mails.get(m.id); const open = m.state === "delivered" || m.state === "resumed";
    if (!e) {
      // already there when the page opens: only a waiting one is shown, lying on the desk
      const fresh = !st.first && Date.now() - st.offset - (m.at || 0) < FRESH;
      mails.set(m.id, e = { who: whoOf(m), state: m.state, t0: fresh && !still.matches ? now : -1e9, from: fresh ? barPoint() : null, openT: m.state === "waiting" || fresh ? -1 : -1e9 });
    }
    if (!e.who) e.who = whoOf(m);
    e.state = m.state;
    if ((open || m.state === "failed") && e.openT === -1) e.openT = Math.max(now, e.t0 + FLY);
  }
  for (const id of mails.keys()) if (!seen.has(id)) mails.delete(id);
}
// The middle of the prompt bar, in canvas px (else the bottom of what is on screen)
function barPoint() {
  const c = cv.getBoundingClientRect(), bar = $("command") || $("cmd"), b = bar && bar.getBoundingClientRect(), p = $("plan").getBoundingClientRect();
  return b && b.height ? { x: b.left + b.width / 2 - c.left, y: b.top - c.top } : { x: p.left + p.width / 2 - c.left, y: p.bottom - c.top - 8 };
}
// Where a message lies: on the right of the desk; over the head of somebody in the lounge
function restAt(id) {
  const g = loungeAt(id); if (g) return { x: g.x + 14 * g.zoom, y: g.top + 4 * g.zoom };
  const L = st.office.byId[id], z = u(id); if (L && L.desk) return { x: L.desk.x + L.desk.w - 13 * z, y: L.desk.y + L.desk.h * (L.desk.facing === "up" ? 0.3 : 0.62) };
  const e = isLead(id) ? endpoint(id) : null; return e ? { x: e.x + 18 * z, y: e.y } : null;
}
export const mailWaiting = (id) => { for (const e of mails.values()) if (e.who === id && e.state === "waiting") return true; return false; };
export function drawMail(ctx, now) {
  for (const e of mails.values()) {
    const to = e.openT === -1e9 ? null : e.who && restAt(e.who); if (!to) continue;
    const z = u(e.who), k = (now - e.t0) / FLY, t = e.openT < 0 ? -1 : now - e.openT;
    if (e.from && k >= 0 && k < 1) {                                 // on its way: an arc, with a small trail, turning as it goes
      const at = (q) => { const c = easeInOutSine(clamp01(q)); return [e.from.x + (to.x - e.from.x) * c, e.from.y + (to.y - e.from.y) * c - Math.sin(c * Math.PI) * Math.min(120, 40 + Math.abs(to.y - e.from.y) * 0.25)]; };
      ctx.fillStyle = "#cfe0ff";
      for (let i = 1; i < 6; i++) { const [x, y] = at(k - i * 0.035), r = (6 - i) * 0.5 * z; ctx.globalAlpha = 0.5 - i * 0.07; ctx.fillRect(x - r / 2, y - r / 2, r, r); }
      ctx.globalAlpha = 1;
      const [x, y] = at(k); letter(ctx, x, y, z, 0, Math.sin(k * Math.PI * 2) * 0.22, 1 + 0.5 * Math.sin(k * Math.PI));
    } else if (k >= 1 && (t < 0 || t < (e.state === "failed" ? FAIL : OPEN))) {
      const calm = still.matches, land = calm || !e.from ? 1 : clamp01((k - 1) * FLY / 0.3), hop = Math.sin(land * Math.PI) * 4 * z;
      if (t < 0) { if (!onDesk(e.who)) lie(ctx, e, to, hop, now); continue; }
      if (e.state === "failed") { ctx.globalAlpha = 1 - clamp01(t / FAIL); letter(ctx, to.x, to.y + t * 10 * z, z, 0, t * 0.6, 1); ctx.globalAlpha = 1; continue; }
      const out = clamp01((t - OPEN + 0.4) / 0.4), pop = calm ? 1 : clamp01(t / 0.3);
      ctx.globalAlpha = 1 - out; letter(ctx, to.x, to.y, z, pop, 0, 1);
      if (pop > 0.5) bang(ctx, to.x, to.y - 22 * z - (calm ? 0 : Math.abs(Math.sin(t * 7)) * Math.max(0, 1 - t) * 6 * z), z);
      ctx.globalAlpha = 1;
    }
  }
  for (const c of confetti.values()) drawConfetti(ctx, c, now);
  drawPlane(ctx, now);
}
const onDesk = (id) => { const L = st.office.byId[id]; return !!(L && L.desk && !loungeAt(id)); };
// Waiting: it lies there, with a little hop every few seconds
function lie(ctx, e, to, hop, now) { const z = u(e.who), nod = still.matches ? 0 : Math.max(0, Math.sin((now - e.t0) * 1.6) - 0.96) * 20; letter(ctx, to.x, to.y - hop - nod * z * 2, z, 0, 0, 1); }
// The ones lying on a desk are sorted with the desks, so people walk in front of them
export function mailItems(list, now) {
  for (const e of mails.values()) {
    if (e.state !== "waiting" || !e.who || now - e.t0 < FLY || !onDesk(e.who)) continue;
    const d = st.office.byId[e.who].desk, it = e.item || (e.item = { k: 0, life(ctx, t) { const to = restAt(e.who), land = still.matches || !e.from ? 1 : clamp01((t - e.t0 - FLY) / 0.3); if (to) lie(ctx, e, to, Math.sin(land * Math.PI) * 4 * u(e.who), t); } });
    it.k = d.seatY + 0.7; list.push(it);
  }
}
// An envelope, 18 x 12 art px round (x, y); open 0..1: the flap lifts and the letter slides out
function letter(ctx, x, y, z, open, turn, size) {
  ctx.save(); ctx.translate(Math.round(x), Math.round(y)); if (turn) ctx.rotate(turn); if (size !== 1) ctx.scale(size, size);
  const B = (bx, by, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(bx * z, by * z, w * z, h * z); };
  if (open > 0) {
    for (let j = 0; j < 6; j++) B(-8 + j, -7 - j * open, 16 - 2 * j, 1.5, j > 4 ? INK : "#c9bfa4");        // the flap, behind
    const up = Math.round(open * 7); B(-7, -5 - up, 14, 10, INK); B(-6, -4 - up, 12, 9, "#ffffff"); B(-4, -2 - up, 8, 1, "#8fa3bd"); B(-4, 0 - up, 6, 1, "#8fa3bd");
  }
  B(-9, -6, 18, 12, INK); B(-8, -5, 16, 10, PAPER); B(-8, 3, 16, 2, "#d5cdb6");
  if (open > 0) for (let j = 0; j < 5; j++) { B(-8 + j, -1 + j * 0.8, 1, 1, "#b5ab90"); B(7 - j, -1 + j * 0.8, 1, 1, "#b5ab90"); }
  else { for (let j = 0; j < 6; j++) { B(-8 + j, -5 + j, 2, 1, "#a79c80"); B(6 - j, -5 + j, 2, 1, "#a79c80"); } B(-1, -1, 3, 3, "#d9483b"); }   // flap line and seal
  ctx.restore();
}
function bang(ctx, x, y, z) {
  const r = Math.max(11, 8 * z); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = "#ffffff"; ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.fill(); ctx.stroke();
  ctx.font = `900 ${Math.round(r * 1.5)}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#2457c5"; ctx.fillText("!", x, y + 1);
}

// ---------- asked for a break, but still busy with a step: words for a moment, then a small cup ----------
const asked = new Map();                                             // id -> when first seen
export function drawDeskMail(ctx, now, over) {
  if (!over) return;
  let n = 0;
  for (const id of asked.keys()) if (!breakOf(id) || breakOf(id).state !== "asked") asked.delete(id);
  for (const list of [st.data.agents, st.leads]) for (const a of list) {
    const b = a.break; if (!b || a.state === "done" || a.fired || isLead(a.id) === false && b.state !== "asked") continue;
    if (!asked.has(a.id)) asked.set(a.id, now);
    const L = st.office.byId[a.id], f = L ? null : st.office.floors.find((o) => o.lead && o.lead.id === a.id); if (!(L && L.floor) && !f) continue;
    const z = st.office.zoom || 1, x = L ? L.desk.seatX : f.lead.seatX, y = (L ? L.desk.seatY : f.lead.seatY) - (L && L.desk.facing === "up" ? 47 : 43) * z, on = b.state === "on";
    const text = on ? "on a break" : now - asked.get(a.id) < WORDS && n++ < 1 || st.hover === a.id ? "break after this step" : "";
    text ? note(ctx, x, y, text, now) : note(ctx, x + 27 * z, y + 24 * z + 8, "", now);   // the cup alone: beside the head, off the section's sign
  }
}
const breakOf = (id) => { const a = st.byId[id] || st.leadById[id]; return a && a.break; };
const widths = new Map();
function note(ctx, x, y, text, now) {
  ctx.font = `700 15px ${FONT}`; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  let tw = 0; if (text) { tw = widths.get(text); if (!tw) widths.set(text, tw = Math.ceil(ctx.measureText(text).width)); }
  const h = 26, w = 34 + (tw ? tw + 6 : 0), room = cv.width / (devicePixelRatio || 1), X = Math.round(Math.max(4, Math.min(room - w - 4, x - w / 2))), Y = Math.round(Math.max(4, y - h - 6));
  ctx.fillStyle = INK; ctx.fillRect(X - 2, Y, w + 4, h); ctx.fillRect(X, Y - 2, w, h + 4);
  ctx.fillStyle = "#f1ead8"; ctx.fillRect(X, Y, w, h);
  ctx.fillStyle = INK; ctx.fillRect(x - 5, Y + h, 10, 4); ctx.fillStyle = "#f1ead8"; ctx.fillRect(x - 3, Y + h - 1, 6, 3);
  const c = X + 9, t = still.matches ? 0 : now;                        // the cup, 2 px pixels
  ctx.fillStyle = "#7a4a2b"; ctx.fillRect(c, Y + 11, 12, 9); ctx.fillRect(c + 2, Y + 20, 8, 2); ctx.fillRect(c + 12, Y + 13, 4, 2); ctx.fillRect(c + 14, Y + 13, 2, 5); ctx.fillRect(c + 12, Y + 17, 4, 2);
  ctx.fillStyle = "#b9aa8c"; for (let i = 0; i < 2; i++) ctx.fillRect(c + 3 + i * 4 + (Math.floor(t * 2 + i) % 2) * 2, Y + 4 + (i % 2), 2, 5);
  if (text) { ctx.fillStyle = "#2a2018"; ctx.fillText(text, X + 32, Y + h / 2 + 1); }
}

// ---------- confetti ----------
const confetti = new Map(), COLORS = ["#ffc857", "#ff8fb1", "#6fc3df", "#8be37f", "#c9a0ff", "#ffffff"], BITS = 44, PARTY = 2.6;
let throws = 0;
export function throwConfetti(id, now) { confetti.set(id, { id, t0: now, seed: ++throws }); }
function drawConfetti(ctx, c, now) {
  const t = now - c.t0; if (t < 0 || t > PARTY) return;
  const g = loungeAt(c.id, now), L = st.office.byId[c.id], z = u(c.id), e = g || L && L.desk ? null : endpoint(c.id);
  const x = g ? g.x : L ? L.desk.seatX : e && e.x, y = g ? g.top + 8 * z : L ? L.desk.seatY - 34 * z : e && e.y - 30 * z; if (x == null || !Number.isFinite(y)) return;
  const s = still.matches ? 0.5 : t, big = Math.max(z, 1.5);
  for (let i = 0; i < BITS; i++) {
    const a = (rnd(i, c.seed) - 0.5) * 2.5, v = (60 + 80 * rnd(i, c.seed + 50)) * z, drag = (1 - Math.exp(-2.6 * s)) / 2.6, w = Math.abs(Math.cos(s * (5 + 6 * rnd(i, 3)) + i)) * 3 + 1.5;
    const px = x + Math.sin(a) * v * drag + Math.sin(s * 4 + i) * 2 * z, py = y - Math.cos(a) * v * drag * 1.5 + 15 * z * s * s;
    ctx.globalAlpha = 1 - clamp01((t - PARTY + 0.7) / 0.7); ctx.fillStyle = COLORS[i % COLORS.length];
    ctx.fillRect(Math.round(px), Math.round(py), Math.round(w * big), Math.round((2 + (i % 2)) * big));
  }
  ctx.globalAlpha = 1;
}

// ---------- a paper plane, every minute or so, when the office is calm ----------
const plane = { t0: -1e9, next: 0, a: null, b: null, seed: 1 };
export const throwPlane = (a, b, now) => Object.assign(plane, { t0: now, a, b });
export function stepMail(now) {
  for (const [id, c] of confetti) if (now - c.t0 > PARTY) confetti.delete(id);
  if (!still.matches && now > plane.next) {
    const s = plane.seed++, first = !plane.next; plane.next = now + 45 + rnd(s, 9) * 45;
    const ids = []; for (const [id, w] of workers) { if (w.phase === "fire") return true; if (w.phase === "seated") ids.push(id); }
    const a = ids[Math.floor(rnd(s, 1) * ids.length)], A = a && st.office.byId[a], near = A ? ids.filter((id) => id !== a && st.office.byId[id] && st.office.byId[id].floor === A.floor) : [];
    if (!first && near.length && workers.size < 120) throwPlane(a, near[Math.floor(rnd(s, 2) * near.length)], now);
  }
  if (confetti.size) return true;
  for (const e of mails.values()) if (e.openT !== -1e9 && (now - e.t0 < FLY + 0.4 || (e.openT >= 0 && now - e.openT < OPEN + 0.1))) return true;
  for (const t of asked.values()) if (now - t < WORDS + 0.2) return true;
  return false;
}
function drawPlane(ctx, now) {
  const t = now - plane.t0; if (t < 0 || t > PLANE + 1.2 || still.matches) return;
  const A = st.office.byId[plane.a], B = st.office.byId[plane.b]; if (!A || !B || A.floor !== B.floor) return;
  const z = st.office.zoom || st.sc || 1, x0 = A.desk.seatX, y0 = A.desk.seatY - 30 * z, x1 = B.desk.seatX + 26 * z, y1 = B.desk.y + B.desk.h + 6 * z, top = A.floor.y + 30 * z;
  const at = (q) => { const k = clamp01(q), e = k + 0.05 * Math.sin(k * Math.PI * 4); return [x0 + (x1 - x0) * e, Math.max(top, y0 + (y1 - y0) * k * k - Math.sin(k * Math.PI) * 60 * z + Math.sin(k * Math.PI * 5) * 7 * z * (1 - k))]; };
  const k = t / PLANE, [x, y] = at(k), [px, py] = at(Math.min(k, 1) - 0.02), dir = Math.atan2(y - py, x - px);
  ctx.save(); ctx.globalAlpha = Math.min(1, t / 0.2) * (1 - clamp01((t - PLANE - 0.4) / 0.8)); ctx.translate(x, y); ctx.rotate(k >= 1 ? (x1 < x0 ? Math.PI - 0.15 : 0.15) : dir); if (Math.abs(dir) > Math.PI / 2) ctx.scale(1, -1);
  const tri = (c, ...p) => { ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(p[0] * z, p[1] * z); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] * z, p[i + 1] * z); ctx.closePath(); ctx.fill(); };
  tri(INK, 12, 0, -9, -9, -6, 1, -8, 7); tri("#ffffff", 9.5, -0.5, -7, -7, -5, 0); tri("#b9c6d4", 9.5, 0, -5, 0.5, -6.5, 5);
  ctx.restore();
}
