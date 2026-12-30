// Limpieza de equipos obsoletos en dos pasos: 1) deshabilitar los inactivos; 2) más tarde, mover los
// deshabilitados a una OU de bajas. Cada paso confirma con la lista, muestra el progreso y se puede deshacer.
import { call } from './api.js';
import { h, icon, errText, spinner, toast } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { dataTable, tableState, viewHead } from './table.js';
import { openDetail } from './detail.js';
import { bulkAction, moveObjects } from './admin.js';
import { pickOu } from './oupicker.js';
import { prefs, setPref } from './prefs.js';

const V = () => (S.cleanup ||= {
  scope: { type: 'managed' }, days: null,
  s1: { rows: null, cols: [], loading: false, error: null, tbl: tableState() },
  s2: { rows: null, cols: [], loading: false, error: null, tbl: tableState() },
});

const under = (dn, base) => { const a = dn.toLowerCase(), b = base.toLowerCase(); return a === b || a.endsWith(',' + b); };
const bajas = () => prefs().bajasOu || null;

/** Paso 1: habilitados sin iniciar sesión en N días (y creados hace más de N días, para no tocar los recién creados). */
const spec1 = v => ({
  kind: 'computer', scope: v.scope, matchAll: true, rawFilter: null, post: null,
  columns: ['nombre', 'so', 'ultimo_inicio', 'creado', 'ou'],
  conditions: [
    { field: 'ultimo_inicio', op: 'olderThan', value: String(v.days) },
    { field: 'creado', op: 'olderThan', value: String(v.days) },
    { field: 'deshabilitada', op: 'isFalse', value: '' },
  ],
});

/** Paso 2: deshabilitados e inactivos que aún no están en la OU de bajas. */
const spec2 = v => ({
  kind: 'computer', scope: v.scope, matchAll: true, rawFilter: null, post: null,
  columns: ['nombre', 'so', 'ultimo_inicio', 'descripcion', 'ou'],
  conditions: [
    { field: 'ultimo_inicio', op: 'olderThan', value: String(v.days) },
    { field: 'deshabilitada', op: 'isTrue', value: '' },
  ],
});

async function load(v, which) {
  const s = v[which];
  s.loading = true; s.error = null; changed();
  try {
    const r = await call('run_query', { spec: which === 's1' ? spec1(v) : spec2(v) });
    let rows = r.rows;
    const b = bajas();
    if (which === 's2' && b) rows = rows.filter(x => !under(x.dn, b.dn));
    s.cols = r.columns; s.rows = rows;
    // Todo marcado al cargar: se desmarca lo que no se quiera tocar.
    s.tbl = tableState();
    for (const x of rows) if (x.inManaged) s.tbl.multi.add(x.dn);
  } catch (e) { s.error = errText(e); s.rows = null; }
  s.loading = false; changed();
}

const loadAll = v => Promise.all([load(v, 's1'), load(v, 's2')]);

const itemsOf = s => (s.rows || []).filter(r => s.tbl.multi.has(r.dn) && r.inManaged).map(r => ({ dn: r.dn, name: r.cells[0]?.t || r.dn, kind: 'computer', inManaged: true }));

function stepCard(v, which, title, text, action) {
  const s = v[which];
  const body = h('div', { style: { padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: '10px' } });
  if (s.loading) body.append(h('div', { class: 'empty' }, spinner(), ' Buscando equipos…'));
  else if (s.error) body.append(h('div', { class: 'err' }, s.error));
  else if (s.rows) {
    const columns = s.cols.map((c, i) => ({ id: c.id, label: c.label, mono: c.mono, rel: true, get: r => r.cells[i] }));
    body.append(dataTable(s.tbl, columns, s.rows, {
      objects: { name: r => r.cells[0]?.t || r.dn, kind: () => 'computer' },
      onOpen: r => openDetail(r.dn),
      emptyText: which === 's1' ? `Ningún equipo habilitado lleva más de ${v.days} días sin iniciar sesión.` : 'No hay equipos deshabilitados pendientes de mover.',
      exportTitle: title, exportable: true,
    }));
  }
  const n = (s.rows || []).filter(r => r.inManaged).length;
  return h('div', { class: 'card' },
    h('div', { class: 'row', style: { padding: '14px 16px', alignItems: 'flex-start' } },
      h('div', { class: 'grow' }, h('h3', { style: { padding: 0, border: 0 } }, title), h('div', { class: 'small muted', style: { marginTop: '4px' } }, text)),
      action(n)),
    body);
}

