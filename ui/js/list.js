// Listados: consultas rápidas, constructor de filtros, tabla y exportación.
import { call, listen } from './api.js';
import { afterExport, pdfExtras } from './table.js';
import { h, icon, chip, toast, errText, spinner, fmtDate, askText, progressDialog, initials } from './dom.js';
import { S, KINDS, listState, visibleColumns, changed, extraOus, scopeName } from './state.js';
import { pickOu } from './oupicker.js';
import { openDetail } from './detail.js';
import { createButton } from './create.js';
import { rowSelection, keepFocus } from './rowsel.js';
import { colWidth, setColWidth, resetColWidths, saveView, views } from './prefs.js';
import { setFieldInline } from './admin.js';
import { showMenu } from './ctxmenu.js';

// Columnas que se pueden editar con doble clic (o F2) en la tabla: id de columna → atributo de AD.
const EDIT = {
  user: { correo: 'mail', departamento: 'department', cargo: 'title', empresa: 'company', oficina: 'physicalDeliveryOfficeName', telefono: 'telephoneNumber', movil: 'mobile', empleado: 'employeeID', descripcion: 'description' },
  computer: { descripcion: 'description', ubicacion: 'location' },
  group: { descripcion: 'description', correo: 'mail' },
};

const PAGE = 200;

const OPS = {
  text: [['contains', 'contiene'], ['equals', 'es'], ['notEquals', 'no es'], ['startsWith', 'empieza por'], ['endsWith', 'termina en'], ['present', 'tiene valor'], ['absent', 'está vacío']],
  fileTime: [['olderThan', 'hace más de (días)'], ['newerThan', 'hace menos de (días)'], ['present', 'tiene fecha'], ['absent', 'nunca / vacío']],
  genTime: [['newerThan', 'hace menos de (días)'], ['olderThan', 'hace más de (días)']],
  uacFlag: [['isTrue', 'sí'], ['isFalse', 'no']],
  memberOf: [['memberOfNested', 'es miembro (incluye anidados)'], ['memberOf', 'es miembro directo'], ['notEquals', 'no es miembro']],
  hasMembers: [['isTrue', 'sí'], ['isFalse', 'no']],
  groupSecurity: [['isTrue', 'sí'], ['isFalse', 'no']],
};
const NO_VALUE = new Set(['present', 'absent', 'isTrue', 'isFalse']);

function fieldDef(kind, id) { return S.catalogs[kind]?.fields.find(f => f.id === id); }

function condText(kind, c) {
  const f = fieldDef(kind, c.field);
  const op = (OPS[f?.kind.type] || []).find(o => o[0] === c.op)?.[1] || c.op;
  let v = c.value;
  if (f?.kind.type === 'memberOf') v = (v.match(/^CN=((?:\\,|[^,])+)/i)?.[1] || v).replace(/\\,/g, ',');
  return [f?.label || c.field, ' ', op, NO_VALUE.has(c.op) ? null : h('b', null, ' ', v)];
}

function presetsFor(kind) {
  const prefix = { user: 'u_', computer: 'c_', group: 'g_' }[kind];
  return prefix ? S.predefined.filter(p => p.id.startsWith(prefix)) : [];
}

export function runPreset(kind, preset) {
  const ls = listState(kind);
  if (preset) {
    const keepScope = ls.spec.scope;
    ls.spec = JSON.parse(JSON.stringify(preset.spec));
    ls.spec.scope = keepScope;
    ls.presetId = preset.id;
  } else {
    ls.spec = { ...ls.spec, conditions: [], rawFilter: '', post: null };
    ls.presetId = null;
  }
  ls.savedName = null; ls.view = null;
  return runQuery(kind);
}

/** Guarda columnas, orden, filtros, consulta y ámbito con un nombre. Aparece en la barra lateral. */
export async function saveCurrentView(kind) {
  const ls = listState(kind);
  const name = await askText('Guardar vista', 'Nombre de la vista (sale en la barra lateral)', ls.view?.name || '', 'Bajas pendientes');
  if (!name?.trim()) return;
  const colIds = ls.result ? ls.result.columns.map(c => c.id) : columnsFor(kind);
  const sort = ls.sort && ls.result ? { col: ls.result.columns[ls.sort.i]?.id, dir: ls.sort.dir } : null;
  const v = { id: views().find(x => x.name.toLowerCase() === name.trim().toLowerCase())?.id, name: name.trim(), kind,
    spec: JSON.parse(JSON.stringify(ls.spec)), presetId: ls.presetId, columns: colIds, sort, colf: { ...(ls.colf || {}) }, quick: ls.quick || '' };
  saveView(v);
  ls.view = views().find(x => x.name === v.name);
  toast(`Vista «${v.name}» guardada. La tienes en la barra lateral.`);
  changed();
}

/** Abre una vista guardada: misma consulta, ámbito, columnas, orden y filtros. */
export async function openView(v) {
  const ls = listState(v.kind);
  S.kind = v.kind; S.view = 'list';
  if (S.detail?.panel) S.detail = null;
  ls.spec = JSON.parse(JSON.stringify(v.spec));
  ls.presetId = v.presetId || null; ls.savedName = null; ls.view = v;
  ls.colf = { ...(v.colf || {}) }; ls.showColf = Object.values(ls.colf).some(x => (x || '').trim());
  ls.quick = v.quick || '';
  await runQuery(v.kind);
  if (v.sort?.col && ls.result) {
    const i = ls.result.columns.findIndex(c => c.id === v.sort.col);
    if (i >= 0) { ls.sort = { i, dir: v.sort.dir }; changed(); }
  }
}

/** Columnas pedidas: las elegidas por el usuario, salvo que la consulta rápida traiga las suyas. */
function columnsFor(kind) {
  const ls = listState(kind);
  if (ls.view?.columns?.length) return ls.view.columns;
  const preset = S.predefined.find(p => p.id === ls.presetId);
  if (preset && preset.spec.columns.length && !(S.cfg.columns?.[kind]?.length)) return preset.spec.columns;
  return visibleColumns(kind);
}

export async function runQuery(kind, { silent = false } = {}) {
  const ls = listState(kind);
  const spec = { ...ls.spec, columns: columnsFor(kind), rawFilter: ls.spec.rawFilter || null };
  const useCache = S.cfg?.cacheOn !== false;
  if (!silent) { ls.loading = true; ls.error = null; ls.page = 0; ls.realLL = null; ls.cache = null; changed(); }
  // Copia local: si esta consulta ya se hizo, se enseña al momento y se comprueba con AD en segundo plano.
  if (useCache && !silent) {
    try {
      const c = await call('cached_query', { spec });
      if (c) { ls.result = c.result; ls.lastSpec = spec; ls.loading = false; ls.cache = { state: 'checking', at: new Date(c.ts) }; changed(); }
    } catch { /* sin copia: se sigue con AD */ }
  }
  if (silent) { ls.cache = { ...(ls.cache || {}), state: 'checking' }; changed(); }
  const before = ls.result;
  try {
    const r = await call('run_query', { spec });
    const fromCache = ls.cache && ls.cache.state === 'checking';
    ls.result = r; ls.lastSpec = spec; ls.error = null;
    ls.cache = fromCache && useCache ? { state: 'fresh', at: new Date(), changes: diffCount(before, r) } : (useCache ? { state: 'fresh', at: new Date(), changes: null } : null);
  } catch (e) {
    if (ls.cache && before) ls.cache = { ...ls.cache, state: 'offline', error: errText(e) };
    else { ls.error = errText(e); ls.result = null; }
  }
  ls.loading = false;
  changed();
}

