// Acciones masivas desde un CSV: leer, comprobar línea a línea y aplicar.
import { call, listen } from './api.js';
import { h, icon, chip, toast, errText, spinner, askConfirm } from './dom.js';
import { S, changed, resetLists } from './state.js';
import { dataTable, tableState, exportRows, viewHead, kpi } from './table.js';
import { openDetail } from './detail.js';
import { targetOus } from './create.js';

const ACTIONS = [
  { type: 'unlock', label: 'Desbloquear cuentas', id: 'usuarios', cols: [] },
  { type: 'enable', label: 'Habilitar cuentas', id: 'usuarios o equipos', cols: [] },
  { type: 'disable', label: 'Deshabilitar cuentas', id: 'usuarios o equipos', cols: [] },
  { type: 'resetPassword', label: 'Restablecer contraseñas', id: 'usuarios', cols: ['Contraseña (opcional: si falta, se genera una)'] },
  { type: 'setFields', label: 'Cambiar campos', id: 'usuarios, equipos o grupos', cols: ['Una columna por campo con su nombre: Descripción, Cargo, Departamento, Teléfono, Correo, Oficina, Nombre para mostrar…', 'Las celdas vacías no se tocan'] },
  { type: 'addToGroup', label: 'Añadir a un grupo', id: 'usuarios, equipos o grupos', cols: [] },
  { type: 'removeFromGroup', label: 'Quitar de un grupo', id: 'usuarios, equipos o grupos', cols: [] },
  { type: 'createUsers', label: 'Crear usuarios', id: 'la cuenta nueva (sAMAccountName)', cols: ['Nombre, Apellidos (obligatorias)', 'Nombre para mostrar, Correo, Departamento, Cargo, Descripción (opcionales)', 'Contraseña (opcional: si falta, se genera una)'] },
  { type: 'createComputers', label: 'Crear equipos', id: 'el nombre del equipo (hasta 15 caracteres)', cols: ['Descripción (opcional)'] },
  { type: 'lapsRotate', label: 'Forzar cambio de contraseña LAPS', id: 'equipos', cols: [] },
];
const ACT = Object.fromEntries(ACTIONS.map(a => [a.type, a]));

const V = () => (S.bulk ||= {
  table: null, text: '', action: 'unlock', idColumn: 0, group: null, groupHits: null, parent: '', ous: null,
  mustChange: true, unlock: true, enabled: true,
  phase: 'edit', busy: false, error: null, progress: null, results: null, tbl: tableState(),
});

const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
function guessId(headers) {
  const names = ['samaccountname', 'cuenta', 'usuario', 'login', 'equipo', 'nombreequipo', 'dn', 'distinguishedname', 'nombre', 'name'];
  for (const n of names) { const i = headers.findIndex(x => norm(x) === n); if (i >= 0) return i; }
  return 0;
}

function reset(v) { v.phase = 'edit'; v.results = null; v.error = null; v.tbl = tableState(); }

function loaded(v, t) {
  if (!t) return;
  if (!t.headers.length || !t.rows.length) { toast('El CSV no tiene cabecera o está vacío', true); return; }
  v.table = t; v.idColumn = guessId(t.headers); reset(v); changed();
}

async function openFile(v) {
  try { loaded(v, await call('bulk_open_csv')); } catch (e) { toast(errText(e), true); }
}
async function parseText(v) {
  try { loaded(v, await call('bulk_parse_text', { text: v.text })); } catch (e) { toast(errText(e), true); }
}

function plan(v) {
  const a = { type: v.action };
  if (v.action === 'resetPassword') Object.assign(a, { mustChange: v.mustChange, unlock: v.unlock });
  if (v.action === 'addToGroup' || v.action === 'removeFromGroup') a.group = v.group?.dn || '';
  if (v.action === 'createUsers') Object.assign(a, { parent: v.parent, mustChange: v.mustChange, enabled: v.enabled });
  if (v.action === 'createComputers') a.parent = v.parent;
  return { action: a, idColumn: v.idColumn };
}

function missing(v) {
  if ((v.action === 'addToGroup' || v.action === 'removeFromGroup') && !v.group) return 'Elige el grupo';
  if ((v.action === 'createUsers' || v.action === 'createComputers') && !v.parent) return 'Elige la OU donde se crean';
  return null;
}