export function renderCleanup() {
  const v = V();
  if (v.days == null) v.days = S.cfg?.inactiveDays || 90;
  if (!v.s1.rows && !v.s1.loading && !v.s1.error && S.domain) loadAll(v);
  const scopeSel = h('select', { class: 'select', 'aria-label': 'Ámbito', onchange: e => { v.scope = { type: e.target.value }; loadAll(v); } },
    h('option', { value: 'managed' }, `Mi ámbito (${scopeName()})`), h('option', { value: 'domain' }, 'Todo el dominio'));
  scopeSel.value = v.scope.type;
  const days = h('input', { class: 'input', type: 'number', min: 30, max: 3650, value: v.days, 'aria-label': 'Días sin iniciar sesión', style: { width: '90px' } });
  days.addEventListener('change', () => { const d = Math.max(30, Math.min(3650, parseInt(days.value, 10) || 90)); v.days = d; loadAll(v); });
  const b = bajas();

  const disableBtn = n => h('button', { class: 'btn pri', disabled: !n, onclick: async () => {
    const items = itemsOf(v.s1);
    if (!items.length) return toast('Marca al menos un equipo', true);
    await bulkAction(items, 'disable');
    loadAll(v);
  } }, icon('power', 14), 'Deshabilitar los marcados');

  const chooseOu = async () => {
    const o = await pickOu('OU de bajas: aquí se mueven los equipos deshabilitados');
    if (!o) return null;
    setPref('bajasOu', { dn: o.dn, name: o.name });
    toast(`OU de bajas: ${o.name}`);
    loadAll(v);
    return o;
  };
  const moveBtn = n => h('div', { class: 'row' },
    h('button', { class: 'btn', title: b ? b.dn : null, onclick: chooseOu }, icon('ou', 14), b ? `OU de bajas: ${b.name}` : 'Elegir OU de bajas…'),
    h('button', { class: 'btn pri', disabled: !n, onclick: async () => {
      const ou = bajas() || await chooseOu();
      if (!ou) return;
      const items = itemsOf(v.s2);
      if (!items.length) return toast('Marca al menos un equipo', true);
      await moveObjects(items, ou);
      loadAll(v);
    } }, icon('move', 14), 'Mover los marcados'));

  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    viewHead('Limpieza de equipos', 'Equipos que llevan mucho tiempo sin iniciar sesión. Primero se deshabilitan; si nadie los echa en falta, se mueven a la OU de bajas. Cada paso pide confirmación con la lista y se puede deshacer desde el aviso.',
      [h('span', { class: 'small muted' }, 'Sin iniciar sesión más de'), days, h('span', { class: 'small muted' }, 'días'), h('span', { class: 'small muted' }, 'Ámbito'), scopeSel,
        h('button', { class: 'btn', onclick: () => loadAll(v) }, icon('refresh', 14), 'Actualizar')]),
    h('div', { class: 'note' }, 'El último inicio es el dato replicado (puede ir hasta 14 días por detrás). Los equipos creados hace menos de esos días no aparecen. Desmarca los que no quieras tocar.'),
    stepCard(v, 's1', '1. Deshabilitar los inactivos', `Equipos habilitados sin iniciar sesión en más de ${v.days} días.`, disableBtn),
    stepCard(v, 's2', '2. Mover los deshabilitados a la OU de bajas', b ? `Equipos deshabilitados e inactivos que aún no están en «${b.name}».` : 'Equipos deshabilitados e inactivos. Elige antes la OU de bajas (se recuerda para la próxima vez).', moveBtn));
}
