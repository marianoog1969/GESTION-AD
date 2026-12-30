// Utilidades de interfaz. Todo el texto que viene de AD se inserta como texto, nunca como HTML.

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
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
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  key: 'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4',
  unlock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 7.8-1',
  power: 'M18.4 6.6a9 9 0 1 1-12.8 0M12 2v10',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4M7 8h4',
  home: 'M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  undo: 'M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8',
  chev: 'M9 6l6 6-6 6',
  chevd: 'M6 9l6 6 6-6',
  panel: 'M3 4h18v16H3zM15 4v16',
  expand: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  x: 'M18 6 6 18M6 6l12 12',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  move: 'M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20',
  compare: 'M12 3v18M5 7h4M5 12h4M5 17h4M15 7h4M15 12h4M15 17h4',
  tab: 'M3 7h18v13H3zM3 7V4h7v3',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  plus: 'M12 5v14M5 12h14',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 11v5M12 8h.01',
  keyboard: 'M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10',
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

/**
 * Aviso en la esquina. `opts` puede ser `true` (error) o un objeto:
 * { bad, undo: async () => {}, undoLabel, action: { label, fn }, ms }.
 * Con `undo` aparece el botón «Deshacer» (también Ctrl+Z mientras el aviso está visible).
 */
let undoStack = [];
export function toast(msg, opts = {}) {
  if (typeof opts === 'boolean') opts = { bad: opts };
  const { bad = false, undo = null, undoLabel = 'Deshacer', action = null } = opts;
  const actions = [...(action ? [action] : []), ...(opts.actions || [])];
  const ms = opts.ms || (bad ? 9000 : undo ? 10000 : 4000);
  const box = document.getElementById('toasts');
  while (box.children.length >= 4) box.firstChild.remove();
  const bar = h('span', { class: 'tbar', style: { animationDuration: `${ms}ms` } });
  let timer = null, left = ms, started = Date.now();
  const entry = undo ? { run: () => doUndo() } : null;
  const close = () => { clearTimeout(timer); t.remove(); if (entry) undoStack = undoStack.filter(x => x !== entry); };
  const doUndo = async () => {
    close();
    try { await undo(); toast('Cambio deshecho'); }
    catch (e) { toast(`No se pudo deshacer: ${errText(e)}`, true); }
  };
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: bad ? 'alert' : 'status' },
    h('span', { class: 'ti' }, icon(bad ? 'alert' : 'check', 16, 2.2)),
    h('span', { class: 'tm' }, msg),
    undo ? h('button', { class: 'tb', onclick: doUndo, title: 'Ctrl+Z' }, icon('undo', 14), undoLabel) : null,
    ...actions.map(a => h('button', { class: 'tb', onclick: () => { close(); a.fn(); } }, a.icon ? icon(a.icon, 14) : null, a.label)),
    h('button', { class: 'tx', 'aria-label': 'Cerrar aviso', onclick: close }, '×'),
    bar);
  const arm = () => { started = Date.now(); timer = setTimeout(close, left); bar.style.animationPlayState = 'running'; };
  t.addEventListener('mouseenter', () => { clearTimeout(timer); left -= Date.now() - started; bar.style.animationPlayState = 'paused'; });
  t.addEventListener('mouseleave', arm);
  box.append(t);
  if (entry) undoStack.push(entry);
  arm();
}

/** Deshace la última acción cuyo aviso sigue visible. Devuelve false si no hay ninguna. */
export function undoLast() {
  const e = undoStack.pop();
  if (!e) return false;
  e.run();
  return true;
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

/** «hoy, 9:15», «ayer», «hace 5 días»… para una fecha pasada en el formato de fmtDate; null si no lo es. */
export function relDate(text) {
  const m = /^(\d\d)\/(\d\d)\/(\d{4}), (\d{1,2}:\d\d)$/.exec(text || '');
  if (!m) return null;
  const now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(+m[3], m[2] - 1, +m[1])) / 86400000);
  if (days < 0) return null;
  if (days === 0) return `hoy, ${m[4]}`;
  if (days === 1) return 'ayer';
  if (days < 60) return `hace ${days} días`;
  if (days < 730) return `hace ${Math.round(days / 30.4)} meses`;
  return `hace ${Math.floor(days / 365.25)} años`;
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

