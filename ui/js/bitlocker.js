// BitLocker: búsqueda de claves de recuperación por ID, listado del ámbito y pestaña en la ficha de equipo.
import { call } from './api.js';
import { h, icon, toast, errText, spinner, secretBox, askConfirm } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { dataTable, tableState, exportRows, filteredRows, pool, viewHead, kpi } from './table.js';
import { openDetail } from './detail.js';

const V = () => (S.bitlocker ||= {
  scope: { type: 'managed' }, data: null, loading: false, error: null, tbl: tableState(), onlyMissing: false,
  q: '', qScope: 'domain', hits: null, searching: false, searchError: null, hitTbl: tableState(), pw: {}, revealing: null,
});

async function load() {
  const v = V();
  v.loading = true; v.error = null; changed();
  try { v.data = await call('bitlocker_list', { scope: v.scope }); } catch (e) { v.error = errText(e); v.data = null; }
  v.loading = false; changed();
}

async function search() {
  const v = V();
  if (v.q.trim().length < 3) return toast('Escribe al menos 4 caracteres del ID de clave o 3 del nombre del equipo', true);
  v.searching = true; v.searchError = null; changed();
  try { v.hits = await call('bitlocker_search', { text: v.q, scope: { type: v.qScope === 'domain' ? 'domain' : 'managed' } }); }
  catch (e) { v.searchError = errText(e); v.hits = null; }
  v.searching = false; changed();
}

/** Lee (y deja en el registro) una clave de recuperación. */
export async function revealKey(dn) {
  const v = V();
  try {
    const r = await call('bitlocker_reveal', { dn });
    v.pw[dn.toLowerCase()] = r;
    if (!r.password) toast(r.note, true);
    return r;
  } catch (e) { toast(errText(e), true); return null; }
}

function keyCell(k) {
  const r = V().pw[k.dn.toLowerCase()];
  if (r && !r.password) return h('span', { class: 'small muted', title: r.note }, 'Sin acceso');
  return secretBox(r?.password ?? null, { label: 'Clave de recuperación', onReveal: async () => (await revealKey(k.dn))?.password ?? null });
}

const keyCols = [
  { id: 'id', label: 'ID de clave', mono: 'code', get: k => k.keyId },
  { id: 'pc', label: 'Equipo', get: k => k.computer },
  { id: 'created', label: 'Creada', get: k => k.created },
  { id: 'pw', label: 'Clave de recuperación', noExport: true, get: () => '', node: keyCell },
];

