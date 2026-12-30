// Tabla genérica de las vistas de la fase 2 (LAPS, BitLocker, salud, acciones masivas):
// filtro rápido, orden por columna, paginación y exportación.
import { call } from './api.js';
import { relDate, h, icon, chip, toast, errText, fmtDate, askPassword } from './dom.js';
import { S } from './state.js';
import { prefs } from './prefs.js';
import { rowSelection, keepFocus, sortAttrs } from './rowsel.js';

const PAGE = 200;

/**
 * Celda de una columna para una fila. Las columnas son
 * { id, label, mono?, get(row) -> string | {t, k?, tone?}, node?(row) -> Node }.
 */
export function cellOf(col, row) {
  const v = col.get(row);
  return v && typeof v === 'object' ? v : { t: v == null ? '' : String(v) };
}

/** Botón «Exportar» con el menú de formatos; `run(formato)` hace la exportación. */
export function exportButton(run) {
  return h('button', { class: 'btn', title: 'Exportar', 'aria-label': 'Exportar', 'aria-haspopup': 'menu', onclick: async e => {
    const btn = e.currentTarget, b = btn.getBoundingClientRect();
    const { showMenu } = await import('./ctxmenu.js');
    showMenu(b.left, b.bottom + 4, [['xlsx', 'Excel'], ['csv', 'CSV'], ['pdf', 'PDF']].map(([f, l]) => ({ label: `Exportar a ${l}`, icon: 'download', onclick: () => run(f) })), btn);
  } }, icon('download', 15), h('span', { class: 'lx' }, 'Exportar'), icon('chevd', 13));
}

/** Nuevo estado de tabla (guárdalo en el estado de la vista para que sobreviva al repintado). */
export const tableState = () => ({ quick: '', sort: null, page: 0, multi: new Set(), anchor: null, selected: null });

export function filteredRows(st, columns, rows) {
  const q = st.quick.trim().toLowerCase();
  let out = q ? rows.filter(r => columns.some(c => cellOf(c, r).t.toLowerCase().includes(q))) : [...rows];
  if (st.sort) {
    const c = columns.find(x => x.id === st.sort.id);
    if (c) out.sort((a, b) => {
      const x = cellOf(c, a), y = cellOf(c, b);
      const kx = x.k ?? x.t.toLowerCase(), ky = y.k ?? y.t.toLowerCase();
      return (kx < ky ? -1 : kx > ky ? 1 : 0) * st.sort.dir;
    });
  }
  return out;
}

/**
 * Pinta la tabla. Opciones: onOpen(row), rowClass(row), toolbar (nodos extra), exportTitle,
 * exportMeta, exportable (por defecto true), emptyText, note.
 * objects: { kind(row), name(row) } activa la selección múltiple y el menú contextual (filas con `dn`).
 */
