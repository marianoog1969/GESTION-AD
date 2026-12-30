// Pantalla de arranque: logotipo, versión y en qué paso va la conexión. Está en index.html para verse al instante.
const t0 = Date.now();
/** Lo que está a la vista la pantalla de arranque. */
export const SPLASH_MS = 2000;
let gone = false;

export function splash(msg, pct, bad = false) {
  if (gone) return;
  const m = document.getElementById('sp-msg');
  if (m) { m.textContent = msg; m.classList.toggle('bad', bad); }
  if (pct != null) { const f = document.getElementById('sp-fill'); if (f) f.style.width = `${pct}%`; }
}

export function splashVersion(v, domain) {
  const el = document.getElementById('sp-ver');
  if (el) el.textContent = [`v${v}`, domain].filter(Boolean).join(' · ');
}

export function splashAuthor(lines) {
  const el = document.getElementById('sp-by');
  if (el) el.replaceChildren('Creado por', ...lines.flatMap(l => [document.createElement('br'), l]));
}

/** Quita la pantalla (respeta un mínimo para que no sea un parpadeo). */
export function hideSplash(delay = 0, onGone = null) {
  if (gone) return;
  gone = true;
  const wait = Math.max(delay, SPLASH_MS - (Date.now() - t0));
  setTimeout(() => {
    const s = document.getElementById('splash');
    if (!s) return;
    s.classList.add('out');
    setTimeout(() => { s.remove(); onGone?.(); }, 400);
  }, wait);
}