async function preview(v) {
  v.busy = true; v.error = null; changed();
  try { v.results = await call('bulk_preview', { table: v.table, plan: plan(v) }); v.phase = 'preview'; v.tbl = tableState(); }
  catch (e) { v.error = errText(e); }
  v.busy = false; changed();
}

async function run(v) {
  const n = v.results.filter(r => r.status === 'ok').length;
  if (!await askConfirm(`Se va a «${ACT[v.action].label.toLowerCase()}» en ${n} objeto${n === 1 ? '' : 's'}. Cada cambio queda en el registro. ¿Continuar?`, `Aplicar ${n}`)) return;
  v.busy = true; v.error = null; v.progress = { done: 0, total: v.table.rows.length }; changed();
  const stop = await listen('bulk-progress', ([done, total]) => { v.progress = { done, total }; changed(); });
  try {
    v.results = await call('bulk_run', { table: v.table, plan: plan(v) });
    v.phase = 'done'; v.tbl = tableState();
    resetLists();
  } catch (e) { v.error = errText(e); }
  stop?.();
  v.busy = false; v.progress = null; v.cancelling = false; changed();
}

const STATE = {
  preview: { ok: ['Se aplicará', 'ok'], skip: ['Sin cambios', 'neu'], error: ['Error', 'bad'] },
  done: { ok: ['Hecho', 'ok'], skip: ['Sin cambios', 'neu'], error: ['Error', 'bad'] },
};

