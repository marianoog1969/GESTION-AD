// Bloqueos e inicios erróneos: quién falla la contraseña, cuándo, en qué controlador y desde qué equipo.
import { call } from './api.js';
import { h, icon, spinner, fmtDate, errText, toast, chip } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { dataTable, tableState, viewHead, kpi } from './table.js';
import { openDetail } from './detail.js';
import { lockoutSource } from './insight.js';

export const ago = d => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`;
};
const low = s => (s || '').toLowerCase();

// ---------------------------------------------------------------- bloqueos leídos en el PDC (4740)
// Leer el registro del PDC puede tardar, así que se guarda cinco minutos y lo comparten Inicio, listas y fichas.
const FRESH = 5 * 60000;
const L = () => (S.lockLog ||= { data: null, days: 0, at: 0, p: null, pDays: 0 });

/** Pide los bloqueos de los últimos `days` días si no se tienen ya. Devuelve la promesa con el resultado. */
export function loadLockLog({ days = 7, force = false } = {}) {
  const l = L();
  if (l.p && l.pDays >= days) return l.p;
  if (!force && l.data && l.days >= days && Date.now() - l.at < FRESH) return Promise.resolve(l.data);
  l.pDays = days;
  const p = call('lockout_log', { days })
    .catch(e => ({ pdc: null, events: [], error: errText(e), complete: false }))
    .then(r => {
      if (S.lockLog === l && l.p === p) { l.data = r; l.days = days; l.at = Date.now(); l.p = null; changed(); }
      return r;
    });
  l.p = p;
  return p;
}

/** Lo que se sabe del origen de los bloqueos de una cuenta: { caller, at, more } o null. */
export function originOf(sam) {
  const ev = (L().data?.events || []).filter(e => low(e.account) === low(sam) && e.caller);
  if (!ev.length) return null;
  return { caller: ev[0].caller, at: ev[0].at, more: new Set(ev.map(e => low(e.caller))).size - 1 };
}

/** Abre la ficha de un equipo por su nombre. */
export async function openComputer(name) {
  try {
    const hit = (await call('global_search', { text: name })).find(x => x.kind === 'computer' && low(x.name) === low(name));
    if (hit) openDetail(hit.dn);
    else toast(`${name} no está en el dominio: puede ser un móvil, un equipo de fuera o un servidor de correo.`, { ms: 7000 });
  } catch (e) { toast(errText(e), true); }
}

export const pcLink = name => h('button', { class: 'pclink', title: `Abrir la ficha de ${name}`, onclick: e => { e.stopPropagation(); openComputer(name); } }, icon('computer', 13), name);

/** Equipo de origen de una cuenta, o por qué no se sabe. */
export function originNode(sam) {
  const l = L();
  const o = originOf(sam);
  if (o) return h('span', { class: 'row', style: { gap: '6px', flexWrap: 'nowrap' } }, pcLink(o.caller), o.more > 0 ? h('span', { class: 'small muted', title: 'También se ha bloqueado desde otros equipos' }, `+${o.more}`) : null);
  if (l.p) return h('span', { class: 'small muted' }, spinner(), ' buscando…');
  if (l.data?.error) return h('span', { class: 'small muted', title: l.data.error }, 'No se pudo leer');
  return h('span', { class: 'muted' }, '—');
}

/** Franja de la ficha de un usuario bloqueado: desde qué equipo se bloqueó. */
export function originBanner(o, sam) {
  loadLockLog();
  const l = L();
  const org = originOf(sam);
  const more = h('button', { class: 'btn sm', onclick: () => lockoutSource(o) }, 'Ver el detalle');
  if (org) return h('div', { class: 'lk-hint' }, icon('computer', 18), h('div', { class: 'grow' }, h('div', { class: 'row', style: { gap: '6px' } }, h('b', null, 'Bloqueada desde'), pcLink(org.caller)), h('div', { class: 'small' }, `${fmtDate(new Date(org.at))} · ${ago(org.at)}`)), more);
  if (l.p) return h('div', { class: 'lk-hint' }, spinner(), h('div', { class: 'grow small' }, 'Buscando desde qué equipo se bloqueó…'));
  return h('div', { class: 'lk-hint' }, icon('alert', 18), h('div', { class: 'grow' }, h('b', null, 'No se sabe desde qué equipo se bloqueó'),
    h('div', { class: 'small' }, l.data?.error || 'El controlador principal no guarda ningún bloqueo de esta cuenta en los últimos 7 días.')), more);
}

/** Nota con lo que hay que pedir cuando no se puede leer el registro de seguridad. */
export function logHelp(error) {
  return h('div', { class: 'note' }, h('b', null, 'No se puede ver el equipo de origen. '), `${error}. `,
    'Pide al administrador del dominio que añada tu cuenta al grupo «Lectores del registro de eventos» (Event Log Readers) del dominio. El resto de la pantalla no lo necesita.');
}

// ---------------------------------------------------------------- vista
const PERIODS = [[24, '24 horas'], [168, '7 días'], [720, '30 días']];
const V = () => (S.lockouts ||= { hours: 24, data: null, loading: false, error: null, at: null, mode: 'user', only: null, tbl: tableState(), ptbl: tableState() });

async function load(force = false) {
  const v = V();
  if (v.loading) return;
  v.loading = true; v.error = null; changed();
  loadLockLog({ days: v.hours > 168 ? 30 : 7, force });
  const hours = v.hours;
  try { v.data = await call('bad_logons', { hours }); v.at = new Date(); } catch (e) { v.error = errText(e); }
  v.loading = false;
  if (S.lockouts === v && v.hours !== hours) { v.data = null; load(); return; }
  changed();
}

export function openLockouts(only = null) {
  const v = V();
  v.only = only; v.mode = 'user';
  S.view = 'bloqueos'; S.detail = null;
  changed();
}

export function renderLockouts() {
  const v = V();
  if (S.domain && !v.data && !v.loading && !v.error) setTimeout(() => load());
  const periodSel = h('select', { class: 'select', 'aria-label': 'Periodo', onchange: e => { v.hours = +e.target.value; v.data = null; v.error = null; if (!v.loading) load(); else changed(); } },
    PERIODS.map(([n, l]) => h('option', { value: String(n) }, `Últimos ${l}`.replace('Últimos 24', 'Últimas 24'))));
  periodSel.value = String(v.hours);
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    viewHead('Bloqueos e inicios erróneos', `Usuarios de ${scopeName()} que han fallado la contraseña o están bloqueados, y el equipo desde el que se bloquearon. Se pregunta a todos los controladores, porque cada uno solo cuenta sus fallos.`,
      [periodSel, h('button', { class: 'btn', disabled: v.loading, onclick: () => load(true) }, v.loading ? spinner() : icon('refresh', 14), 'Actualizar')]));
  if (v.error) { wrap.append(h('div', { class: 'err' }, v.error)); return wrap; }
  if (!v.data) { wrap.append(h('div', { class: 'card empty' }, spinner(), ' Preguntando a todos los controladores de dominio…')); return wrap; }

  const l = L();
  const { rows, silent, dcs } = v.data;
  const since = Date.now() - v.hours * 3600000;
  const mine = new Map(rows.map(r => [low(r.sam), r]));
  const events = (l.data?.events || []).filter(e => e.caller && mine.has(low(e.account)) && +new Date(e.at) >= since);
  const byPc = new Map();
  for (const e of events) {
    const k = low(e.caller);
    if (!byPc.has(k)) byPc.set(k, { pc: e.caller, n: 0, last: e.at, users: new Map() });
    const p = byPc.get(k);
    p.n++; if (e.at > p.last) p.last = e.at;
    p.users.set(low(e.account), mine.get(low(e.account)));
  }
  const locked = rows.filter(r => r.locked);
  const failing = rows.filter(r => r.lastBad && +new Date(r.lastBad) >= since);
  const pick = only => () => { v.mode = 'user'; v.only = v.only === only ? null : only; changed(); };
  wrap.append(h('div', { class: 'kpis' },
    kpi(locked.length, 'Bloqueadas ahora', 'pulsa para ver solo estas', locked.length ? 'bad' : 'ok', pick('locked'), v.mode === 'user' && v.only === 'locked'),
    kpi(failing.length, 'Con inicios erróneos', PERIODS.find(p => p[0] === v.hours)[1], failing.length ? 'warn' : 'ok', pick('failing'), v.mode === 'user' && v.only === 'failing'),
    kpi(l.p && !l.data ? '…' : l.data?.error ? '—' : byPc.size, 'Equipos que bloquean cuentas', l.data?.error ? 'sin permiso o sin respuesta' : 'pulsa para ver la lista', null, () => { v.mode = 'pc'; changed(); }, v.mode === 'pc'),
    kpi(`${dcs - silent.length}/${dcs}`, 'Controladores consultados', silent.length ? `sin respuesta: ${silent.slice(0, 4).join(', ')}${silent.length > 4 ? '…' : ''}` : 'han respondido todos', silent.length ? 'warn' : null)));
  if (l.data?.error) wrap.append(logHelp(l.data.error));
  else if (l.data && !l.data.complete) wrap.append(h('div', { class: 'note' }, 'El registro de seguridad del controlador principal es muy grande y no se ha leído entero: puede faltar el origen de los bloqueos más antiguos.'));
  wrap.append(h('div', { class: 'pills' },
    h('button', { class: 'pill' + (v.mode === 'user' ? ' on' : ''), onclick: () => { v.mode = 'user'; changed(); } }, 'Por usuario'),
    h('button', { class: 'pill' + (v.mode === 'pc' ? ' on' : ''), onclick: () => { v.mode = 'pc'; changed(); } }, 'Por equipo de origen'),
    v.mode === 'user' && v.only ? h('button', { class: 'btn sm ghost', onclick: () => { v.only = null; changed(); } }, icon('x', 13), v.only === 'locked' ? 'Solo bloqueadas' : 'Solo con inicios erróneos') : null));
  const meta = [['Ámbito', scopeName()], ['Periodo', PERIODS.find(p => p[0] === v.hours)[1]]];
  const time = d => (d ? { t: `${fmtDate(new Date(d))} · ${ago(d)}`, k: d } : { t: '—', k: '' });

  if (v.mode === 'pc') {
    const cols = [
      { id: 'pc', label: 'Equipo de origen', get: p => p.pc, node: p => pcLink(p.pc) },
      { id: 'n', label: 'Bloqueos', get: p => ({ t: String(p.n), k: String(p.n).padStart(6, '0') }) },
      { id: 'users', label: 'Cuentas que bloquea', get: p => [...p.users.values()].map(u => u.name).join(', '),
        node: p => h('span', { class: 'row', style: { gap: '4px 12px' } }, [...p.users.values()].map(u => h('a', { href: '#', onclick: e => { e.preventDefault(); e.stopPropagation(); openDetail(u.dn); } }, u.name))) },
      { id: 'last', label: 'Último bloqueo', get: p => time(p.last) },
    ];
    wrap.append(dataTable(v.ptbl, cols, [...byPc.values()].sort((a, b) => b.n - a.n), { onOpen: p => openComputer(p.pc), exportTitle: 'Equipos que bloquean cuentas', exportMeta: meta,
      emptyText: l.p ? 'Leyendo el registro del controlador principal…' : l.data?.error ? 'Sin acceso al registro de seguridad no se sabe qué equipo bloquea.' : 'Ningún equipo ha bloqueado cuentas de tu ámbito en este periodo.' }));
    return wrap;
  }
  const cols = [
    { id: 'name', label: 'Usuario', get: r => r.name },
    { id: 'sam', label: 'Cuenta', mono: true, get: r => r.sam },
    { id: 'state', label: 'Estado', get: r => r.locked ? { t: 'Bloqueada', tone: 'bad' } : r.disabled ? { t: 'Deshabilitada', tone: 'neu' } : { t: 'Sin bloquear', tone: 'ok' } },
    { id: 'last', label: 'Último inicio erróneo', get: r => time(r.lastBad) },
    { id: 'n', label: 'Fallos seguidos', get: r => ({ t: String(r.count), k: String(r.count).padStart(6, '0') }), node: r => chip(String(r.count), r.count >= 3 ? 'bad' : r.count ? 'warn' : 'neu') },
    { id: 'origin', label: 'Bloqueada desde', get: r => originOf(r.sam)?.caller || '', node: r => originNode(r.sam) },
    { id: 'dc', label: 'Controlador', get: r => r.lastBadDc },
    { id: 'why', label: '', noExport: true, get: () => '', node: r => h('button', { class: 'btn sm', title: 'Intentos uno a uno y equipo de origen', onclick: e => { e.stopPropagation(); lockoutSource({ dn: r.dn, name: r.name }); } }, 'Detalle') },
  ];
  const shown = v.only === 'locked' ? locked : v.only === 'failing' ? failing : rows;
  wrap.append(dataTable(v.tbl, cols, shown, { onOpen: r => openDetail(r.dn), objects: { kind: () => 'user', name: r => r.name }, exportTitle: 'Bloqueos e inicios erróneos', exportMeta: meta,
    countSuffix: v.at ? `a las ${v.at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : null,
    emptyText: 'Nadie de tu ámbito ha fallado la contraseña en este periodo. ✓' }));
  return wrap;
}
