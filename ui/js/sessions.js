// Sesiones abiertas: quién está conectado en cada equipo y en qué equipos está cada usuario.
import { call, listen } from './api.js';
import { h, icon, errText, spinner } from './dom.js';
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

const stateCell = r => r.error ? { t: 'Sin respuesta', tone: 'neu' } : r.users.length ? { t: `${r.users.length} sesión${r.users.length === 1 ? '' : 'es'}`, tone: 'ok' } : { t: 'Sin sesiones', tone: 'neu' };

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
export function computerSessionsTab(det) {
  const st = (det.sess ||= { data: null, loading: false, error: null });
  const load = () => {
    st.loading = true; st.error = null; changed();
    call('sessions_of_computer', { dn: det.dn }).then(x => { st.data = x; }).catch(e => { st.error = errText(e); }).finally(() => { st.loading = false; changed(); });
  };
  if (!st.data && !st.loading && !st.error) load();
  if (st.loading) return h('div', { class: 'card empty' }, spinner(), ' Preguntando al equipo…');
  if (st.error) return h('div', { class: 'err' }, st.error);
  const r = st.data;
  return h('div', { class: 'card' }, h('h3', null, 'Usuarios con sesión ahora'),
    r.error ? h('div', { class: 'note', style: { margin: '12px 16px' } }, `No se pudo consultar ${r.host || r.name}: ${r.error}.`)
      : r.users.length ? h('div', { class: 'list' }, r.users.map(u => h('a', { tabindex: 0, onclick: () => u.dn && openDetail(u.dn) }, h('span', null, u.name || u.account), h('span', { class: 'small muted mono' }, u.account))))
        : h('div', { class: 'empty' }, 'No hay nadie con sesión iniciada en este equipo.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn sm', onclick: load }, icon('refresh', 14), 'Volver a consultar'), h('span', { class: 'small muted' }, `Respuesta en ${(r.ms / 1000).toFixed(1).replace('.', ',')} s`)));
}

export function userComputersTab(det) {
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