function sourceCard(v) {
  const ta = h('textarea', { class: 'input mono', rows: 5, placeholder: 'cuenta;Descripción\njperez;Aula 2\nmgarcia;Aula 3', 'aria-label': 'Pegar CSV', style: { width: '100%', fontSize: '12px' } }, v.text);
  const readBtn = h('button', { class: 'btn', disabled: !v.text.trim(), onclick: () => parseText(v) }, 'Leer texto pegado');
  ta.addEventListener('input', () => { v.text = ta.value; readBtn.disabled = !v.text.trim(); });
  const t = v.table;
  return h('div', { class: 'card' }, h('h3', null, '1. Archivo'),
    h('div', { style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' } },
      h('div', { class: 'row' },
        h('button', { class: 'btn pri', onclick: () => openFile(v) }, icon('bulk', 14), 'Abrir CSV…'),
        h('span', { class: 'small muted' }, 'o pega el contenido aquí debajo (sirve copiar desde Excel). La primera línea es la cabecera; separador ; , o tabulador.')),
      ta,
      h('div', { class: 'row' }, readBtn,
        t ? h('span', { class: 'small' }, chip(`${t.rows.length} línea${t.rows.length === 1 ? '' : 's'}`, 'ok'), ' ', h('span', { class: 'muted' }, t.info || '')) : null),
      t ? h('div', { class: 'tbl-wrap', style: { maxHeight: '180px' } }, h('table', { class: 't' },
        h('thead', null, h('tr', null, t.headers.map((x, i) => h('th', { style: i === v.idColumn ? { color: 'var(--acc)' } : null }, x)))),
        h('tbody', null, t.rows.slice(0, 5).map(r => h('tr', { style: { cursor: 'default' } }, t.headers.map((_, i) => h('td', null, r[i] || ''))))))) : null));
}

function actionCard(v) {
  const t = v.table;
  const a = ACT[v.action];
  const onSel = (k, fn = x => x) => e => { v[k] = fn(e.target.value); reset(v); changed(); };
  const actSel = h('select', { class: 'select', 'aria-label': 'Acción', onchange: onSel('action') }, ACTIONS.map(x => h('option', { value: x.type }, x.label)));
  actSel.value = v.action;
  const idSel = h('select', { class: 'select', 'aria-label': 'Columna identificadora', onchange: onSel('idColumn', Number) }, t.headers.map((x, i) => h('option', { value: i }, x)));
  idSel.value = String(v.idColumn);
  const check = (k, label) => { const el = h('input', { type: 'checkbox', checked: v[k] }); el.addEventListener('change', () => { v[k] = el.checked; reset(v); changed(); }); return h('label', { class: 'check' }, el, label); };
  const extra = [];
  if (v.action === 'resetPassword') extra.push(check('mustChange', 'Deben cambiarla al iniciar sesión'), check('unlock', 'Desbloquear las que estén bloqueadas'));
  if (v.action === 'addToGroup' || v.action === 'removeFromGroup') extra.push(groupPicker(v));
  if (v.action === 'createUsers' || v.action === 'createComputers') extra.push(ouPicker(v));
  if (v.action === 'createUsers') extra.push(check('mustChange', 'Deben cambiar la contraseña al iniciar sesión'), check('enabled', 'Crear las cuentas habilitadas'));
  const lack = missing(v);
  return h('div', { class: 'card' }, h('h3', null, '2. Acción'),
    h('div', { style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' } },
      h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Qué hacer'), actSel, h('span', { class: 'small muted' }, 'Columna que identifica cada línea'), idSel),
      h('div', { class: 'small muted' }, `La columna identificadora lleva ${a.id}: cuenta (sAMAccountName), nombre del equipo, nombre o DN completo.`,
        a.cols.length ? h('ul', { style: { margin: '6px 0 0 18px' } }, a.cols.map(c => h('li', null, c))) : null),
      ...extra,
      h('div', { class: 'row' },
        h('button', { class: 'btn pri', disabled: v.busy || !!lack, onclick: () => preview(v) }, v.busy && v.phase === 'edit' ? spinner() : icon('check', 14), 'Comprobar sin cambiar nada'),
        lack ? h('span', { class: 'small muted' }, lack) : null)));
}

function groupPicker(v) {
  const q = h('input', { class: 'input', placeholder: 'Nombre del grupo', 'aria-label': 'Buscar grupo', style: { width: '240px' } });
  const find = async () => {
    try { v.groupHits = (await call('global_search', { text: q.value })).filter(x => x.kind === 'group'); if (!v.groupHits.length) toast('No hay grupos con ese nombre', true); changed(); }
    catch (e) { toast(errText(e), true); }
  };
  q.addEventListener('keydown', e => { if (e.key === 'Enter') find(); });
  const hits = v.groupHits || [];
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
    h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Grupo'), q, h('button', { class: 'btn', onclick: find }, 'Buscar'),
      v.group ? h('span', null, chip(v.group.name, v.group.inManaged ? 'ok' : 'warn'), v.group.inManaged ? '' : h('span', { class: 'small muted' }, ' fuera de tu ámbito: no se podrá modificar')) : null),
    hits.length ? h('div', { class: 'row', style: { gap: '6px' } }, hits.slice(0, 12).map(g =>
      h('button', { class: 'pill' + (v.group?.dn === g.dn ? ' on' : ''), title: g.dn, onclick: () => { v.group = g; reset(v); changed(); } }, g.name))) : null);
}

function ouPicker(v) {
  const cls = v.action === 'createUsers' ? 'user' : 'computer';
  if (!v.ous || v.ous.cls !== cls) {
    v.ous = { cls, list: null };
    targetOus(cls).then(list => { v.ous = { cls, list }; if (!list.some(o => o.dn === v.parent)) v.parent = list.find(o => o.can)?.dn || ''; changed(); })
      .catch(e => toast(errText(e), true));
  }
  if (!v.ous.list) return h('div', { class: 'row small muted' }, spinner(), 'Cargando OUs del ámbito…');
  const sel = h('select', { class: 'select', 'aria-label': 'OU donde se crean', onchange: e => { v.parent = e.target.value; reset(v); changed(); } },
    v.ous.list.map(o => h('option', { value: o.dn }, `${o.path}${o.can ? '' : ' (sin permiso de creación)'}`)));
  sel.value = v.parent;
  return h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Crear en'), sel);
}

