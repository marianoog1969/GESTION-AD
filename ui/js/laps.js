// LAPS: listado de equipos con su contraseña de administrador local y pestaña en la ficha de equipo.
import { call } from './api.js';
import { h, icon, chip, toast, errText, spinner, secretBox, askConfirm } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { dataTable, tableState, exportRows, filteredRows, pool, viewHead, kpi } from './table.js';
import { openDetail } from './detail.js';

const V = () => (S.laps ||= { scope: { type: 'managed' }, data: null, loading: false, error: null, tbl: tableState(), pw: {}, revealing: null });

async function load() {
  const v = V();
  v.loading = true; v.error = null; changed();
  try { v.data = await call('laps_list', { scope: v.scope }); } catch (e) { v.error = errText(e); v.data = null; }
  v.loading = false; changed();
}

/** Lee (y deja en el registro) la contraseña LAPS de un equipo. */
export async function revealLaps(dn) {
  const v = V();
  try {
    const d = await call('laps_get', { dn, reveal: true });
    v.pw[dn.toLowerCase()] = d;
    return d;
  } catch (e) { toast(errText(e), true); return null; }
}

function pwText(d) {
  if (!d) return null;
  return d.current ? d.current.password : null;
}

export function renderLaps() {
  const v = V();
  if (!v.data && !v.loading && !v.error && S.domain) load();
  const scopeSel = h('select', { class: 'select', 'aria-label': 'Ámbito', onchange: e => { v.scope = { type: e.target.value }; v.data = null; load(); } },
    h('option', { value: 'managed' }, `Mi ámbito (${scopeName()})`), h('option', { value: 'domain' }, 'Todo el dominio'));
  scopeSel.value = v.scope.type;
  const head = viewHead('Contraseñas del administrador local (LAPS)',
    'Las contraseñas están ocultas: cada vez que muestras o copias una queda anotado en el Registro. Se admiten Windows LAPS (también cifrada) y LAPS heredado.',
    [h('span', { class: 'small muted' }, 'Ámbito'), scopeSel, h('button', { class: 'btn', onclick: load }, icon('refresh', 14), 'Actualizar')]);
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } }, head);
  if (v.loading) { wrap.append(h('div', { class: 'card empty' }, spinner(), ' Leyendo equipos…')); return wrap; }
  if (v.error) { wrap.append(h('div', { class: 'err' }, v.error)); return wrap; }
  if (!v.data) { wrap.append(h('div', { class: 'card empty' }, 'Esperando la conexión con el dominio…')); return wrap; }
  const d = v.data;
  const n = k => d.rows.filter(r => r.kind === k).length;
  // Pulsar una cifra deja solo esos equipos; pulsarla otra vez los enseña todos.
  const pick = k => { v.only = v.only === k ? null : k; v.tbl.page = 0; changed(); };
  const rows = !v.only ? d.rows : d.rows.filter(r => v.only === 'expired' ? r.state.tone === 'warn' : r.kind === v.only);
  const expired = d.rows.filter(r => r.state.tone === 'warn').length;
  const schemaNote = !d.schemaWindows && !d.schemaLegacy
    ? h('div', { class: 'err' }, 'El esquema del dominio no tiene atributos de LAPS: ninguna variante está desplegada.')
    : null;
  wrap.append(h('div', { class: 'kpis' },
    kpi(d.rows.length, 'Todos', 'Todos los equipos del ámbito', null, () => pick(null), !v.only),
    kpi(n('windows'), 'Con Windows LAPS', d.schemaWindows ? null : 'esquema sin Windows LAPS', null, () => pick('windows'), v.only === 'windows'),
    kpi(n('legacy'), 'Con LAPS heredado', d.schemaLegacy ? null : 'esquema sin LAPS heredado', null, () => pick('legacy'), v.only === 'legacy'),
    kpi(n('none'), 'Sin LAPS', null, n('none') ? 'bad' : null, () => pick('none'), v.only === 'none'),
    kpi(expired, 'Caducadas sin renovar', 'el equipo no ha rotado la contraseña', expired ? 'warn' : null, () => pick('expired'), v.only === 'expired')));
  if (schemaNote) wrap.append(schemaNote);

  const cols = [
    { id: 'name', label: 'Equipo', get: r => r.name },
    { id: 'os', label: 'Sistema operativo', get: r => r.os },
    { id: 'kind', label: 'LAPS', get: r => r.kindLabel },
    { id: 'exp', label: 'Caduca', get: r => r.expires },
    { id: 'state', label: 'Estado', get: r => r.state },
    { id: 'pw', label: 'Contraseña', noExport: true, get: () => '', node: r => r.kind === 'none' ? h('span', { class: 'muted small' }, '—') : pwCell(r) },
  ];
  const revealAll = async () => {
    const list = filteredRows(v.tbl, cols, rows).filter(r => r.kind !== 'none');
    if (!list.length) return toast('No hay equipos con LAPS en la lista', true);
    if (!(await askConfirm(`Se leerán las contraseñas de ${list.length} equipos y se exportarán a un Excel cifrado. Cada lectura queda en el Registro. ¿Continuar?`, 'Continuar'))) return;
    v.revealing = { done: 0, total: list.length }; changed();
    await pool(list, 6, r => v.pw[r.dn.toLowerCase()] ? null : call('laps_get', { dn: r.dn, reveal: true }).then(x => { v.pw[r.dn.toLowerCase()] = x; }), (done, total) => { v.revealing = { done, total }; changed(); });
    v.revealing = null; changed();
    const ecols = [...cols.filter(c => !c.noExport),
      { id: 'acc', label: 'Cuenta', get: r => v.pw[r.dn.toLowerCase()]?.current?.account || '' },
      { id: 'pwd', label: 'Contraseña', get: r => pwText(v.pw[r.dn.toLowerCase()]) || (v.pw[r.dn.toLowerCase()]?.note ? 'Sin acceso' : '') },
      { id: 'dn', label: 'DN', get: r => r.dn }];
    exportRows('Contraseñas LAPS', [['Ámbito', d.base]], ecols, list, 'xlsx', true);
  };
  wrap.append(dataTable(v.tbl, cols, rows, {
    onOpen: r => openDetail(r.dn, 'laps'),
    objects: { kind: () => 'computer', name: r => r.name },
    exportTitle: 'Estado LAPS', exportMeta: [['Ámbito', d.base]],
    countSuffix: d.truncated ? 'lista recortada por el límite de Ajustes' : null,
    toolbar: [h('button', { class: 'btn', disabled: !!v.revealing, title: 'Lee las contraseñas de la lista filtrada y las guarda en un Excel cifrado', onclick: revealAll },
      v.revealing ? [spinner(), ` ${v.revealing.done}/${v.revealing.total}`] : [icon('key', 15), 'Exportar con contraseñas'])],
    footer: 'Pulsa una fila para abrir la ficha del equipo.',
  }));
  return wrap;
}

