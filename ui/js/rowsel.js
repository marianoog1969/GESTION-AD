// Selección de filas compartida por los listados: clic, Ctrl+clic, Mayús+clic, casillas, teclado y menú contextual.
import { h, icon, toast } from './dom.js';
import { objectMenu, selectionMenu, selectionItems, anchorPoint } from './ctxmenu.js';
import { startDrag, endDrag } from './dnd.js';

/** Asegura los campos de selección en el estado de una tabla. */
export function selState(st) {
  if (!(st.multi instanceof Set)) st.multi = new Set();
  if (!(st.selInfo instanceof Map)) st.selInfo = new Map();
  return st;
}

/**
 * Prepara los manejadores de una tabla.
 * ctx: {
 *   keys(): claves (DN) de las filas visibles, en orden,
 *   inView(key): true si la fila pasa los filtros actuales (aunque esté en otra página),
 *   rowOf(key): { dn, name, kind, inManaged } de una fila de los resultados actuales,
 *   rawOf(key): datos completos de la fila (opcional; se guardan para exportar la selección),
 *   kind: tipo de objeto común (para el menú de selección) o null,
 *   open(key): abrir la ficha,
 *   redraw(): repintar la tabla,
 *   extraMenu(rows): entradas extra del menú de selección,
 * }
 */