function resultsCard(v) {
  const rs = v.results;
  const st = STATE[v.phase];
  const n = k => rs.filter(r => r.status === k).length;
  const pw = rs.filter(r => r.password);
  const cols = [
    { id: 'line', label: 'Línea', get: r => ({ t: String(r.line), k: String(r.line).padStart(6, '0') }) },
    { id: 'id', label: 'Identificador', mono: true, get: r => r.id },
    { id: 'name', label: 'Objeto', get: r => r.name },
    { id: 'st', label: 'Estado', get: r => ({ t: st[r.status][0], tone: st[r.status][1] }) },
    { id: 'msg', label: 'Detalle', get: r => r.message },
  ];
  const a = ACT[v.action];
  const meta = [['Acción', a.label], ['Archivo', v.table.info || '']];
  const title = v.phase === 'done' ? 'Resultado de la acción masiva' : 'Comprobación de la acción masiva';
  const wrap = h('div', { class: 'card' }, h('h3', null, v.phase === 'done' ? '3. Resultado' : '3. Comprobación'));
  const body = h('div', { style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px' } });
  body.append(h('div', { class: 'kpis' },
    kpi(n('ok'), v.phase === 'done' ? 'Hechas' : 'Se aplicarán', null, 'ok'),
    kpi(n('skip'), 'Sin cambios', 'ya estaban así o no aplica'),
    kpi(n('error'), 'Con error', null, n('error') ? 'bad' : null)));
  if (v.phase === 'preview') {
    body.append(h('div', { class: 'row' },
      h('button', { class: 'btn pri', disabled: v.busy || !n('ok'), onclick: () => run(v) }, icon('play', 14), `Aplicar ${n('ok')} cambio${n('ok') === 1 ? '' : 's'}`),
      h('button', { class: 'btn', disabled: v.busy, onclick: () => { reset(v); changed(); } }, 'Volver'),
      n('error') ? h('span', { class: 'small muted' }, 'Las líneas con error no se tocarán.') : null));
  } else {
    body.append(h('div', { class: 'row' },
      pw.length ? h('button', { class: 'btn pri', onclick: () => exportRows('Contraseñas generadas', meta,
        [{ id: 'id', label: 'Cuenta', get: r => r.id }, { id: 'name', label: 'Nombre', get: r => r.name }, { id: 'pw', label: 'Contraseña', get: r => r.password }], pw, 'xlsx', true) },
        icon('key', 14), `Guardar ${pw.length} contraseña${pw.length === 1 ? '' : 's'} (Excel cifrado)`) : null,
      h('button', { class: 'btn', onclick: () => { v.table = null; v.text = ''; reset(v); changed(); } }, 'Nueva acción masiva'),
      pw.length ? h('span', { class: 'small', style: { color: 'var(--warn)' } }, 'Las contraseñas generadas solo se pueden guardar ahora: no se muestran en pantalla ni quedan en el registro.') : null));
  }
  body.append(dataTable(v.tbl, cols, rs, { onOpen: r => r.dn && openDetail(r.dn), exportTitle: title, exportMeta: meta, footer: 'Pulsa una fila para abrir la ficha.' }));
  wrap.append(body);
  return wrap;
}

export function renderBulk() {
  const v = V();
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    viewHead('Acciones masivas', 'Aplica la misma acción a muchas cuentas o equipos desde un CSV. Primero se comprueba cada línea sin tocar nada; luego decides si aplicar. Solo se cambia lo que está dentro de tu ámbito.', []));
  if (v.busy && v.progress) {
    const p = v.progress, pct = p.total ? Math.round(p.done * 100 / p.total) : 0;
    wrap.append(h('div', { class: 'card', style: { padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' } },
      h('div', { class: 'row' }, spinner(), h('span', { class: 'grow' }, v.cancelling ? `Cancelando… ${p.done} de ${p.total}` : `Aplicando… ${p.done} de ${p.total}`),
        h('button', { class: 'btn', disabled: !!v.cancelling, onclick: () => { v.cancelling = true; call('cancel_running').catch(() => {}); changed(); } }, 'Cancelar')),
      h('div', { class: 'bar' }, h('span', { style: { width: `${pct}%` } })),
      h('div', { class: 'small muted' }, 'Cancelar termina la línea en curso y no aplica las demás (quedan como «Sin cambios»).')));
    return wrap;
  }
  if (v.phase !== 'done') wrap.append(sourceCard(v));
  if (v.table && v.phase !== 'done') wrap.append(actionCard(v));
  if (v.error) wrap.append(h('div', { class: 'err' }, v.error));
  if (v.results) wrap.append(resultsCard(v));
  return wrap;
}
