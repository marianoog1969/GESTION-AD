// Sesiones abiertas: quién está conectado en cada equipo y en qué equipos está cada usuario.
import { call, listen } from './api.js';
import { h, icon, errText, spinner, askConfirm, toast } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { dataTable, tableState, viewHead, kpi } from './table.js';
import { openDetail } from './detail.js';

const V = () => (S.sessions ||= { scope: { type: 'managed' }, data: null, loading: false, error: null, progress: null, mode: 'pc', tbl: tableState(), utbl: tableState(), at: null });

/** Recorre los equipos del ámbito (se reutiliza en la ficha de usuario). */
export async function scanSessions() {
  const v = V();
  if (v.loading) return;
  v.loading = true; v.error = null; v.progress = { done: 0, total: 0 }; changed();
  const stop = await listen('sessions-progress', ([done, total]) => { v.progress = { done, total }; changed(); });
  try { v.data = await call('sessions_scan', { scope: v.scope }); v.at = new Date(); } catch (e) { v.error = errText(e); }
  stop?.();
  v.loading = false; v.progress = null; v.cancelling = false; changed();
}

const userLink = u => u.dn
  ? h('a', { href: '#', onclick: e => { e.preventDefault(); e.stopPropagation(); openDetail(u.dn); } }, u.name || u.account)
  : h('span', { class: 'mono' }, u.account);

const stateCell = r => r.error ? { t: 'Sin respuesta', tone: 'neu' } : r.users.length ? { t: `${r.users.length} ${r.users.length === 1 ? 'sesión' : 'sesiones'}`, tone: 'ok' } : { t: 'Sin sesiones', tone: 'neu' };