export function dataTable(st, columns, rows, opts = {}) {
  const wrap = h('div', { class: 'dtable', style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
  const box = h('div', { class: 'card' });
  const pager = h('div', { class: 'pager' });
  const count = h('div', { class: 'small muted grow' });
  const selBox = h('div');
  const draw = () => keepFocus(st, box, drawInner);
  const drawInner = () => {
    const list = filteredRows(st, columns, rows);
    count.textContent = `${list.length}${list.length !== rows.length ? ` de ${rows.length}` : ''} resultado${list.length === 1 ? '' : 's'}${opts.countSuffix ? ' · ' + opts.countSuffix : ''}`;
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    st.page = Math.min(st.page, pages - 1);
    const slice = list.slice(st.page * PAGE, (st.page + 1) * PAGE);
    const th = c => h('th', { scope: 'col', ...sortAttrs(c.id, st.sort?.id === c.id ? st.sort.dir : 0), onclick: () => { st.sort = st.sort?.id === c.id ? { id: c.id, dir: -st.sort.dir } : { id: c.id, dir: 1 }; draw(); } },
      c.label, st.sort?.id === c.id ? h('span', { class: 'arr' }, st.sort.dir > 0 ? '▲' : '▼') : null);
    const td = (c, r) => {
      const cls = c.mono ? (c.mono === 'code' ? 'mono code' : 'mono') : null;
      if (c.node) return h('td', { class: cls }, c.node(r));
      const v = cellOf(c, r);
      return h('td', { class: cls, title: v.t || null }, v.tone ? chip(v.t, v.tone) : (c.rel && relDate(v.t)) || v.t);
    };
    const ob = opts.objects;
    let sel = null;
    if (ob) {
      if (!(st.multi instanceof Set)) st.multi = new Set();
      // La selección se conserva aunque el filtro oculte filas (ver rowsel.js).
      const byDn = new Map(list.map(r => [r.dn, r]));
      const allByDn = new Map(rows.filter(r => r.dn).map(r => [r.dn, r]));
      sel = rowSelection(st, {
        keys: () => slice.map(r => r.dn),
        inView: dn => byDn.has(dn),
        rowOf: dn => { const r = allByDn.get(dn); return r && { dn, name: ob.name(r), kind: ob.kind(r), inManaged: r.inManaged }; },
        open: dn => opts.onOpen?.(allByDn.get(dn)),
        redraw: draw,
      });
    }
    if (!list.length) {
      box.replaceChildren(h('div', { class: 'empty' }, rows.length ? 'Ningún resultado con ese filtro.' : (opts.emptyText || 'Sin resultados.')));
      pager.replaceChildren(); pager.hidden = true; selBox.replaceChildren(sel?.bar() || ''); return;
    }
    if (st.multi?.size) {
      const n = st.multi.size, shown = list.filter(r => st.multi.has(r.dn)).length;
      count.textContent += ` · ${n} seleccionado${n === 1 ? '' : 's'}${shown < n ? ` (${n - shown} no visible${n - shown === 1 ? '' : 's'})` : ''}`;
    }
    box.replaceChildren(h('div', { class: 'tbl-wrap' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, sel ? sel.headCell() : null, columns.map(th))),
      h('tbody', null, slice.map(r => sel
        ? (() => { const a = sel.attrs(r.dn); const extra = opts.rowClass?.(r); if (extra) a.class = [a.class, extra].filter(Boolean).join(' '); return h('tr', a, sel.checkCell(r.dn), columns.map(c => td(c, r))); })()
        : h('tr', {
          class: opts.rowClass?.(r) || null, tabindex: opts.onOpen ? 0 : null, style: opts.onOpen ? null : { cursor: 'default' },
          onclick: opts.onOpen ? () => opts.onOpen(r) : null,
          onkeydown: opts.onOpen ? e => { if (e.key === 'Enter') opts.onOpen(r); } : null,
        }, columns.map(c => td(c, r))))))));
    selBox.replaceChildren(sel?.bar() || '');
    pager.replaceChildren(h('span', null, opts.footer || ''),
      pages > 1 ? h('span', { class: 'row' },
        h('button', { class: 'btn sm', disabled: st.page === 0, onclick: () => { st.page--; draw(); } }, 'Anterior'),
        `Mostrando ${st.page * PAGE + 1}–${Math.min((st.page + 1) * PAGE, list.length)} de ${list.length}`,
        h('button', { class: 'btn sm', disabled: st.page >= pages - 1, onclick: () => { st.page++; draw(); } }, 'Siguiente')) : '');
    pager.hidden = !opts.footer && pages < 2;
  };
  const quick = h('input', { class: 'input quickf', placeholder: 'Filtrar en los resultados…', value: st.quick, 'aria-label': 'Filtrar en los resultados', style: { width: '220px' } });
  quick.addEventListener('input', () => { st.quick = quick.value; st.page = 0; draw(); });
  const exportable = opts.exportable !== false;
  const exp = fmt => exportRows(opts.exportTitle || 'Resultados', opts.exportMeta || [], columns.filter(c => !c.noExport), filteredRows(st, columns, rows), fmt);
  wrap.append(h('div', { class: 'toolbar' }, count, quick, ...(opts.toolbar || []),
    exportable ? exportButton(exp) : []));
  if (opts.note) wrap.append(opts.note);
  wrap.append(selBox, box, pager);
  draw();
  return wrap;
}