/**
 * Confirmación con resumen: «Vas a deshabilitar 12 usuarios» y la lista de afectados.
 * `items`: nombres (o { name, detail }). Devuelve true si se acepta.
 */
export function confirmList({ title, text = null, items, okLabel, danger = false, note = null, typeToConfirm = null }) {
  return new Promise(resolve => {
    const done = v => { ov.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } };
    const max = 300;
    const rows = items.slice(0, max).map(x => typeof x === 'string' ? { name: x } : x);
    const okBtn = h('button', { class: 'btn pri' + (danger ? ' danger' : ''), disabled: !!typeToConfirm, onclick: () => done(true) }, okLabel);
    const typed = typeToConfirm ? h('input', { class: 'input mono', autocomplete: 'off', spellcheck: 'false', 'aria-label': `Escribe ${typeToConfirm} para confirmar`,
      oninput: e => { okBtn.disabled = e.target.value.trim().toUpperCase() !== typeToConfirm.toUpperCase(); },
      onkeydown: e => { if (e.key === 'Enter' && !okBtn.disabled) { e.preventDefault(); done(true); } } }) : null;
    const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) done(false); } },
      h('div', { class: 'card modal', role: 'alertdialog', 'aria-label': title, style: { width: '560px' } },
        h('h2', { style: { fontSize: '17px' } }, title),
        text ? h('div', null, text) : null,
        h('div', { class: 'clist', role: 'list' }, rows.map((x, i) => h('div', { role: 'listitem' }, h('span', { class: 'muted small' }, `${i + 1}.`), h('span', { class: 'grow' }, x.name), x.detail ? h('span', { class: 'small muted' }, x.detail) : null)),
          items.length > max ? h('div', { class: 'small muted' }, `… y ${items.length - max} más`) : null),
        note ? h('div', { class: 'small muted' }, note) : null,
        typeToConfirm ? h('label', { class: 'typeok' }, h('span', { class: 'small' }, 'Para confirmar, escribe ', h('b', { class: 'mono' }, typeToConfirm)), typed) : null,
        h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
          h('button', { class: 'btn ghost', onclick: () => done(false) }, 'Cancelar'),
          okBtn)));
    document.addEventListener('keydown', onKey, true);
    document.getElementById('app').append(ov);
    (typeToConfirm ? typed : okBtn).focus();
  });
}

/**
 * Ventana de progreso con «Cancelar». Se muestra al cabo de 400 ms (las operaciones cortas no parpadean).
 * Devuelve { step(hechos, total, texto), cancelled, close() }. `onCancel` se llama al pulsar Cancelar.
 */
export function progressDialog(title, { total = 0, unit = '', onCancel = null } = {}) {
  const fill = h('span', { style: { width: '0%' } });
  const label = h('div', { class: 'small' }, 'Empezando…');
  const cancelBtn = h('button', { class: 'btn' }, 'Cancelar');
  const st = { cancelled: false, done: 0, total };
  const ov = h('div', { class: 'overlay' },
    h('div', { class: 'card modal', role: 'dialog', 'aria-label': title, style: { width: '460px' } },
      h('h2', { style: { fontSize: '16px', display: 'flex', alignItems: 'center', gap: '8px' } }, spinner(), title),
      h('div', { class: 'bar' }, fill), label,
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, cancelBtn)));
  cancelBtn.addEventListener('click', () => {
    if (st.cancelled) return;
    st.cancelled = true; cancelBtn.disabled = true; label.textContent = 'Cancelando: se termina lo que está en curso y no se empieza nada más…';
    onCancel?.();
  });
  const timer = setTimeout(() => { document.getElementById('app')?.append(ov); cancelBtn.focus(); }, 400);
  return {
    get cancelled() { return st.cancelled; },
    step(done, t = st.total, text = null) {
      st.done = done; st.total = t;
      fill.style.width = `${t ? Math.round(done * 100 / t) : 0}%`;
      if (!st.cancelled) label.textContent = text || (t ? `${done} de ${t}${unit ? ' ' + unit : ''}` : 'Empezando…');
    },
    close() { clearTimeout(timer); ov.remove(); },
  };
}