function pwCell(r) {
  const v = V();
  const d = v.pw[r.dn.toLowerCase()];
  if (d && !d.current) return h('span', { class: 'small muted', title: d.note || '' }, 'Sin acceso');
  return secretBox(pwText(d), { onReveal: async () => { const x = await revealLaps(r.dn); if (x && !x.current) { toast(x.note || 'Sin contraseña', true); changed(); return null; } return pwText(x); } });
}

// ------------------------------------------------------------------ pestaña de la ficha
export function lapsTab(det) {
  const st = (det.laps ||= { data: null, loading: false, error: null, revealed: null });
  if (!st.data && !st.loading && !st.error) {
    st.loading = true;
    call('laps_get', { dn: det.dn, reveal: false }).then(x => { st.data = x; }).catch(e => { st.error = errText(e); }).finally(() => { st.loading = false; changed(); });
  }
  if (st.loading || (!st.data && !st.error)) return h('div', { class: 'card empty' }, spinner(), ' Leyendo LAPS…');
  if (st.error) return h('div', { class: 'err' }, st.error);
  const d = st.revealed || st.data;
  const reveal = async () => {
    const x = await revealLaps(det.dn);
    if (x) { st.revealed = x; changed(); }
  };
  const rotate = async () => {
    if (!(await askConfirm(`¿Forzar el cambio de la contraseña LAPS de ${d.name}? Se marca como caducada y el equipo la renovará en su próximo ciclo de directiva (hasta 1 hora, o al ejecutar gpupdate). Queda en el Registro.`, 'Forzar cambio'))) return;
    try { st.data = await call('laps_rotate', { dn: det.dn }); st.revealed = null; toast('Contraseña marcada para cambio'); changed(); } catch (e) { toast(errText(e), true); }
  };
  const kv = (l, v) => v ? h('div', null, h('span', null, l), h('span', null, v)) : null;
  const cur = st.revealed?.current;
  const pwBlock = d.kind === 'none' ? null : h('div', { style: { padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' } },
    h('div', { class: 'small muted' }, cur?.account ? `Contraseña de ${cur.account}` : 'Contraseña del administrador local'),
    st.revealed
      ? (cur ? secretBox(cur.password, { big: true, shown: true }) : h('div', { class: 'err' }, st.revealed.note))
      : h('div', { class: 'row' }, h('span', { class: 'mono secret big' }, '••••••••••••'),
        h('button', { class: 'btn pri', onclick: reveal }, icon('eye', 14), 'Mostrar contraseña')),
    h('div', { class: 'small muted' }, 'Mostrarla o copiarla queda anotado en el Registro. Al copiarla se borra del portapapeles a los 30 s.'));
  const hist = st.revealed?.history?.length
    ? h('div', { class: 'card' }, h('h3', null, `Contraseñas anteriores (${st.revealed.history.length})`),
      h('div', { class: 'kv' }, st.revealed.history.map(p => h('div', null, h('span', null, p.updated || '—'), secretBox(p.password)))))
    : null;
  return h('div', { class: 'grid' },
    h('div', { class: 'card' }, h('h3', null, 'LAPS'),
      h('div', { class: 'kv' },
        h('div', null, h('span', null, 'Variante'), h('span', null, d.kindLabel + (d.encrypted || st.revealed?.encrypted ? ' · cifrada' : ''))),
        h('div', null, h('span', null, 'Estado'), chip(d.state.t, d.state.tone)),
        kv('Caduca', d.expires),
        kv('Última actualización', cur?.updated)),
      pwBlock,
      d.kind !== 'none' ? h('div', { class: 'actions' },
        h('button', { class: 'btn', disabled: !d.canRotate, title: d.canRotate ? 'Marca la contraseña como caducada' : 'Tus permisos no permiten cambiar la caducidad de LAPS en este equipo', onclick: rotate }, icon('refresh', 14), 'Forzar cambio de contraseña')) : null,
      d.kind === 'none' ? h('div', { class: 'note', style: { margin: '12px 16px' } }, 'Este equipo no publica contraseña LAPS. Revisa que la directiva de LAPS se aplique a su OU.') : null),
    hist);
}