/** Cuántas filas han cambiado entre la copia local y lo que devuelve AD. */
function diffCount(a, b) {
  if (!a || !b) return null;
  const key = r => JSON.stringify(r.cells.map(c => c?.t ?? ''));
  const old = new Map(a.rows.map(r => [r.dn.toLowerCase(), key(r)]));
  let n = 0;
  const seen = new Set();
  for (const r of b.rows) { const k = r.dn.toLowerCase(); seen.add(k); if (old.get(k) !== key(r)) n++; }
  for (const k of old.keys()) if (!seen.has(k)) n++;
  return n;
}

const agoText = d => {
  const m = Math.round((Date.now() - d) / 60000);
  return m < 1 ? 'hace un momento' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} días`;
};

/** Refresco en segundo plano de la lista abierta, según Ajustes › Copia local. */
let refreshTimer = null;
export function startCacheRefresh() {
  clearInterval(refreshTimer);
  const tick = () => {
    if (S.cfg?.cacheOn === false || S.view !== 'list' || document.hidden || !S.domain) return;
    const ls = S.lists?.[S.kind];
    if (!ls?.result || ls.loading || ls.cache?.state === 'checking') return;
    const at = ls.cache?.at ? +ls.cache.at : 0;
    if (Date.now() - at >= (S.cfg?.cacheMinutes || 5) * 60000) runQuery(S.kind, { silent: true });
  };
  refreshTimer = setInterval(tick, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}

function scopeLabel(spec) {
  if (spec.scope.type === 'domain') return 'Todo el dominio';
  if (spec.scope.type === 'custom') return spec.scope.dn + (spec.scope.subtree === false ? ' (solo esta OU)' : '');
  return scopeName();
}

/** Añade una OU al ámbito y repite la consulta. */
export async function addScopeOu(kind) {
  const o = await pickOu('Añadir una OU a tu ámbito', [S.cfg.managedOu, ...extraOus().map(x => x.dn)]);
  if (!o) return;
  try {
    S.cfg = await call('add_extra_ou', { dn: o.dn, label: o.name });
    toast(`${o.name} añadida a tu ámbito`);
    for (const k of Object.keys(S.lists)) S.lists[k].result = null;
    if (kind) runQuery(kind); else changed();
  } catch (e) { toast(errText(e), true); }
}

// ------------------------------------------------------------------ consultas rápidas
/** Temas de las consultas rápidas. Las que no estén aquí van a «Otras». */
const PRESET_GROUPS = {
  user: [
    ['Estado de la cuenta', ['u_bloqueados', 'u_deshabilitados', 'u_cuenta_caducada', 'u_caduca_pronto', 'u_cuenta_caduca']],
    ['Contraseña', ['u_pwd_caducada', 'u_pwd_antigua', 'u_debe_cambiar', 'u_pwd_no_caduca', 'u_pwd_no_requerida']],
    ['Actividad', ['u_inactivos', 'u_nunca', 'u_recientes', 'u_nuevos']],
    ['Datos', ['u_con_correo', 'u_sin_correo', 'u_datos_incompletos']],
    ['Grupos y privilegios', ['u_privilegiados', 'u_sin_grupos']],
  ],
  computer: [
    ['Estado', ['c_deshabilitados', 'c_inactivos', 'c_nunca_unidos', 'c_duplicados']],
    ['Sistema', ['c_servidores', 'c_win11', 'c_win10', 'c_so_sin_soporte']],
    ['Seguridad', ['c_sin_bitlocker', 'c_laps_caducado', 'c_delegacion']],
  ],
  group: [
    ['Tipo', ['g_seguridad', 'g_distribucion']],
    ['Revisar', ['g_vacios', 'g_sin_gestor']],
  ],
};

function presetLabel(p) {
  return p.id.endsWith('inactivos') || p.id === 'u_pwd_antigua' ? `${p.label} +${S.cfg.inactiveDays} días` : p.label;
}

/** «Todos» y un botón desplegable por tema. El tema de la consulta activa se marca y muestra cuál es. */
function presetBar(kind) {
  const ls = listState(kind);
  const presets = presetsFor(kind);
  if (!presets.length) return h('button', { class: 'pill' + (!ls.spec.conditions.length ? ' on' : ''), onclick: () => runPreset(kind, null) }, 'Todas');
  const byId = new Map(presets.map(p => [p.id, p]));
  const all = presets.find(p => p.id.endsWith('_todos'));
  const used = new Set(all ? [all.id] : []);
  const groups = (PRESET_GROUPS[kind] || []).map(([name, ids]) => {
    const items = ids.map(id => byId.get(id)).filter(Boolean);
    items.forEach(p => used.add(p.id));
    return [name, items];
  });
  const rest = presets.filter(p => !used.has(p.id));
  if (rest.length) groups.push(['Otras', rest]);
  const out = [];
  if (all) out.push(h('button', { class: 'pill' + (ls.presetId === all.id ? ' on' : ''), onclick: () => runPreset(kind, all) }, all.label));
  for (const [name, items] of groups) {
    if (!items.length) continue;
    const active = items.find(p => p.id === ls.presetId);
    const btn = h('button', {
      class: 'pill pdrop' + (active ? ' on' : ''), 'aria-haspopup': 'menu',
      title: active ? `${name}: ${presetLabel(active)}` : `Consultas de ${name.toLowerCase()}`,
      onclick: e => {
        const r = e.currentTarget.getBoundingClientRect();
        showMenu(r.left, r.bottom + 4, [{ header: name }, ...items.map(p => ({
          label: presetLabel(p), icon: p.id === ls.presetId ? 'check' : 'query', onclick: () => runPreset(kind, p),
        }))]);
      },
    }, active ? presetLabel(active) : name, icon('chevd', 14, 2));
    out.push(btn);
  }
  return out;
}

// ------------------------------------------------------------------ vista
export function renderList(kind) {
  const ls = listState(kind);
  if (ls.stale && !ls.loading) { ls.stale = false; setTimeout(() => runQuery(kind)); }
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } });
  wrap.append(h('div', { class: 'pills' },
    h('span', { class: 'small muted', style: { marginRight: '4px' } }, 'Consultas rápidas'),
    presetBar(kind),
    ls.savedName ? chip(`Consulta guardada: ${ls.savedName}`, 'neu') : null,
    h('span', { class: 'grow' }), createButton(kind)));
  wrap.append(filterCard(kind));
  wrap.append(resultsBlock(kind));
  return wrap;
}

function filterCard(kind) {
  const ls = listState(kind);
  const spec = ls.spec;
  const scopeSel = h('select', { class: 'select', 'aria-label': 'Ámbito', onchange: async e => {
    const v = e.target.value;
    if (v === 'custom') {
      const dn = await askText('Buscar en otra OU', 'DN de la OU (se incluyen sus subOU)', spec.scope.dn || S.cfg.managedOu || '', 'OU=Sede Sur,DC=corp,DC=local');
      if (!dn) { e.target.value = spec.scope.type; return; }
      spec.scope = { type: 'custom', dn: dn.trim(), subtree: true };
    } else spec.scope = { type: v };
    runQuery(kind);
  } },
  h('option', { value: 'managed' }, `Mi ámbito (${scopeName()}) y subOU`),
  h('option', { value: 'domain' }, 'Todo el dominio (lectura)'),
  h('option', { value: 'custom' }, spec.scope.type === 'custom' ? `Otra OU: ${spec.scope.dn}` : 'Otra OU…'));
  scopeSel.value = spec.scope.type;

  const matchSel = h('select', { class: 'select', 'aria-label': 'Tipo de coincidencia', onchange: e => { spec.matchAll = e.target.value === 'all'; ls.presetId = null; runQuery(kind); } },
    h('option', { value: 'all' }, 'todas'), h('option', { value: 'any' }, 'alguna'));
  matchSel.value = spec.matchAll ? 'all' : 'any';

  const conds = spec.conditions.map((c, i) => h('span', { class: 'cond' }, condText(kind, c),
    h('button', { 'aria-label': 'Quitar condición', onclick: () => { spec.conditions.splice(i, 1); ls.presetId = null; runQuery(kind); } }, '×')));
  const postLabel = {
    lockedNow: 'Bloqueada ahora', passwordExpired: 'Contraseña caducada ahora', accountExpiringSoon: 'Cuenta caduca en los próximos 30 días',
    accountExpired: 'Cuenta ya caducada', mustChangePassword: 'Debe cambiar la contraseña al iniciar sesión',
    privileged: 'Cuenta protegida (adminCount = 1)', onlyPrimaryGroup: 'Sin grupos aparte del principal',
  }[spec.post] || null;

  const card = h('div', { class: 'card filter' },
    h('div', { class: 'row' },
      h('span', { style: { fontWeight: 600, fontSize: '13px', marginRight: '4px' } }, 'Filtro'),
      h('span', { class: 'small muted' }, 'Coincidir'), matchSel,
      conds,
      postLabel ? h('span', { class: 'cond', style: { paddingRight: '12px' } }, h('b', null, postLabel)) : null,
      spec.rawFilter ? h('span', { class: 'cond' }, 'LDAP ', h('b', { class: 'mono' }, spec.rawFilter), h('button', { 'aria-label': 'Quitar filtro LDAP', onclick: () => { spec.rawFilter = ''; runQuery(kind); } }, '×')) : null,
      h('button', { class: 'btn sm dashed', onclick: () => { ls.editing = !ls.editing; changed(); } }, '+ Añadir condición'),
      h('span', { class: 'grow' }),
      h('span', { class: 'small muted' }, 'Ámbito'), scopeSel,
      spec.scope.type === 'custom' ? h('label', { class: 'check small', title: 'Si no se marca, solo los objetos que están directamente en esa OU (como en la consola clásica)' },
        h('input', { type: 'checkbox', checked: spec.scope.subtree !== false, onchange: e => { spec.scope = { ...spec.scope, subtree: e.target.checked }; runQuery(kind); } }), 'Incluir subOU') : null,
      h('button', { class: 'btn sm', onclick: () => saveQuery(kind) }, icon('save', 14), 'Guardar consulta'),
      h('button', { class: 'btn sm', title: 'Guarda también las columnas, el orden y los filtros de la tabla, y la pone en la barra lateral', onclick: () => saveCurrentView(kind) }, icon('star', 14), ls.view ? `Vista: ${ls.view.name}` : 'Guardar vista')),
    ls.editing ? conditionEditor(kind) : null);
  return card;
}

function conditionEditor(kind) {
  const ls = listState(kind);
  const fields = S.catalogs[kind].fields;
  const fSel = h('select', { class: 'select', 'aria-label': 'Campo' }, fields.map(f => h('option', { value: f.id }, f.label)));
  const oSel = h('select', { class: 'select', 'aria-label': 'Operador' });
  const val = h('input', { class: 'input', placeholder: 'Valor', 'aria-label': 'Valor', style: { width: '240px' } });
  const groupPick = h('span', { class: 'row' });
  const sync = () => {
    const f = fieldDef(kind, fSel.value);
    oSel.replaceChildren(...(OPS[f.kind.type] || []).map(([v, l]) => h('option', { value: v }, l)));
    syncVal();
  };
  const syncVal = () => {
    const f = fieldDef(kind, fSel.value);
    val.hidden = NO_VALUE.has(oSel.value);
    val.type = ['fileTime', 'genTime'].includes(f.kind.type) ? 'number' : 'text';
    val.placeholder = f.kind.type === 'memberOf' ? 'Nombre del grupo (pulsa Buscar)' : val.type === 'number' ? 'Días' : 'Valor';
    groupPick.replaceChildren();
    if (f.kind.type === 'memberOf') groupPick.append(h('button', { class: 'btn sm', onclick: findGroup }, 'Buscar grupo'));
  };
  const findGroup = async () => {
    if (val.value.trim().length < 2) return toast('Escribe al menos 2 letras del grupo', true);
    try {
      const hits = (await call('global_search', { text: val.value })).filter(x => x.kind === 'group');
      if (!hits.length) return toast('No hay grupos con ese nombre', true);
      const sel = h('select', { class: 'select', 'aria-label': 'Grupo encontrado', onchange: () => { val.value = sel.value; } },
        hits.map(x => h('option', { value: x.dn }, `${x.name} · ${x.detail}`)));
      val.value = hits[0].dn;
      groupPick.replaceChildren(sel);
    } catch (e) { toast(errText(e), true); }
  };
  fSel.addEventListener('change', sync);
  oSel.addEventListener('change', syncVal);
  sync();
  const add = () => {
    const c = { field: fSel.value, op: oSel.value, value: NO_VALUE.has(oSel.value) ? '' : val.value.trim() };
    if (!NO_VALUE.has(c.op) && !c.value) return toast('Falta el valor', true);
    ls.spec.conditions.push(c); ls.presetId = null; ls.editing = false;
    runQuery(kind);
  };
  val.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  const raw = h('input', { class: 'input mono', placeholder: '(&(title=Jefe*)(l=Murcia))', value: ls.spec.rawFilter || '', style: { width: '360px' }, 'aria-label': 'Filtro LDAP avanzado' });
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
    h('div', { class: 'editor' }, fSel, oSel, val, groupPick, h('button', { class: 'btn sm pri', onclick: add }, 'Añadir'), h('button', { class: 'btn sm ghost', onclick: () => { ls.editing = false; changed(); } }, 'Cancelar')),
    h('div', { class: 'editor' }, h('span', { class: 'small muted' }, 'Avanzado: filtro LDAP adicional'), raw,
      h('button', { class: 'btn sm', onclick: () => { ls.spec.rawFilter = raw.value.trim(); ls.presetId = null; ls.editing = false; runQuery(kind); } }, 'Aplicar')));
}

async function saveQuery(kind) {
  const ls = listState(kind);
  const name = await askText('Guardar consulta', 'Nombre de la consulta', ls.savedName || '', 'Bloqueados de Contabilidad');
  if (!name) return;
  try {
    const spec = { ...ls.spec, columns: columnsFor(kind), rawFilter: ls.spec.rawFilter || null };
    await call('saved_save', { name, spec });
    ls.savedName = name.trim();
    toast(`Consulta «${name.trim()}» guardada`);
    changed();
  } catch (e) { toast(errText(e), true); }
}

// ------------------------------------------------------------------ resultados
function viewRows(ls) {
  const r = ls.result;
  if (!r) return { cols: [], rows: [] };
  const cols = r.columns.map((c, i) => ({ ...c, i }));
  let rows = r.rows.map(row => ({ ...row, cells: [...row.cells] }));
  if (ls.realLL) {
    cols.push({ id: '__real', label: 'Último inicio real', mono: false, i: cols.length });
    rows.forEach(row => row.cells.push(ls.realLL[row.dn.toLowerCase()] || { t: 'Nunca', k: '0' }));
  }
  const q = ls.quick.trim().toLowerCase();
  if (q) rows = rows.filter(row => row.cells.some(c => c.t.toLowerCase().includes(q)));
  // Filtros por columna: «texto» contiene; «=texto» empieza por (lo usan los chips de estado).
  for (const [id, raw] of Object.entries(ls.colf || {})) {
    const c = cols.find(x => x.id === id);
    const v = (raw || '').trim().toLowerCase();
    if (!c || !v) continue;
    const exact = v.startsWith('=');
    const want = exact ? v.slice(1).trim() : v;
    rows = rows.filter(row => {
      const t = (row.cells[c.i]?.t || '').toLowerCase();
      return exact ? t === want || t.startsWith(want + ' ') : t.includes(want);
    });
  }
  if (ls.sort) {
    const { i, dir } = ls.sort;
    rows.sort((a, b) => {
      const x = a.cells[i]?.k ?? a.cells[i]?.t.toLowerCase() ?? '';
      const y = b.cells[i]?.k ?? b.cells[i]?.t.toLowerCase() ?? '';
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }
  return { cols, rows };
}

function activeColf(ls) { return Object.entries(ls.colf || {}).filter(([, v]) => (v || '').trim()); }

function resultsBlock(kind) {
  const ls = listState(kind);
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
  if (ls.loading) { wrap.append(skeleton()); return wrap; }
  if (ls.error) { wrap.append(h('div', { class: 'err' }, ls.error)); return wrap; }
  if (!ls.result) { wrap.append(h('div', { class: 'card empty' }, S.domain ? 'Elige una consulta rápida o añade condiciones.' : 'Esperando la conexión con el dominio…')); return wrap; }

  const r = ls.result;
  const tableBox = h('div', { class: 'card' });
  const pager = h('div', { class: 'pager' });
  const countLine = h('div', { class: 'small muted grow' });
  const selBox = h('div');
  const draw = () => drawTable(kind, tableBox, pager, countLine, selBox);

  const quick = h('input', { class: 'input quickf', placeholder: 'Filtrar en los resultados…', value: ls.quick, 'aria-label': 'Filtrar en los resultados', style: { width: '190px' } });
  quick.addEventListener('input', () => { ls.quick = quick.value; ls.page = 0; draw(); });

  const nColf = activeColf(ls).length;
  const colfBtn = h('button', { class: 'btn' + (ls.showColf ? ' on' : ''), 'aria-pressed': String(!!ls.showColf), title: 'Mostrar u ocultar una fila para filtrar bajo cada cabecera',
    onclick: () => { ls.showColf = !ls.showColf; if (!ls.showColf) ls.colf = {}; draw(); colfBtn.classList.toggle('on', !!ls.showColf); colfBtn.setAttribute('aria-pressed', String(!!ls.showColf)); } },
    icon('query', 15), nColf ? `Por columna (${nColf})` : 'Por columna');

  const realBtn = ['user', 'computer'].includes(kind)
    ? h('button', { class: 'btn', disabled: ls.realLoading, title: 'lastLogon no se replica: se pregunta a cada controlador de dominio', onclick: () => realLastLogon(kind) },
      ls.realLoading ? spinner() : icon('clock', 15), ls.realLL ? 'Último inicio real ✓' : 'Último inicio real')
    : null;

  const colsBtn = h('div', { style: { position: 'relative' } },
    h('button', { class: 'btn', onclick: () => { ls.showCols = !ls.showCols; changed(); } }, icon('columns', 15), 'Columnas'),
    ls.showCols ? columnsPopover(kind) : null);

  const exp = fmt => h('button', { class: 'btn', onclick: () => doExport(kind, fmt) }, icon('download', 15), { csv: 'CSV', xlsx: 'Excel', pdf: 'PDF' }[fmt]);

  const groupSel = h('select', { class: 'select', 'aria-label': 'Agrupar por', title: 'Agrupar las filas por una columna', style: { width: '150px' },
    onchange: e => { ls.groupBy = e.target.value || null; ls.collapsed = new Set(); ls.page = 0; draw(); } },
    h('option', { value: '' }, 'Sin agrupar'), r.columns.map(c => h('option', { value: c.id }, `Agrupar por ${c.label.toLowerCase()}`)));
  groupSel.value = ls.groupBy || '';

  // Copia local: de dónde sale la lista y si ya se ha comprobado con AD.
  const cs = ls.cache;
  const cacheChip = !cs ? null
    : cs.state === 'checking' ? h('span', { class: 'cachechip', title: 'Abierta desde la copia local de este equipo. Mientras, se repite la consulta en AD y se cambia sola.' }, spinner(), `Desde la copia local (${agoText(cs.at)}) · comprobando cambios…`)
    : cs.state === 'offline' ? h('span', { class: 'cachechip bad', title: cs.error }, icon('alert', 13), `Sin respuesta de AD: copia local de ${agoText(cs.at)}`)
    : h('span', { class: 'cachechip fresh', title: 'Datos de AD. Se vuelven a comprobar solos según Ajustes › Copia local.' }, icon('check', 13),
      cs.changes == null ? `Al día · ${agoText(cs.at)}` : cs.changes ? `Al día · ${cs.changes} ${cs.changes === 1 ? 'cambio aplicado' : 'cambios aplicados'}` : 'Al día · sin cambios');

  add(wrap,
    h('div', { class: 'row', style: { gap: '10px' } }, h('div', { class: 'grow', style: { display: 'flex', flexDirection: 'column', gap: '3px' } }, countLine, cacheChip), quick, groupSel, colfBtn, realBtn, colsBtn,
      h('span', { style: { width: '1px', height: '24px', background: 'var(--line)' } }), exp('csv'), exp('xlsx'), exp('pdf')),
    r.truncated ? h('div', { class: 'note' }, `Se han traído los primeros ${r.rows.length} resultados (límite de Ajustes). Afina el filtro para ver el resto.`) : null,
    selBox, tableBox, pager);
  draw();
  return wrap;
}

/** Esqueleto de la tabla mientras llega la consulta: filas grises que «respiran». */
function skeleton(n = 8) {
  const bar = w => h('span', { class: 'skel', style: { width: w } });
  return h('div', { class: 'card skelcard', 'aria-busy': 'true', 'aria-label': 'Consultando el directorio…' },
    h('div', { class: 'skrow head' }, bar('18%'), bar('12%'), bar('14%'), bar('10%'), bar('16%')),
    Array.from({ length: n }, (_, i) => h('div', { class: 'skrow' }, h('span', { class: 'skel av0' }), bar(`${22 - (i % 3) * 3}%`), bar('11%'), bar(`${12 + (i % 2) * 4}%`), bar('9%'), bar('15%'))));
}

/** Círculo con las iniciales; el color sale del nombre, así cada persona tiene siempre el mismo. */
export function avatar(name) {
  let hsh = 0;
  for (const ch of name || '') hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
  return h('span', { class: 'av', style: { '--hue': String(hsh % 360) }, 'aria-hidden': 'true' }, initials(name));
}

function add(el, ...kids) { el.append(...kids.filter(Boolean)); }

function drawTable(kind, box, pager, countLine, selBox) {
  const ls = listState(kind);
  keepFocus(ls, box, () => drawTableInner(kind, box, pager, countLine, selBox));
}

function drawTableInner(kind, box, pager, countLine, selBox) {
  const ls = listState(kind);
  const r = ls.result;
  const { cols, rows } = viewRows(ls);
  countLine.textContent = `${rows.length}${rows.length !== r.rows.length ? ` de ${r.rows.length}` : ''} resultado${rows.length === 1 ? '' : 's'} · ${(r.elapsedMs / 1000).toFixed(1).replace('.', ',')} s · ${scopeLabel(ls.spec)}`;
  if (ls.multi?.size) {
    const n = ls.multi.size, shown = rows.filter(x => ls.multi.has(x.dn)).length;
    countLine.textContent += ` · ${n} seleccionado${n === 1 ? '' : 's'}${shown < n ? ` (${n - shown} no visible${n - shown === 1 ? '' : 's'})` : ''}`;
  }
  if (!rows.length) {
    box.replaceChildren(emptyState(kind, ls, r, () => drawTable(kind, box, pager, countLine, selBox)));
    if (ls.showColf) {
      // Con la fila de filtros visible se deja a mano para poder corregir el texto.
      const { cols: cc } = viewRows(ls);
      box.prepend(h('div', { class: 'tbl-wrap', style: { minHeight: 0 } }, h('table', { class: 't' }, h('thead', null, h('tr', null, cc.map(c => h('th', null, c.label))), (() => {
        const tr = h('tr', { class: 'colf' }, cc.map(c => {
          const input = h('input', { value: ls.colf?.[c.id] || '', placeholder: 'Filtrar…', 'aria-label': `Filtrar por ${c.label}`, 'data-colf': c.id });
          input.addEventListener('input', () => { ls.colf = { ...(ls.colf || {}), [c.id]: input.value }; ls.colfFocus = [c.id, input.selectionStart]; drawTable(kind, box, pager, countLine, selBox); });
          input.addEventListener('keydown', e => e.stopPropagation());
          return h('th', null, input);
        }));
        return tr;
      })()))));
      if (ls.colfFocus) {
        const [id, pos] = ls.colfFocus; ls.colfFocus = null;
        const inp = box.querySelector(`input[data-colf="${CSS.escape(id)}"]`);
        if (inp) { inp.focus({ preventScroll: true }); inp.setSelectionRange(pos, pos); }
      }
    }
    pager.replaceChildren();
    // Aunque el filtro no deje ver nada, la selección sigue ahí y se puede usar.
    selBox.replaceChildren(ls.multi?.size ? selectionOnlyBar(kind, ls, r, cols, () => drawTable(kind, box, pager, countLine, selBox)) : '');
    return;
  }
  // Agrupar por una columna: filas ordenadas por grupo (dentro de cada grupo se respeta el orden elegido).
  const gcol = ls.groupBy ? cols.find(c => c.id === ls.groupBy) : null;
  const gkey = row => (row.cells[gcol.i]?.t || '').trim() || '(vacío)';
  if (gcol) {
    const pos = new Map(rows.map((r, i) => [r, i]));
    rows.sort((a, b) => gkey(a).localeCompare(gkey(b), 'es') || pos.get(a) - pos.get(b));
  }
  ls.collapsed ||= new Set();
  const pages = Math.ceil(rows.length / PAGE);
  ls.page = Math.min(ls.page, pages - 1);
  const slice = rows.slice(ls.page * PAGE, (ls.page + 1) * PAGE);
  const visible = gcol ? slice.filter(r => !ls.collapsed.has(gkey(r))) : slice;
  const redraw = () => drawTable(kind, box, pager, countLine, selBox);
  const editMap = EDIT[ls.spec.kind] || {};
  const wOf = c => colWidth(kind, c.id);
  const sizeStyle = w => (w ? { width: `${w}px`, minWidth: `${w}px`, maxWidth: `${w}px` } : null);
  const th = c => {
    const real = c.id !== '__real';
    const el = h('th', { scope: 'col', style: sizeStyle(wOf(c)), draggable: real ? 'true' : null,
      title: real ? 'Pulsa para ordenar · arrastra para mover la columna · arrastra el borde para cambiar el ancho (doble clic: ancho automático)' : null,
      onclick: e => {
        if (e.target.closest('.rz') || ls.colBusy) return;
        ls.sort = ls.sort?.i === c.i ? { i: c.i, dir: -ls.sort.dir } : { i: c.i, dir: 1 };
        redraw();
      } }, c.label, ls.sort?.i === c.i ? h('span', { class: 'arr' }, ls.sort.dir > 0 ? '▲' : '▼') : null);
    if (!real) return el;
    // Ancho: arrastrar el borde derecho.
    const rz = h('span', { class: 'rz', 'aria-hidden': 'true', ondblclick: e => { e.stopPropagation(); setColWidth(kind, c.id, 0); redraw(); } });
    rz.addEventListener('mousedown', e => {
      e.preventDefault(); e.stopPropagation();
      const x0 = e.clientX, w0 = el.getBoundingClientRect().width;
      rz.classList.add('on'); ls.colBusy = true;
      const cells = [...el.closest('table').querySelectorAll(`tr > :nth-child(${el.cellIndex + 1})`)];
      const move = ev => { const w = Math.max(60, Math.round(w0 + ev.clientX - x0)); for (const x of cells) Object.assign(x.style, sizeStyle(w)); };
      const up = ev => {
        document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
        rz.classList.remove('on');
        setColWidth(kind, c.id, Math.max(60, Math.round(w0 + ev.clientX - x0)));
        setTimeout(() => { ls.colBusy = false; }, 50);
      };
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
    el.append(rz);
    // Orden: arrastrar la cabecera sobre otra.
    el.addEventListener('dragstart', e => { if (e.target !== el) return; ls.colDrag = c.id; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.label); });
    el.addEventListener('dragend', () => { ls.colDrag = null; el.classList.remove('dragging'); });
    const side = e => (e.clientX - el.getBoundingClientRect().left) > el.getBoundingClientRect().width / 2;
    el.addEventListener('dragover', e => {
      if (!ls.colDrag || ls.colDrag === c.id) return;
      e.preventDefault();
      const r = side(e); el.classList.toggle('dropr', r); el.classList.toggle('dropl', !r);
    });
    el.addEventListener('dragleave', () => el.classList.remove('dropl', 'dropr'));
    el.addEventListener('drop', async e => {
      el.classList.remove('dropl', 'dropr');
      const from = ls.colDrag; ls.colDrag = null;
      if (!from || from === c.id) return;
      e.preventDefault();
      const ids = ls.result.columns.map(x => x.id).filter(x => x !== from);
      ids.splice(ids.indexOf(c.id) + (side(e) ? 1 : 0), 0, from);
      try { S.cfg = await call('update_settings', { s: { columns: [kind, ids] } }); runQuery(kind); }
      catch (err) { toast(errText(err), true); }
    });
    return el;
  };
  const td = (c, cell, row, first) => {
    const w = sizeStyle(wOf(c));
    let content = cell?.tone ? chip(cell.t, cell.tone) : (cell?.t || '');
    if (cell?.tone && !first) {
      // Chip de estado: al pulsarlo se filtra la lista por ese valor.
      const base = cell.t.split(' · ')[0];
      content.classList.add('chipf');
      content.title = `Mostrar solo «${base}»`;
      content.addEventListener('click', e => {
        e.stopPropagation();
        ls.colf = { ...(ls.colf || {}), [c.id]: `=${base}` }; ls.page = 0; ls.showColf = true;
        redraw();
        toast(`Filtrado por ${c.label}: ${base}`, { ms: 4000, action: { label: 'Quitar', fn: () => { delete ls.colf[c.id]; redraw(); } } });
      });
    }
    if (first) return h('td', { title: row.dn, style: w }, row.kind === 'user' ? avatar(cell?.t) : null, h('b', { style: { fontWeight: 500 } }, content),
      row.inManaged ? null : h('span', { class: 'lock', title: 'Fuera de tu OU delegada: solo lectura' }, icon('lock', 12)));
    const attr = row.inManaged ? editMap[c.id] : null;
    const el = h('td', { class: [c.mono ? 'mono' : null, attr ? 'editable' : null].filter(Boolean).join(' ') || null, style: w,
      title: attr ? `${cell?.t || ''}${cell?.t ? '\n' : ''}Doble clic o F2 para editar` : (cell?.t || null) }, content);
    if (attr) {
      el.dataset.attr = attr;
      el.addEventListener('dblclick', e => { e.stopPropagation(); clearTimeout(ls.clickTimer); editCell(el, row, c, cell); });
    }
    return el;
  };
  const editCell = (el, row, c, cell) => {
    if (el.classList.contains('editing')) return;
    const before = cell?.t || '';
    const input = h('input', { value: before, 'aria-label': `${c.label} de ${row.cells[0]?.t}` });
    el.classList.add('editing');
    el.replaceChildren(input);
    input.focus(); input.select();
    let done = false;
    const finish = async save => {
      if (done) return; done = true;
      const v = input.value.trim();
      if (!save || v === before.trim()) { redraw(); return; }
      el.classList.add('saving');
      try { await setFieldInline({ dn: row.dn, name: row.cells[0]?.t || row.dn }, el.dataset.attr, c.label, v, before); }
      catch (e) { toast(`${c.label}: ${errText(e)}`, true); redraw(); }
    };
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', e => e.stopPropagation());
  };
  // Acciones de la fila: aparecen al pasar el ratón por encima.
  const rowActions = row => h('td', { class: 'ra' }, h('span', { class: 'rab' },
    h('button', { class: 'iconbtn sm', title: 'Ver en el panel', 'aria-label': 'Ver en el panel', onclick: e => { e.stopPropagation(); openDetail(row.dn); } }, icon('panel', 15, 1.6)),
    h('button', { class: 'iconbtn sm', title: 'Más acciones', 'aria-label': 'Más acciones', onclick: e => {
      e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect();
      e.currentTarget.closest('tr').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
    } }, h('span', { style: { fontSize: '18px', lineHeight: '1' } }, '⋯'))));
  const colfRow = () => h('tr', { class: 'colf' }, h('th', { class: 'ck' }), cols.map(c => {
    const input = h('input', { value: ls.colf?.[c.id] || '', placeholder: 'Filtrar…', 'aria-label': `Filtrar por ${c.label}`, 'data-colf': c.id });
    input.addEventListener('input', () => {
      ls.colf = { ...(ls.colf || {}), [c.id]: input.value }; ls.page = 0;
      ls.colfFocus = [c.id, input.selectionStart];
      redraw();
    });
    input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { input.value = ''; input.dispatchEvent(new Event('input')); } });
    input.addEventListener('click', e => e.stopPropagation());
    return h('th', { style: sizeStyle(wOf(c)) }, input);
  }));
  const byDn = new Map(rows.map(r => [r.dn, r]));
  // Todas las filas de la consulta (también las que ocultan los filtros de la tabla).
  const allByDn = new Map(r.rows.map(x => [x.dn, x]));
  const sel = rowSelection(ls, {
    keys: () => visible.map(r => r.dn),
    inView: dn => byDn.has(dn),
    rowOf: dn => { const r = allByDn.get(dn); return r && { dn, name: r.cells[0]?.t || dn, kind: ls.spec.kind, inManaged: r.inManaged }; },
    rawOf: dn => { const x = allByDn.get(dn); return x && Object.fromEntries(cols.filter(c => c.id !== '__real').map(c => [c.id, x.cells[c.i]?.t || ''])); },
    open: dn => openDetail(dn),
    redraw,
    edit: (dn, tr) => {
      const el = tr.querySelector('td.editable');
      const row = byDn.get(dn);
      if (!el || !row) { toast('Esta fila no tiene campos que puedas editar aquí', { ms: 2500 }); return; }
      const c = cols.find(x => (EDIT[ls.spec.kind] || {})[x.id] === el.dataset.attr);
      editCell(el, row, c, row.cells[c.i]);
    },
    extraMenu: sel => [{ label: 'Exportar selección a Excel', icon: 'download', onclick: () => doExport(kind, 'xlsx', new Set(sel.map(r => r.dn))) },
      { label: 'Exportar selección a CSV', icon: 'download', onclick: () => doExport(kind, 'csv', new Set(sel.map(r => r.dn))) }],
  });
  const table = h('table', { class: 't' },
    h('thead', null, h('tr', null, sel.headCell(), cols.map(th), h('th', { class: 'ra', 'aria-label': 'Acciones' })), ls.showColf ? (() => { const r = colfRow(); r.append(h('th', { class: 'ra' })); return r; })() : null),
    h('tbody', null, (() => {
      const rowEl = row => h('tr', sel.attrs(row.dn), sel.checkCell(row.dn), cols.map((c, j) => td(c, row.cells[c.i], row, j === 0)), rowActions(row));
      if (!gcol) return slice.map(rowEl);
      const counts = new Map();
      for (const r of rows) counts.set(gkey(r), (counts.get(gkey(r)) || 0) + 1);
      const out = [];
      let last = null;
      for (const row of slice) {
        const g = gkey(row);
        if (g !== last) {
          last = g;
          const shut = ls.collapsed.has(g);
          const members = rows.filter(r => gkey(r) === g).map(r => r.dn);
          out.push(h('tr', { class: 'grow-h' + (shut ? ' shut' : ''), onclick: () => { shut ? ls.collapsed.delete(g) : ls.collapsed.add(g); redraw(); } },
            h('td', { colspan: String(cols.length + 2) },
              h('span', { class: 'gchev' }, icon('chevd', 14)), h('b', null, g), h('span', { class: 'gcount' }, String(counts.get(g))),
              h('span', { class: 'gsub small muted' }, gcol.label),
              h('button', { class: 'btn sm ghost gsel', title: `Seleccionar los ${counts.get(g)} de este grupo`, onclick: e => {
                e.stopPropagation(); members.forEach(d => ls.multi.add(d)); ls.collapsed.delete(g); redraw();
              } }, 'Seleccionar grupo'))));
        }
        if (!ls.collapsed.has(g)) out.push(rowEl(row));
      }
      return out;
    })()));
  box.replaceChildren(h('div', { class: 'tbl-wrap' }, table));
  if (ls.colfFocus) {
    const [id, pos] = ls.colfFocus; ls.colfFocus = null;
    const inp = box.querySelector(`input[data-colf="${CSS.escape(id)}"]`);
    if (inp) { inp.focus({ preventScroll: true }); inp.setSelectionRange(pos, pos); }
  }
  selBox.replaceChildren(sel.bar() || '');
  pager.replaceChildren(
    h('span', null, 'Clic: vista rápida · Ctrl/Mayús+clic: seleccionar varias · clic derecho: acciones. El candado marca objetos de solo lectura.'),
    pages > 1 ? h('span', { class: 'row' },
      h('button', { class: 'btn sm', disabled: ls.page === 0, onclick: () => { ls.page--; drawTable(kind, box, pager, countLine, selBox); } }, 'Anterior'),
      `Mostrando ${ls.page * PAGE + 1}–${Math.min((ls.page + 1) * PAGE, rows.length)} de ${rows.length}`,
      h('button', { class: 'btn sm', disabled: ls.page >= pages - 1, onclick: () => { ls.page++; drawTable(kind, box, pager, countLine, selBox); } }, 'Siguiente'))
      : h('span', null, `Mostrando ${rows.length}`));
}

/** Barra de selección cuando el filtro actual no muestra ninguna fila. */
function selectionOnlyBar(kind, ls, r, cols, redraw) {
  const allByDn = new Map(r.rows.map(x => [x.dn, x]));
  return rowSelection(ls, {
    keys: () => [], inView: () => false,
    rowOf: dn => { const x = allByDn.get(dn); return x && { dn, name: x.cells[0]?.t || dn, kind: ls.spec.kind, inManaged: x.inManaged }; },
    rawOf: dn => { const x = allByDn.get(dn); return x && Object.fromEntries(cols.filter(c => c.id !== '__real').map(c => [c.id, x.cells[c.i]?.t || ''])); },
    open: dn => openDetail(dn), redraw,
    extraMenu: sel => [{ label: 'Exportar selección a Excel', icon: 'download', onclick: () => doExport(kind, 'xlsx', new Set(sel.map(x => x.dn))) },
      { label: 'Exportar selección a CSV', icon: 'download', onclick: () => doExport(kind, 'csv', new Set(sel.map(x => x.dn))) }],
  }).bar();
}

/** Lista vacía: explica por qué (ámbito, condiciones, filtros de la tabla) y ofrece cómo cambiarlo. */
function emptyState(kind, ls, r, redraw) {
  const label = KINDS[kind].label.toLowerCase();
  const spec = ls.spec;
  const why = [], fixes = [];
  const colf = activeColf(ls);
  const hidden = r.rows.length;
  if (hidden) {
    why.push(`El directorio ha devuelto ${hidden} resultado${hidden === 1 ? '' : 's'}, pero los filtros de la tabla los ocultan todos.`);
    if (ls.quick.trim()) { why.push(`· Texto en «Filtrar en los resultados»: «${ls.quick.trim()}».`); fixes.push(h('button', { class: 'btn', onclick: () => { ls.quick = ''; changed(); } }, 'Borrar el texto de filtrar')); }
    if (colf.length) {
      const names = colf.map(([id, v]) => `${r.columns.find(c => c.id === id)?.label || id}: ${v.replace(/^=/, '')}`);
      why.push(`· Filtros por columna: ${names.join(', ')}.`);
      fixes.push(h('button', { class: 'btn pri', onclick: () => { ls.colf = {}; redraw(); } }, 'Quitar los filtros por columna'));
    }
  } else {
    const plain = !spec.conditions.length && !spec.rawFilter && !spec.post;
    const where = spec.scope.type === 'domain' ? 'todo el dominio' : spec.scope.type === 'custom' ? (spec.scope.dn.split(/(?<!\\),/)[0].replace(/^\w+=/, '') + (spec.scope.subtree === false ? ' (sin subOU)' : '')) : `tu ámbito (${scopeName()})`;
    const preset = S.predefined.find(p => p.id === ls.presetId);
    if (plain) why.push(`No hay ${label} en ${where}.`);
    else {
      why.push(`Ningún objeto de ${where} cumple ${preset && !preset.id.endsWith('_todos') ? `la consulta «${presetLabel(preset)}»` : 'el filtro'}.`);
      const conds = spec.conditions.map(c => condText(kind, c).flat().map(x => (typeof x === 'string' ? x : x?.textContent || '')).join('').replace(/\s+/g, ' ').trim());
      if (conds.length) why.push(`· Condiciones (${spec.matchAll ? 'todas' : 'alguna'}): ${conds.join('; ')}.`);
      if (spec.rawFilter) why.push(`· Filtro LDAP: ${spec.rawFilter}`);
      fixes.push(h('button', { class: 'btn pri', onclick: () => runPreset(kind, null) }, 'Quitar condiciones'));
    }
    if (spec.scope.type === 'managed' && plain && ['user', 'computer', 'group'].includes(kind))
      why.push(`Si tus ${label} están en otra OU (o en el contenedor Computers), añádela a tu ámbito.`);
    if (spec.scope.type !== 'domain') {
      if (spec.scope.type === 'managed') fixes.push(h('button', { class: plain ? 'btn pri' : 'btn', onclick: () => addScopeOu(kind) }, icon('ou', 14), 'Añadir OU a mi ámbito…'));
      if (spec.scope.type === 'custom' && spec.scope.subtree === false) fixes.push(h('button', { class: 'btn', onclick: () => { spec.scope = { ...spec.scope, subtree: true }; runQuery(kind); } }, 'Incluir subOU'));
      fixes.push(h('button', { class: 'btn', onclick: () => { spec.scope = { type: 'domain' }; runQuery(kind); } }, 'Buscar en todo el dominio'));
    }
  }
  return h('div', { class: 'empty emptyx' },
    h('div', { style: { fontWeight: 600, color: 'var(--text)' } }, hidden ? 'No se ve ningún resultado' : `Ningún resultado`),
    why.map(t => h('div', { class: 'small' }, t)),
    fixes.length ? h('div', { class: 'row', style: { justifyContent: 'center', flexWrap: 'wrap' } }, fixes) : null,
    h('details', { class: 'small muted', style: { marginTop: '6px', textAlign: 'left', alignSelf: 'stretch' } }, h('summary', { style: { cursor: 'pointer' } }, 'Detalles de la búsqueda'),
      h('div', { class: 'mono', style: { marginTop: '6px', wordBreak: 'break-all' } }, `Base: ${r.base}`), h('div', { class: 'mono', style: { wordBreak: 'break-all' } }, `Filtro: ${r.filter}`)));
}

function columnsPopover(kind) {
  const cat = S.catalogs[kind];
  const current = new Set(columnsFor(kind));
  const boxes = cat.columns.map(c => ({ c, el: h('input', { type: 'checkbox', checked: current.has(c.id) }) }));
  const apply = async () => {
    const cols = boxes.filter(b => b.el.checked).map(b => b.c.id);
    if (!cols.length) return toast('Deja al menos una columna', true);
    S.cfg = await call('update_settings', { s: { columns: [kind, cols] } });
    listState(kind).showCols = false; listState(kind).view = null;
    runQuery(kind);
  };
  const reset = async () => {
    S.cfg = await call('update_settings', { s: { columns: [kind, []] } });
    listState(kind).showCols = false;
    runQuery(kind);
  };
  return h('div', { class: 'card pop' },
    h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, 'Columnas visibles'),
    boxes.map(b => h('label', { class: 'check' }, b.el, b.c.label)),
    h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { class: 'btn sm pri', onclick: apply }, 'Aplicar'), h('button', { class: 'btn sm ghost', onclick: reset }, 'Por defecto')),
    h('button', { class: 'btn sm ghost', style: { marginTop: '4px' }, onclick: () => { resetColWidths(kind); listState(kind).showCols = false; changed(); } }, 'Anchos automáticos'),
    h('div', { class: 'small muted', style: { marginTop: '6px' } }, 'También puedes arrastrar las cabeceras para cambiar el orden y su borde para el ancho.'));
}

async function realLastLogon(kind) {
  const ls = listState(kind);
  ls.realLoading = true; changed();
  const prog = progressDialog('Último inicio real', { unit: 'controladores de dominio', onCancel: () => call('cancel_running').catch(() => {}) });
  const stop = await listen('rll-progress', ([done, total]) => prog.step(done, total, `${done} de ${total} controladores de dominio han respondido`));
  try {
    ls.realLL = await call('real_last_logon_bulk', { spec: ls.lastSpec });
    toast('Último inicio real calculado consultando todos los controladores');
  } catch (e) { toast(prog.cancelled ? 'Último inicio real: cancelado' : errText(e), !prog.cancelled); }
  stop?.(); prog.close();
  ls.realLoading = false; changed();
}

async function doExport(kind, format, only = null) {
  const ls = listState(kind);
  const { cols } = viewRows(ls);
  let { rows } = viewRows(ls);
  if (only) {
    // La selección puede incluir filas que el filtro no muestra o que vienen de otra consulta.
    const { rows: all } = viewRows({ ...ls, quick: '', colf: {} });
    const have = new Map(all.map(r => [r.dn, r]));
    rows = [...only].map(dn => have.get(dn) || (() => {
      const raw = ls.selInfo?.get(dn)?.raw;
      return { dn, cells: cols.map(c => ({ t: raw?.[c.id] ?? (c.i === 0 ? (ls.selInfo?.get(dn)?.name || dn) : '') })) };
    })());
  }
  const preset = S.predefined.find(p => p.id === ls.presetId);
  const title = `${KINDS[kind].label}${preset && preset.label !== 'Todos' ? ' · ' + preset.label : ''}${ls.savedName ? ' · ' + ls.savedName : ''}${only ? ' · selección' : ''}`;
  const table = {
    title,
    meta: [
      ['Dominio', S.domain?.locator?.dnsDomain || ''],
      ['Ámbito', ls.result.base],
      ['Filtro LDAP', ls.result.filter],
      ['Generado por', S.domain?.identity || ''],
      ['Fecha', fmtDate()],
      ['Resultados', String(rows.length)],
    ],
    headers: cols.map(c => c.label),
    rows: rows.map(r => cols.map(c => r.cells[c.i]?.t || '')),
    ...pdfExtras(),
  };
  try {
    const stamp = new Date().toISOString().slice(0, 10);
    const path = await call('export_table', { table, format, fileName: `${title.replace(/ · /g, ' - ')} ${stamp}` });
    afterExport(path);
  } catch (e) { toast(errText(e), true); }
}
