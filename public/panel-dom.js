// A very small keyed renderer for the side panel: h() describes an element, patch() makes the page match
// with as few changes as possible, so text changes in place and focus, scroll and typed text survive.
export const h = (k, tag, o = {}, ...kids) => ({ k: String(k), tag, o, kids: kids.flat().filter(Boolean) });

export function patch(parent, list) {
  const want = list.flat().filter(Boolean), old = new Map(), first = !parent.firstChild;
  for (const n of [...parent.children]) old.set(n.dataset.k, n);
  const keys = new Set(want.map((d) => d.k));
  for (const [k, n] of old) if (!keys.has(k)) { n.remove(); old.delete(k); }
  want.forEach((d, i) => {
    let n = old.get(d.k);
    const made = !n || n.localName !== d.tag; if (made) { n?.remove(); n = make(d, !first); }
    update(n, d);
    if (made && d.o.value != null) n.value = d.o.value;     // a field's first value, after a select has its options
    if (parent.children[i] !== n) parent.insertBefore(n, parent.children[i] || null);
    old.delete(d.k);
  });
}
function make(d, late) {
  const n = document.createElement(d.tag); n.dataset.k = d.k;
  if (late) n.dataset.late = "";                         // came in after its list was first shown
  if (d.o.html) n.innerHTML = d.o.html;                  // fixed drawings only, never data
  n.addEventListener("click", (e) => n.on?.click?.(e));
  if (d.o.enter) n.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); n.on.enter(); } });
  return n;
}
function update(n, { o, kids }) {
  n.on = o;
  if (n.className !== (o.cls || "")) n.className = o.cls || "";
  for (const [a, v] of Object.entries(o.attrs || {})) if (v == null) n.removeAttribute(a); else if (n.getAttribute(a) !== v) n.setAttribute(a, v);
  if (o.html) return;
  if (kids.length) patch(n, kids); else if (n.textContent !== (o.text || "")) n.textContent = o.text || "";
}