export function renderBitlocker() {
  const v = V();
  if (!v.data && !v.loading && !v.error && S.domain) load();
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } });

  // Búsqueda por ID
  const input = h('input', { class: 'input mono', value: v.q, placeholder: 'p. ej. 1A2B3C4D  o  PC-NOR-001', 'aria-label': 'ID de clave o nombre de equipo', style: { width: '320px' } });
  input.addEventListener('input', () => { v.q = input.value; });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') search(); });
  const qs = h('select', { class: 'select', 'aria-label': 'Dónde buscar', onchange: e => { v.qScope = e.target.value; } },
    h('option', { value: 'domain' }, 'Todo el dominio'), h('option', { value: 'managed' }, `Mi ámbito (${scopeName()})`));
  qs.value = v.qScope;
  const searchCard = h('div', { class: 'card', style: { padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' } },
    h('div', null, h('b', null, 'Buscar clave de recuperación'),
      h('div', { class: 'small muted' }, 'Escribe los primeros caracteres del «ID de clave» que muestra la pantalla de recuperación de BitLocker, o el nombre del equipo. Las claves están ocultas: mostrarlas queda en el Registro.')),
    h('div', { class: 'row' }, input, qs, h('button', { class: 'btn pri', onclick: search, disabled: v.searching }, v.searching ? spinner() : icon('search', 14), 'Buscar')));
  wrap.append(searchCard);
  if (v.searchError) wrap.append(h('div', { class: 'err' }, v.searchError));
  if (v.hits) {
    wrap.append(v.hits.length
      ? dataTable(v.hitTbl, keyCols, v.hits, { onOpen: k => openDetail(k.computerDn, 'bitlocker'), exportable: false, footer: 'Pulsa una fila para abrir la ficha del equipo.' })
      : h('div', { class: 'card empty' }, 'No hay claves con ese ID o equipo.'));
  }

  // Listado del ámbito
  const scopeSel = h('select', { class: 'select', 'aria-label': 'Ámbito', onchange: e => { v.scope = { type: e.target.value }; v.data = null; load(); } },
    h('option', { value: 'managed' }, `Mi ámbito (${scopeName()})`), h('option', { value: 'domain' }, 'Todo el dominio'));
  scopeSel.value = v.scope.type;
  wrap.append(viewHead('Equipos y claves guardadas en AD', 'Qué equipos tienen copia de su clave de recuperación en el directorio.',
    [h('span', { class: 'small muted' }, 'Ámbito'), scopeSel, h('button', { class: 'btn', onclick: load }, icon('refresh', 14), 'Actualizar')], { inline: true }));
  if (v.loading) { wrap.append(h('div', { class: 'card empty' }, spinner(), ' Leyendo equipos y claves…')); return wrap; }
  if (v.error) { wrap.append(h('div', { class: 'err' }, v.error)); return wrap; }
  if (!v.data) return wrap;
  const d = v.data;
  const withKey = d.computers.filter(c => c.keys > 0).length;
  const missing = d.computers.filter(c => c.keys === 0 && c.state.tone === 'warn').length;
  wrap.append(h('div', { class: 'kpis' },
    kpi(d.computers.length, 'Equipos'),
    kpi(withKey, 'Con clave en AD', d.computers.length ? `${Math.round(withKey * 100 / d.computers.length)} %` : null, 'ok'),
    kpi(missing, 'Habilitados sin clave', 'pulsa para ver solo estos', missing ? 'warn' : null, () => { v.onlyMissing = !v.onlyMissing; changed(); }, v.onlyMissing),
    kpi(d.keys.length, 'Claves guardadas')));
  const rows = v.onlyMissing ? d.computers.filter(c => c.keys === 0 && c.state.tone === 'warn') : d.computers;
  const cols = [
    { id: 'name', label: 'Equipo', get: c => c.name },
    { id: 'os', label: 'Sistema operativo', get: c => c.os },
    { id: 'keys', label: 'Claves', get: c => ({ t: String(c.keys), k: String(c.keys).padStart(6, '0') }) },
    { id: 'latest', label: 'Última clave', get: c => c.latest },
    { id: 'state', label: 'Estado', get: c => c.state },
  ];
  const exportKeys = async () => {
    const pcs = new Set(filteredRows(v.tbl, cols, rows).map(c => c.dn.toLowerCase()));
    const keys = d.keys.filter(k => pcs.has(k.computerDn.toLowerCase()));
    if (!keys.length) return toast('Los equipos de la lista no tienen claves', true);
    if (!(await askConfirm(`Se leerán ${keys.length} claves de recuperación y se exportarán a un Excel cifrado. Cada lectura queda en el Registro. ¿Continuar?`, 'Continuar'))) return;
    v.revealing = { done: 0, total: keys.length }; changed();
    await pool(keys, 6, k => v.pw[k.dn.toLowerCase()] ? null : call('bitlocker_reveal', { dn: k.dn }).then(r => { v.pw[k.dn.toLowerCase()] = r; }), (done, total) => { v.revealing = { done, total }; changed(); });
    v.revealing = null; changed();
    exportRows('Claves de recuperación BitLocker', [['Ámbito', d.base]],
      [...keyCols.filter(c => !c.noExport), { id: 'vol', label: 'ID de volumen', get: k => k.volumeId },
        { id: 'pw', label: 'Clave de recuperación', get: k => v.pw[k.dn.toLowerCase()]?.password || 'Sin acceso' }, { id: 'dn', label: 'Equipo (DN)', get: k => k.computerDn }],
      keys, 'xlsx', true);
  };
  wrap.append(dataTable(v.tbl, cols, rows, {
    onOpen: c => openDetail(c.dn, 'bitlocker'),
    objects: { kind: () => 'computer', name: c => c.name },
    exportTitle: v.onlyMissing ? 'Equipos sin clave BitLocker en AD' : 'BitLocker por equipo', exportMeta: [['Ámbito', d.base]],
    countSuffix: d.truncated ? 'lista recortada por el límite de Ajustes' : null,
    toolbar: [h('button', { class: 'btn', disabled: !!v.revealing, title: 'Lee las claves de los equipos de la lista y las guarda en un Excel cifrado', onclick: exportKeys },
      v.revealing ? [spinner(), ` ${v.revealing.done}/${v.revealing.total}`] : [icon('key', 15), 'Exportar con claves'])],
    footer: '«Sin clave en AD» no siempre significa sin cifrar: puede que la directiva no obligue a guardar la copia en el directorio.',
  }));
  return wrap;
}

// ------------------------------------------------------------------ pestaña de la ficha
export function bitlockerTab(det) {
  const st = (det.bl ||= { keys: null, loading: false, error: null });
  if (!st.keys && !st.loading && !st.error) {
    st.loading = true;
    call('bitlocker_keys_of', { dn: det.dn }).then(x => { st.keys = x; }).catch(e => { st.error = errText(e); }).finally(() => { st.loading = false; changed(); });
  }
  if (st.loading || (!st.keys && !st.error)) return h('div', { class: 'card empty' }, spinner(), ' Buscando claves de recuperación…');
  if (st.error) return h('div', { class: 'err' }, st.error);
  if (!st.keys.length) return h('div', { class: 'card empty' }, 'Este equipo no tiene ninguna clave de recuperación de BitLocker guardada en AD.');
  const v = V();
  return h('div', { class: 'card' }, h('h3', null, `Claves de recuperación (${st.keys.length})`),
    h('div', { class: 'kv blkeys' }, st.keys.map(k => {
      const r = v.pw[k.dn.toLowerCase()];
      return h('div', { style: { alignItems: 'center' } },
        h('span', null, h('span', { class: 'mono', style: { color: 'var(--text)', display: 'block' } }, k.keyId), h('span', { class: 'small', style: { display: 'block' } }, `Creada ${k.created.t || '—'}`)),
        r && !r.password ? h('span', { class: 'small muted' }, r.note)
          : secretBox(r?.password ?? null, { label: 'Clave de recuperación', onReveal: async () => { const x = await revealKey(k.dn); if (x && !x.password) changed(); return x?.password ?? null; } }));
    })),
    h('div', { class: 'small muted', style: { padding: '10px 16px' } }, 'Mostrar o copiar una clave queda anotado en el Registro. El ID de clave es el que aparece en la pantalla de recuperación del equipo.'));
}
