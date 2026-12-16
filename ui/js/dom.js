// Utilidades de interfaz. Todo el texto que viene de AD se inserta como texto, nunca como HTML.

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'html') el.append(v); // nodo ya construido
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  add(el, kids);
  return el;
}

function add(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else if (k instanceof Node) el.append(k);
    else el.append(document.createTextNode(String(k)));
  }
}

const SVG = 'http://www.w3.org/2000/svg';
export const ICONS = {
  user: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  computer: 'M3 4h18v12H3zM8 20h8M12 16v4',
  group: 'M12 3 2 8l10 5 10-5-10-5zM2 16l10 5 10-5M2 12l10 5 10-5',
  ou: 'M3 6h7l2 2h9v11H3z',
  query: 'M3 5h18l-7 8v6l-4 2v-8z',
  laps: 'M7 15a4 4 0 1 1 3.5-6h10.5v3h-2v3h-3v-3h-5.5A4 4 0 0 1 7 15z',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  health: 'M22 12h-4l-3 9L9 3l-3 9H2',
  bulk: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  log: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3',
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  columns: 'M3 4h18v16H3zM9 4v16M15 4v16',
  back: 'M19 12H5M12 19l-7-7 7-7',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  save: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8',
  cube: 'M12 3 3 7.5v9L12 21l9-4.5v-9L12 3zM3 7.5l9 4.5 9-4.5M12 12v9',
  refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
  play: 'M6 4l14 8-14 8z',
  check: 'M20 6 9 17l-5-5',
  eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeoff: 'M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  key: 'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4',
  unlock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 7.8-1',
  power: 'M18.4 6.6a9 9 0 1 1-12.8 0M12 2v10',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4M7 8h4',
};

export function icon(name, size = 16, stroke = 2) {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', stroke);
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', ICONS[name] || '');
  s.append(p);
  return s;
}

export function chip(text, tone = 'neu') {
  return h('span', { class: `chip ${tone}` }, text);
}

export function toast(msg, bad = false) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: bad ? 'alert' : 'status' }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), bad ? 7000 : 3500);
}

export function initials(name) {
  return (name || '?').split(/[\s.,_-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
}

export function errText(e) {
  return typeof e === 'string' ? e : (e?.message || JSON.stringify(e));
}

export function spinner() {
  return h('span', { class: 'spinner', role: 'status', 'aria-label': 'Cargando' });
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function fmtDate(d = new Date()) {
  return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Ventana modal propia (no depende de window.prompt). Devuelve el texto o null. */
export function askText(title, label, initial = '', placeholder = '') {
  return new Promise(resolve => {
    const input = h('input', { class: 'input', value: initial, placeholder, 'aria-label': label, style: { width: '100%' } });
    const done = v => { ov.remove(); resolve(v); };
    const ok = () => done(input.value.trim() || null);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') done(null); });
    const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) done(null); } },
      h('div', { class: 'card modal', role: 'dialog', 'aria-label': title },
        h('h2', { style: { fontSize: '17px' } }, title),
        h('label', { class: 'small muted' }, label), input,
        h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
          h('button', { class: 'btn ghost', onclick: () => done(null) }, 'Cancelar'),
          h('button', { class: 'btn pri', onclick: ok }, 'Aceptar'))));
    document.getElementById('app').append(ov);
    input.focus(); input.select();
  });
}

export function askConfirm(text, okLabel = 'Aceptar') {
  return new Promise(resolve => {
    const done = v => { ov.remove(); resolve(v); };
    const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) done(false); } },
      h('div', { class: 'card modal', role: 'alertdialog', 'aria-label': text },
        h('div', null, text),
        h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
          h('button', { class: 'btn ghost', onclick: () => done(false) }, 'Cancelar'),
          h('button', { class: 'btn pri', onclick: () => done(true) }, okLabel))));
    document.getElementById('app').append(ov);
    ov.querySelector('.btn.pri').focus();
  });
}

/** Pide una contraseña dos veces (para cifrar un archivo). Devuelve el texto o null. */
export function askPassword(title, text) {
  return new Promise(resolve => {
    const a = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Contraseña', style: { width: '100%' } });
    const b = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Repite la contraseña', style: { width: '100%' } });
    const msg = h('div', { class: 'small', style: { color: 'var(--bad)', minHeight: '16px' } });
    const done = v => { ov.remove(); resolve(v); };
    const ok = () => {
      if (a.value.length < 8) { msg.textContent = 'Usa al menos 8 caracteres.'; return; }
      if (a.value !== b.value) { msg.textContent = 'Las dos contraseñas no coinciden.'; return; }
      done(a.value);
    };
    for (const i of [a, b]) i.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') done(null); });
    const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) done(null); } },
      h('div', { class: 'card modal', role: 'dialog', 'aria-label': title },
        h('h2', { style: { fontSize: '17px' } }, title),
        h('div', { class: 'small muted' }, text),
        h('label', { class: 'small muted' }, 'Contraseña del archivo'), a,
        h('label', { class: 'small muted' }, 'Repítela'), b, msg,
        h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
          h('button', { class: 'btn ghost', onclick: () => done(null) }, 'Cancelar'),
          h('button', { class: 'btn pri', onclick: ok }, 'Exportar cifrado'))));
    document.getElementById('app').append(ov);
    a.focus();
  });
}

let clipTimer = null;
/** Copia un secreto y lo borra del portapapeles a los 30 segundos. */
export async function copySecret(text, what = 'Contraseña') {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copiada. Se borrará del portapapeles en 30 s.`);
    clearTimeout(clipTimer);
    clipTimer = setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), 30000);
  } catch { toast('No se pudo copiar al portapapeles', true); }
}

/** Secreto oculto con botones para mostrar y copiar. `value` ya revelado (o null si aún no). */
export function secretBox(value, { onReveal, label = 'Contraseña', big = false, shown = false } = {}) {
  shown = shown && value != null;
  const txt = h('span', { class: 'mono secret' + (big ? ' big' : '') }, shown ? value : '••••••••••••');
  const eye = h('button', { class: 'btn sm ghost', 'aria-label': `Mostrar ${label.toLowerCase()}`, title: 'Mostrar u ocultar' }, icon(shown ? 'eyeoff' : 'eye', 14));
  const cp = h('button', { class: 'btn sm ghost', 'aria-label': `Copiar ${label.toLowerCase()}`, title: 'Copiar' }, icon('copy', 14));
  const get = async () => { if (value == null && onReveal) value = await onReveal(); return value; };
  eye.addEventListener('click', async e => {
    e.stopPropagation();
    const v = await get(); if (v == null) return;
    shown = !shown; txt.textContent = shown ? v : '••••••••••••';
    eye.replaceChildren(icon(shown ? 'eyeoff' : 'eye', 14));
  });
  cp.addEventListener('click', async e => { e.stopPropagation(); const v = await get(); if (v != null) copySecret(v, label); });
  return h('span', { class: 'row', style: { gap: '2px', flexWrap: 'nowrap' } }, txt, eye, cp);
}
