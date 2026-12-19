// POST helpers for the page. Every call resolves to { ok, ...body } and never rejects.
const meta = () => document.querySelector('meta[name="office-token"]');
// The office was started again with another token: take the new one from a fresh copy of this page
async function renew() {
  const m = /<meta name="office-token" content="([^"]+)"/.exec(await (await fetch("/", { cache: "no-store" })).text());
  if (!m || !meta() || m[1] === meta().content) return false;
  meta().content = m[1]; return true;
}
export async function post(what, body, again) {
  try {
    const r = await fetch("/api/" + what, { method: "POST", headers: { "Content-Type": "application/json", "X-Office-Token": meta()?.content || "" }, body: JSON.stringify(body || {}) });
    if (r.status === 403) return !again && await renew() ? post(what, body, true) : { ok: false, status: 403, error: "The office does not know this page any more. Please reload it." };
    const j = await r.json().catch(() => ({})); if (typeof j.error === "string") j.error = j.error.charAt(0).toUpperCase() + j.error.slice(1);
    return { ...j, ok: r.ok && j.ok !== false, status: r.status };
  } catch { return { ok: false, status: 0, error: "The office server is not answering." }; }
}