export function rowSelection(st, ctx) {
  selState(st);
  // La selección se conserva al cambiar de filtro o de consulta: de cada fila elegida se guarda
  // lo necesario (nombre, tipo, si es administrable…) para poder actuar sobre ella aunque ya no se vea.
  for (const k of st.multi) { const r = ctx.rowOf(k); if (r) st.selInfo.set(k, { ...r, raw: ctx.rawOf?.(k) ?? st.selInfo.get(k)?.raw }); }
  for (const k of [...st.selInfo.keys()]) if (!st.multi.has(k)) st.selInfo.delete(k);
  const rowOf = k => ctx.rowOf(k) || st.selInfo.get(k) || null;
  const inView = k => (ctx.inView ? ctx.inView(k) : !!ctx.rowOf(k));
  const hiddenKeys = () => [...st.multi].filter(k => !inView(k));
  /** Vacía la selección; si había elementos ocultos por el filtro, ofrece deshacerlo. */
  const clearAll = () => {
    const before = new Map([...st.multi].map(k => [k, st.selInfo.get(k) || rowOf(k)]));
    const hidden = hiddenKeys().length;
    st.multi.clear();
    ctx.redraw();
    if (hidden) toast(`Selección vaciada (${before.size}, ${hidden} no se veían con el filtro)`, { ms: 6000, action: { label: 'Deshacer', fn: () => {
      for (const [k, info] of before) { st.multi.add(k); if (info) st.selInfo.set(k, info); }
      ctx.redraw();
    } } });
  };
  const redrawFocus = key => { st.focusKey = key; ctx.redraw(); };
  const range = (a, b) => {
    const ks = ctx.keys();
    let i = ks.indexOf(a), j = ks.indexOf(b);
    if (i < 0) i = j;
    if (i > j) [i, j] = [j, i];
    return ks.slice(i, j + 1);
  };
  const toggle = key => { if (st.multi.has(key)) st.multi.delete(key); else st.multi.add(key); st.anchor = key; };
  const menuAt = (x, y, key, from) => {
    if (st.multi.size > 1 && st.multi.has(key)) {
      const rows = [...st.multi].map(rowOf).filter(Boolean);
      const kinds = new Set(rows.map(r => r.kind));
      selectionMenu(x, y, rows, kinds.size === 1 ? [...kinds][0] : null, ctx.extraMenu?.(rows) || [], from);
    } else objectMenu(x, y, key, from);
  };

  /** Filas que se arrastran: la selección si la fila está en ella; si no, solo esa fila. */
  const dragItems = key => (st.multi.has(key) ? [...st.multi] : [key]).map(rowOf).filter(Boolean);

  const attrs = key => ({
    'data-dn': key,
    tabindex: 0,
    draggable: 'true',
    ondragstart: e => startDrag(e, dragItems(key)),
    ondragend: endDrag,
    'aria-selected': st.multi.has(key) ? 'true' : 'false',
    class: [st.multi.has(key) ? 'msel' : null, st.selected === key ? 'sel' : null].filter(Boolean).join(' ') || null,
    onclick: e => {
      if (e.target.closest('input,button,a')) return;
      if (e.detail > 1) return;
      if (e.ctrlKey || e.metaKey) { toggle(key); ctx.redraw(); return; }
      if (e.shiftKey && st.anchor) { e.preventDefault(); getSelection()?.removeAllRanges(); for (const k of range(st.anchor, key)) st.multi.add(k); ctx.redraw(); return; }
      // Un clic normal deja solo esa fila, salvo que haya elegidas que el filtro oculta: esas no se pierden.
      if (!hiddenKeys().length) st.multi.clear();
      st.anchor = key; st.selected = key;
      // En una celda editable se espera un poco por si es un doble clic (editar).
      clearTimeout(st.clickTimer);
      if (e.target.closest('td.editable')) st.clickTimer = setTimeout(() => ctx.open(key), 260);
      else ctx.open(key);
    },
    onauxclick: e => {
      if (e.button !== 1) return;
      e.preventDefault();
      import('./tabs.js').then(m => m.openInNewTab(key));
    },
    onmousedown: e => { if (e.button === 1) e.preventDefault(); },
    oncontextmenu: e => {
      e.preventDefault();
      if (!st.multi.has(key)) { if (!hiddenKeys().length) st.multi.clear(); st.selected = key; st.anchor = key; ctx.redraw(); }
      menuAt(e.clientX, e.clientY, key, e.currentTarget);
    },
    onkeydown: e => {
      const tr = e.currentTarget, tbody = tr.parentElement;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = e.key === 'ArrowDown' ? tr.nextElementSibling : tr.previousElementSibling;
        if (!next) return;
        const nk = next.dataset.dn;
        if (e.shiftKey) { st.multi.add(key); st.multi.add(nk); st.anchor ||= key; redrawFocus(nk); }
        else next.focus();
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        (e.key === 'Home' ? tbody.firstElementChild : tbody.lastElementChild)?.focus();
      } else if (e.key === 'F2' && ctx.edit) {
        e.preventDefault(); ctx.edit(key, tr);
      } else if (e.key === 'Enter') {
        e.preventDefault(); if (!hiddenKeys().length) st.multi.clear(); st.selected = key; ctx.open(key);
      } else if (e.key === ' ') {
        e.preventDefault(); toggle(key); redrawFocus(key);
      } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        if (!st.multi.has(key)) { if (!hiddenKeys().length) st.multi.clear(); st.selected = key; }
        const [x, y] = anchorPoint(tr);
        menuAt(x, y, key, tr);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault(); for (const k of ctx.keys()) st.multi.add(k); redrawFocus(key);
      } else if (e.key === 'Escape' && st.multi.size) {
        e.preventDefault(); e.stopPropagation(); st.focusKey = key; clearAll();
      }
    },
  });

  const checkCell = key => h('td', { class: 'ck' }, h('input', {
    type: 'checkbox', checked: st.multi.has(key), 'aria-label': 'Seleccionar fila', tabindex: -1,
    onclick: e => { e.stopPropagation(); if (e.shiftKey && st.anchor) { for (const k of range(st.anchor, key)) st.multi.add(k); } else toggle(key); ctx.redraw(); },
  }));

  const headCell = () => {
    const ks = ctx.keys();
    const n = ks.filter(k => st.multi.has(k)).length;
    // Solo afecta a las filas visibles: lo elegido con otros filtros se mantiene.
    const cb = h('input', { type: 'checkbox', checked: n > 0 && n === ks.length, 'aria-label': 'Seleccionar todas las filas visibles',
      onclick: e => { e.stopPropagation(); if (n === ks.length) ks.forEach(k => st.multi.delete(k)); else ks.forEach(k => st.multi.add(k)); ctx.redraw(); } });
    cb.indeterminate = n > 0 && n < ks.length;
    return h('th', { class: 'ck', scope: 'col', style: { cursor: 'default' } }, cb);
  };

  /**
   * Barra flotante abajo con las acciones más usadas sobre la selección (o null si no hay selección).
   * «Más» abre el menú completo; Esc o ✕ quita la selección. Si hay elegidas que el filtro actual
   * no muestra, lo dice y «Ver» abre la lista completa para revisarla o quitar elementos.
   */
  const bar = () => {
    if (!st.multi.size) return null;
    const rows = [...st.multi].map(rowOf).filter(Boolean);
    const hidden = hiddenKeys().length;
    const kinds = new Set(rows.map(r => r.kind));
    const kind = kinds.size === 1 ? [...kinds][0] : null;
    const items = selectionItems(rows, kind, ctx.extraMenu?.(rows) || []);
    const quick = items.filter(i => i && i.quick).sort((a, b) => (a.icon === 'trash') - (b.icon === 'trash'));
    const more = h('button', { class: 'fb more', onclick: e => {
      const r = e.currentTarget.getBoundingClientRect();
      selectionMenu(r.left, r.top - 8, rows, kind, ctx.extraMenu?.(rows) || [], e.currentTarget);
    } }, 'Más', icon('chevd', 14));
    return h('div', { class: 'selbar float', role: 'region', 'aria-label': 'Selección' },
      h('span', { class: 'fcount' }, String(rows.length)),
      h('span', { class: 'flabel ft' }, `seleccionado${rows.length === 1 ? '' : 's'}`),
      hidden ? h('span', { class: 'fhid', title: 'Elegidos con otro filtro o consulta: siguen en la selección y las acciones también se les aplican' }, `${hidden} no visible${hidden === 1 ? '' : 's'}`) : null,
      h('button', { class: 'fb', title: 'Ver todos los elementos seleccionados', onclick: () => showSelection() }, icon('eye', 15), h('span', { class: 'ft' }, 'Ver')),
      h('span', { class: 'fsep' }),
      quick.map(i => h('button', { class: 'fb' + (i.danger ? ' danger' : ''), disabled: i.disabled, title: i.label, onclick: () => i.onclick() }, icon(i.icon, 15), h('span', { class: 'ft' }, i.quick))),
      more,
      h('button', { class: 'fb x', title: 'Quitar selección (Esc)', 'aria-label': 'Quitar selección', onclick: () => clearAll() }, icon('x', 15)));
  };

  /** Ventana con todo lo seleccionado (también lo que el filtro oculta): quitar uno a uno o vaciar. */
  const showSelection = () => {
    const list = h('div', { class: 'clist', role: 'list' });
    const title = h('h2', { style: { fontSize: '17px' } });
    const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); ctx.redraw(); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const fill = () => {
      const keys = [...st.multi];
      title.textContent = `Selección: ${keys.length} elemento${keys.length === 1 ? '' : 's'}`;
      const ordered = [...keys.filter(inView), ...keys.filter(k => !inView(k))];
      list.replaceChildren(...(ordered.length ? ordered.map((k, i) => {
        const r = rowOf(k);
        return h('div', { role: 'listitem' }, h('span', { class: 'muted small' }, `${i + 1}.`),
          h('span', { class: 'grow', title: k }, r?.name || k),
          inView(k) ? null : h('span', { class: 'small muted' }, 'oculto por el filtro'),
          h('button', { class: 'iconbtn sm', title: 'Quitar de la selección', 'aria-label': `Quitar ${r?.name || k} de la selección`,
            onclick: () => { st.multi.delete(k); st.selInfo.delete(k); fill(); } }, icon('x', 14)));
      }) : [h('div', { class: 'small muted' }, 'No queda nada seleccionado.')]));
    };
    const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) close(); } },
      h('div', { class: 'card modal', role: 'dialog', 'aria-label': 'Selección', style: { width: '560px' } },
        title,
        h('div', { class: 'small muted' }, 'Lo que eliges se mantiene aunque cambies el filtro o la consulta. Las acciones de la barra se aplican a todos.'),
        list,
        h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
          h('button', { class: 'btn ghost', onclick: () => { close(); clearAll(); } }, 'Vaciar selección'),
          h('button', { class: 'btn pri', onclick: close }, 'Cerrar'))));
    fill();
    document.addEventListener('keydown', onKey, true);
    document.getElementById('app').append(ov);
  };

  return { attrs, checkCell, headCell, bar, rowOf, showSelection };
}

/** Tras repintar: devuelve el foco a la fila que lo tenía (o a la pedida en st.focusKey). */
export function keepFocus(st, box, fn) {
  const act = document.activeElement;
  const col = box.contains(act) ? act?.dataset?.sort : null;
  const had = st.focusKey || (box.contains(document.activeElement) ? document.activeElement?.dataset?.dn : null);
  fn();
  st.focusKey = null;
  if (col) box.querySelector(`th[data-sort="${CSS.escape(col)}"]`)?.focus({ preventScroll: true });
  else if (had) box.querySelector(`tr[data-dn="${CSS.escape(had)}"]`)?.focus({ preventScroll: false });
}

/** Atributos de una cabecera que ordena: también con el teclado (Intro o espacio) y con el sentido anunciado. */
export const sortAttrs = (id, dir) => ({
  tabindex: 0, 'data-sort': id, 'aria-sort': dir ? (dir > 0 ? 'ascending' : 'descending') : 'none',
  onkeydown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click(); } },
});