function progressBox(v) {
  const p = v.progress || { done: 0, total: 0 };
  const pct = p.total ? Math.round(p.done * 100 / p.total) : 0;
  return h('div', { class: 'card', style: { padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' } },
    h('div', { class: 'row' }, spinner(), p.total ? `Preguntando a los equipos… ${p.done} de ${p.total}` : 'Buscando equipos del ámbito…'),
    h('div', { class: 'bar' }, h('span', { style: { width: `${pct}%` } })),
    h('div', { class: 'row' }, h('span', { class: 'small muted grow' }, 'Los equipos apagados se descartan en 1,5 s; los que no responden, en 12 s.'),
      h('button', { class: 'btn sm', disabled: !!v.cancelling, onclick: () => { v.cancelling = true; call('cancel_running').catch(() => {}); changed(); } }, v.cancelling ? 'Cancelando…' : 'Cancelar')));
}

export function renderSessions() {
  const v = V();
  const scopeSel = h('select', { class: 'select', 'aria-label': 'Ámbito', onchange: e => { v.scope = { type: e.target.value }; v.data = null; changed(); } },
    h('option', { value: 'managed' }, `Mi ámbito (${scopeName()})`), h('option', { value: 'domain' }, 'Todo el dominio'));
  scopeSel.value = v.scope.type;
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    viewHead('Sesiones abiertas', 'Pregunta a cada equipo habilitado quién tiene sesión iniciada (interactiva, remota o de servicio). Necesita que el equipo esté encendido, accesible por red (puerto 445) y que tu cuenta sea administradora en él.',
      [h('span', { class: 'small muted' }, 'Ámbito'), scopeSel,
        h('button', { class: 'btn pri', disabled: v.loading, onclick: scanSessions }, icon(v.data ? 'refresh' : 'play', 14), v.data ? 'Volver a consultar' : 'Consultar equipos')]));
  if (v.loading) { wrap.append(progressBox(v)); return wrap; }
  if (v.error) { wrap.append(h('div', { class: 'err' }, v.error)); return wrap; }
  if (!v.data) { wrap.append(h('div', { class: 'card empty' }, 'Pulsa «Consultar equipos» para ver quién está conectado en cada equipo.')); return wrap; }
  const d = v.data;
  const answered = d.filter(r => !r.error);
  const withUsers = answered.filter(r => r.users.length);
  const byUser = new Map();
  for (const r of d) for (const u of r.users) {
    const k = (u.dn || u.account).toLowerCase();
    if (!byUser.has(k)) byUser.set(k, { user: u, pcs: [] });
    byUser.get(k).pcs.push(r);
  }
  wrap.append(h('div', { class: 'kpis' },
    kpi(d.length, 'Equipos consultados', v.at ? `a las ${v.at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : null),
    kpi(withUsers.length, 'Con sesión abierta', null, 'ok'),
    kpi(byUser.size, 'Usuarios conectados'),
    kpi(d.length - answered.length, 'Sin respuesta', 'apagados, sin acceso o sin permisos', d.length - answered.length ? 'warn' : null)));
  wrap.append(h('div', { class: 'pills' },
    h('button', { class: 'pill' + (v.mode === 'pc' ? ' on' : ''), onclick: () => { v.mode = 'pc'; changed(); } }, 'Por equipo'),
    h('button', { class: 'pill' + (v.mode === 'user' ? ' on' : ''), onclick: () => { v.mode = 'user'; changed(); } }, 'Por usuario')));
  const meta = [['Ámbito', v.scope.type === 'domain' ? 'Todo el dominio' : scopeName()]];
  if (v.mode === 'pc') {
    const cols = [
      { id: 'pc', label: 'Equipo', get: r => r.name },
      { id: 'users', label: 'Usuarios con sesión', get: r => r.users.map(u => u.account).join(', '), node: r => r.users.length ? h('span', { class: 'row', style: { gap: '4px 10px' } }, r.users.map(userLink)) : h('span', { class: 'muted' }, '—') },
      { id: 'state', label: 'Estado', get: stateCell },
      { id: 'why', label: 'Detalle', get: r => r.error || '' },
    ];
    wrap.append(dataTable(v.tbl, cols, d, { onOpen: r => openDetail(r.dn, 'sesiones'), objects: { kind: () => 'computer', name: r => r.name }, exportTitle: 'Sesiones por equipo', exportMeta: meta }));
  } else {
    const rows = [...byUser.values()];
    const cols = [
      { id: 'user', label: 'Usuario', get: x => x.user.name || x.user.account, node: x => userLink(x.user) },
      { id: 'acc', label: 'Cuenta', mono: true, get: x => x.user.account },
      { id: 'n', label: 'Nº equipos', get: x => ({ t: String(x.pcs.length), k: String(x.pcs.length).padStart(5, '0') }) },
      { id: 'pcs', label: 'Equipos', get: x => x.pcs.map(p => p.name).join(', ') },
    ];
    wrap.append(dataTable(v.utbl, cols, rows, { onOpen: x => x.user.dn && openDetail(x.user.dn, 'equipos'), exportTitle: 'Equipos por usuario', exportMeta: meta, emptyText: 'Nadie tiene sesión en los equipos que respondieron.' }));
  }
  return wrap;
}

// ------------------------------------------------------------------ pestañas de la ficha
const when = iso => (iso ? new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/** Historial guardado en este equipo: quién se ha visto con sesión, cuándo por primera y última vez. */
function historyCard(st, args, mode) {
  if (!st.hist && !st.histLoading) {
    st.histLoading = true;
    call('session_history', args).then(x => { st.hist = x; }).catch(e => { st.histErr = errText(e); }).finally(() => { st.histLoading = false; changed(); });
  }
  const rows = st.hist || [];
  return h('div', { class: 'card' }, h('h3', null, mode === 'pc' ? `Historial de sesiones en este equipo (${rows.length})` : `Equipos donde se le ha visto (${rows.length})`),
    st.histErr ? h('div', { class: 'err', style: { margin: '12px 16px' } }, st.histErr)
      : st.histLoading && !st.hist ? h('div', { class: 'empty' }, spinner(), ' Leyendo el historial…')
        : rows.length ? h('div', { class: 'tbl-wrap', style: { minHeight: 0 } }, h('table', { class: 't' },
          h('thead', null, h('tr', null, h('th', null, mode === 'pc' ? 'Usuario' : 'Equipo'), h('th', null, 'Última vez'), h('th', null, 'Primera vez'), h('th', null, 'Veces'))),
          h('tbody', null, rows.map(x => h('tr', { tabindex: 0, onclick: () => { const t = mode === 'pc' ? x.userDn : x.computerDn; if (t) openDetail(t, mode === 'pc' ? 'resumen' : 'sesiones', { nested: true }); } },
            h('td', null, mode === 'pc' ? (x.userName || x.account) : x.computer, mode === 'pc' ? h('span', { class: 'small muted mono' }, ` ${x.account}`) : null),
            h('td', null, when(x.lastSeen)), h('td', null, when(x.firstSeen)), h('td', null, String(x.times)))))))
          : h('div', { class: 'empty' }, 'Aún no hay historial. Se va llenando cada vez que la consola consulta las sesiones (en la ficha o en «Sesiones abiertas»).'),
    h('div', { class: 'small muted', style: { padding: '8px 16px 12px' } }, 'El historial se guarda solo en este equipo y recoge lo que la consola ha visto al consultar, no todos los inicios de sesión.'));
}

export function computerSessionsTab(det) {
  const st = (det.sess ||= { data: null, loading: false, error: null });
  const load = () => {
    st.loading = true; st.error = null; changed();
    call('sessions_of_computer', { dn: det.dn }).then(x => { st.data = x; }).catch(e => { st.error = errText(e); }).finally(() => { st.loading = false; st.hist = null; changed(); });
  };
  if (!st.data && !st.loading && !st.error) load();
  const hist = historyCard(st, { computer: det.dn, user: null }, 'pc');
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } });
  if (st.loading) return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } }, h('div', { class: 'card empty' }, spinner(), ' Preguntando al equipo…'), hist);
  if (st.error) return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } }, h('div', { class: 'err' }, st.error), hist);
  const r = st.data;
  wrap.append(h('div', { class: 'card' }, h('h3', null, 'Usuarios con sesión ahora'),
    r.error ? h('div', { class: 'note', style: { margin: '12px 16px' } }, `No se pudo consultar ${r.host || r.name}: ${r.error}.`)
      : r.users.length ? h('div', { class: 'list' }, r.users.map(u => h('a', { tabindex: 0, onclick: () => u.dn && openDetail(u.dn) }, h('span', null, u.name || u.account), h('span', { class: 'small muted mono' }, u.account))))
        : h('div', { class: 'empty' }, 'No hay nadie con sesión iniciada en este equipo.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn sm', onclick: load }, icon('refresh', 14), 'Volver a consultar'), h('span', { class: 'small muted' }, `Respuesta en ${(r.ms / 1000).toFixed(1).replace('.', ',')} s`))), hist);
  return wrap;
}

export function userComputersTab(det) {
  const hst = (det.uhist ||= {});
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } }, userNow(det), historyCard(hst, { computer: null, user: det.dn }, 'user'));
}

function userNow(det) {
  const v = V();
  if (v.loading) return progressBox(v);
  if (v.error) return h('div', { class: 'err' }, v.error);
  if (!v.data) return h('div', { class: 'card', style: { padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'flex-start' } },
    h('div', null, 'Para saber en qué equipos tiene sesión este usuario hay que preguntar a los equipos de tu ámbito (puede tardar un poco).'),
    h('button', { class: 'btn pri', onclick: scanSessions }, icon('play', 14), `Consultar los equipos de ${v.scope.type === 'domain' ? 'todo el dominio' : scopeName()}`));
  const dn = det.dn.toLowerCase();
  const pcs = v.data.filter(r => r.users.some(u => (u.dn || '').toLowerCase() === dn));
  const silent = v.data.filter(r => r.error).length;
  return h('div', { class: 'card' }, h('h3', null, `Equipos con sesión de este usuario (${pcs.length})`),
    pcs.length ? h('div', { class: 'list' }, pcs.map(r => h('a', { tabindex: 0, onclick: () => openDetail(r.dn, 'sesiones') }, h('span', null, r.name), h('span', { class: 'small muted mono' }, r.host))))
      : h('div', { class: 'empty' }, 'No tiene sesión en ninguno de los equipos que respondieron.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn sm', onclick: scanSessions }, icon('refresh', 14), 'Volver a consultar'),
      h('span', { class: 'small muted' }, `${v.data.length} equipos consultados${v.at ? ' a las ' + v.at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : ''}${silent ? ` · ${silent} sin respuesta` : ''}`)));
}


// ---------------------------------------------------------------- historial completo
const HV = () => (S.history ||= { rows: null, loading: false, error: null, tbl: tableState() });

async function loadHistory() {
  const v = HV();
  v.loading = true; v.error = null; changed();
  try { v.rows = await call('session_history', { computer: null, user: null }); } catch (e) { v.error = errText(e); }
  v.loading = false; changed();
}

export function renderHistory() {
  const v = HV();
  if (!v.rows && !v.loading && !v.error) loadHistory();
  const clear = async days => {
    const ok = await askConfirm(days ? `¿Borrar del historial lo que no se ha visto en los últimos ${days} días?` : '¿Borrar todo el historial de sesiones de este equipo?', 'Borrar');
    if (!ok) return;
    try { const n = await call('session_history_clear', { olderThanDays: days }); toast(`${n} registro${n === 1 ? '' : 's'} borrado${n === 1 ? '' : 's'}`); loadHistory(); }
    catch (e) { toast(errText(e), true); }
  };
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    viewHead('Historial de sesiones', 'Quién se ha visto con sesión en cada equipo. Se guarda en este equipo cada vez que la consola consulta sesiones (en la ficha de un equipo o en «Sesiones abiertas»).',
      [h('button', { class: 'btn', onclick: loadHistory }, icon('refresh', 14), 'Actualizar'),
        h('button', { class: 'btn', onclick: () => clear(180) }, icon('trash', 14), 'Borrar lo de hace +180 días'),
        h('button', { class: 'btn ghost', onclick: () => clear(null) }, 'Borrar todo')]));
  if (v.loading && !v.rows) { wrap.append(h('div', { class: 'card empty' }, spinner(), ' Leyendo el historial…')); return wrap; }
  if (v.error) { wrap.append(h('div', { class: 'err' }, v.error)); return wrap; }
  const cols = [
    { id: 'equipo', label: 'Equipo', get: r => r.computer },
    { id: 'usuario', label: 'Usuario', get: r => r.userName || r.account },
    { id: 'cuenta', label: 'Cuenta', mono: true, get: r => r.account },
    { id: 'ultima', label: 'Última vez', get: r => ({ t: when(r.lastSeen), k: r.lastSeen }) },
    { id: 'primera', label: 'Primera vez', get: r => ({ t: when(r.firstSeen), k: r.firstSeen }) },
    { id: 'veces', label: 'Veces', get: r => ({ t: String(r.times), k: String(r.times).padStart(8, '0') }) },
  ];
  wrap.append(dataTable(v.tbl, cols, v.rows || [], {
    onOpen: r => openDetail(r.computerDn, 'sesiones'),
    emptyText: 'Aún no hay historial. Consulta las sesiones de un equipo o usa «Sesiones abiertas» para empezar a llenarlo.',
    exportTitle: 'Historial de sesiones',
  }));
  return wrap;
}