/**
 * Exporta filas. Con `secret` el archivo sale siempre como Excel cifrado con contraseña.
 */
export async function exportRows(title, meta, columns, rows, format, secret = false) {
  let password = null;
  if (secret) {
    password = await askPassword('Exportar con contraseñas',
      'El archivo contiene secretos: se guardará como Excel cifrado (AES-256). Excel pedirá esta contraseña al abrirlo. Compártela por otro canal.');
    if (!password) return;
    format = 'xlsx';
  }
  const table = {
    title,
    meta: [['Dominio', S.domain?.locator?.dnsDomain || ''], ...meta, ['Generado por', S.domain?.identity || ''], ['Fecha', fmtDate()], ['Filas', String(rows.length)]],
    headers: columns.map(c => c.label),
    rows: rows.map(r => columns.map(c => cellOf(c, r).t)),
    secret,
    ...pdfExtras(),
  };
  try {
    const stamp = new Date().toISOString().slice(0, 10);
    const path = await call('export_table', { table, format, fileName: `${title.replace(/ · /g, ' - ')} ${stamp}`, password });
    afterExport(path, secret);
  } catch (e) { toast(errText(e), true); }
}

/** Nombre del centro y organismo para el membrete o la portada del PDF institucional. */
export function pdfExtras() {
  const P = prefs();
  return { centre: P.centre || null, centreOrg: P.centreOrg || null };
}

/** Aviso tras exportar, con «Abrir» y «Abrir carpeta». Los PDF se abren solos (salvo que se quite en Ajustes); el resto, si así se eligió. */
export function afterExport(path, secret = false) {
  if (!path) return;
  const open = () => call('open_export', { path }).catch(e => toast(errText(e), true));
  const reveal = () => call('reveal_export', { path }).catch(e => toast(errText(e), true));
  const name = path.split(/[\\/]/).pop();
  const where = path.slice(0, path.length - name.length).replace(/[\\/]$/, '');
  toast(h('span', null, h('b', null, `Exportado${secret ? ' (cifrado)' : ''}: `), name, h('br'), h('span', { class: 'small' }, where)),
    { ms: 12000, actions: [{ label: 'Abrir', icon: 'expand', fn: open }, { label: 'Abrir carpeta', icon: 'ou', fn: reveal }] });
  if (/\.pdf$/i.test(name) ? S.cfg?.pdfOpen !== false : S.cfg?.exportOpen) open();
}

/** Ejecuta `fn` sobre cada elemento con como mucho `n` a la vez. */
export async function pool(items, n, fn, onProgress) {
  let i = 0, done = 0;
  const worker = async () => {
    while (i < items.length) {
      const k = i++;
      try { await fn(items[k], k); } catch { /* cada tarea gestiona su error */ }
      done++; onProgress?.(done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

/** Cabecera de una vista: título, explicación y controles a la derecha. */
export function viewHead(title, text, controls = [], { inline = false } = {}) {
  return h('div', { class: 'card vhead' + (inline ? ' inline' : ''), 'data-info': text, style: { padding: '14px 16px', display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' } },
    h('div', { style: { flex: '1 1 420px' } }, h('b', null, title), h('div', { class: 'small muted' }, text)),
    h('div', { class: 'row' }, ...controls));
}

/** Indicador numérico. Con `onclick` se puede pulsar; `on` lo marca como elegido. */
export function kpi(n, label, hint, tone, onclick, on) {
  return h(onclick ? 'button' : 'div', { class: 'kpi' + (on ? ' on' : ''), title: hint || null, 'aria-pressed': onclick ? String(!!on) : null, style: onclick ? null : { cursor: 'default' }, onclick },
    h('span', { class: 'n', style: tone ? { color: `var(--${tone})` } : null }, String(n)),
    h('span', { class: 'l' }, label), hint ? h('span', { class: 'small muted' }, hint) : null);
}
