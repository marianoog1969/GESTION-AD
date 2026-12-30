// Inicio: resumen del ámbito con lo que requiere atención hoy y acceso directo a cada lista.
import { call, isDemo } from './api.js';
import { h, icon, errText, spinner, fmtDate, toast } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { tableState, pool } from './table.js';
import { openDetail } from './detail.js';
import { reload } from './admin.js';
import { objectMenu } from './ctxmenu.js';
import { prefs, setPref, recordTrend } from './prefs.js';
import { loadLockLog, originNode, openLockouts } from './lockouts.js';
import { changesCard, expiringCard, forgetInsight } from './insight.js';

// El resumen se pide en partes pequeñas, todas a la vez, y cada indicador se pinta en cuanto llega su parte.
// Mientras tanto se ven los valores de la última vez (guardados en este equipo), marcados como «actualizando».
const PARTS = ['locked', 'pwd', 'u_inactive', 'c_inactive', 'c_no_laps'];
const PART_OF = { u_locked: 'locked', u_pwd_soon: 'pwd', u_pwd_expired: 'pwd', u_inactive: 'u_inactive', c_inactive: 'c_inactive', c_no_laps: 'c_no_laps' };

const V = () => (S.home ||= { parts: {}, loading: false, at: null, audit: null, stale: false, snap: readSnap() });

const snapKey = () => `${S.domain?.locator?.dnsDomain || ''}|${scopeName()}`;
function readSnap() {
  const s = prefs().homeSnap;
  return s && s.key === snapKey() ? s : null;
}
function saveSnap(patch) {
  const cur = readSnap() || { key: snapKey(), counts: {}, metrics: {} };
  const next = { ...cur, ...patch, key: snapKey(), at: new Date().toISOString() };
  setPref('homeSnap', next);
  if (S.home) S.home.snap = next;
}

async function load() {
  const v = V();
  if (v.loading) return;
  v.loading = true; v.stale = false; v.snap = readSnap() || v.snap;
  forgetInsight();
  for (const p of PARTS) v.parts[p] = { ...(v.parts[p] || {}), loading: true, error: null };
  changed();
  call('audit_list', { limit: 8 }).then(a => { v.audit = a.slice(0, 8); }, () => { v.audit = []; }).finally(changed);
  await Promise.all(PARTS.map(async p => {
    try {
      const r = await call('home_part', { part: p });
      v.parts[p] = { data: r, loading: false, error: null };
      const metrics = Object.fromEntries(r.metrics.map(m => [m.id, { id: m.id, count: m.count, hint: m.hint, items: m.id === 'u_locked' ? m.items.slice(0, 50) : [] }]));
      saveSnap({ metrics: { ...(readSnap()?.metrics || {}), ...metrics }, ...(r.expiring ? { expiring: r.expiring.slice(0, 300) } : {}) });
    } catch (e) { v.parts[p] = { ...v.parts[p], loading: false, error: errText(e) }; }
    changed();
  }));
  const counts = {};
  for (const p of PARTS) for (const m of v.parts[p]?.data?.metrics || []) counts[m.id] = m.count;
  if (Object.keys(counts).length) {
    if (isDemo()) seedDemoTrend(counts);
    v.trend = recordTrend(counts);
  }
  v.at = new Date();
  v.loading = false; changed();
}

/** Indicador por id: el recién calculado o, mientras llega, el de la última vez. */
function metricOf(v, id) {
  const part = v.parts[PART_OF[id]];
  const fresh = part?.data?.metrics.find(m => m.id === id);
  if (fresh) return { m: fresh, old: false, part };
  if (part?.data) return { m: null, old: false, part }; // la parte llegó sin este indicador (p. ej. sin esquema LAPS)
  const s = v.snap?.metrics?.[id];
  return { m: s || null, old: true, part };
}

/** Recuento más reciente de un indicador, para la barra lateral: { n, at } o null si aún no se conoce. */
export function homeCount(id) {
  const s = readSnap();
  const m = s?.metrics?.[id];
  return m ? { n: m.count, at: +new Date(s.at) } : null;
}

/** Va a «Salud del ámbito» con la lista del indicador abierta. */
function goMetric(id) {
  const cur = S.health;
  if (!cur || cur.scope.type !== 'managed') S.health = { scope: { type: 'managed' }, data: null, loading: false, error: null, sel: null, tbl: tableState(), at: null };
  S.health.sel = id;
  S.health.tbl = tableState();
  S.view = 'salud';
  S.detail = null;
  changed();
  requestAnimationFrame(() => document.querySelector('.htab tr.open')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}

/** Modo demostración: inventa dos semanas de recuentos para que se vean los minigráficos. */
function seedDemoTrend(counts) {
  const t = prefs().trend || {};
  if (Object.keys(t).length > 2) return;
  const out = { ...t };
  for (let i = 13; i >= 1; i--) {
    const k = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    out[k] = Object.fromEntries(Object.entries(counts).map(([id, n], j) => [id, Math.max(0, Math.round(n + Math.sin((i + j * 3) / 2.2) * (1 + n / 3) + (i > 7 ? (j % 2 ? 2 : -1) : 0)))]));
  }
  setPref('trend', out);
}

/** Una barra por día (hoy, la última y marcada). Los días sin dato quedan vacíos. */
function daybars(vals) {
  const max = Math.max(1, ...vals.filter(x => x != null));
  return h('span', { class: 'daybars', role: 'img', 'aria-label': `Últimos días: ${vals.map(x => x ?? 'sin dato').join(', ')}` },
    vals.map(x => h('i', { class: x == null ? 'none' : null, style: { height: `${x ? Math.max(3, Math.round((x / max) * 18)) : 1}px` } })));
}

const TILES = [
  ['u_locked', 'Cuentas bloqueadas', 'bad'],
  ['u_pwd_soon', 'Contraseñas que caducan en 14 días', 'warn'],
  ['u_pwd_expired', 'Contraseñas caducadas', 'warn'],
  ['c_inactive', 'Equipos inactivos', 'warn'],
  ['u_inactive', 'Usuarios inactivos', 'warn'],
  ['c_no_laps', 'Equipos sin LAPS', 'bad'],
];

export function renderHome() {
  const v = V();
  const started = PARTS.some(p => v.parts[p]);
  if (S.domain && ((!started && !v.loading) || (v.stale && !v.loading))) load();
  const hm = t => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const wrap = h('div', { class: 'home' });

  if (!S.domain) { wrap.append(h('div', { class: 'card empty' }, S.connError ? 'Sin conexión con el dominio.' : [spinner(), ' Conectando con el dominio…'])); return wrap; }
  const errs = PARTS.map(p => v.parts[p]?.error).filter(Boolean);
  if (errs.length === PARTS.length && !v.snap) { wrap.append(h('div', { class: 'err' }, errs[0])); return wrap; }

  // Lista de trabajo: primero lo que tiene algo pendiente, en el orden de gravedad de TILES.
  const items = TILES.map(([id, label, tone]) => ({ id, label, tone, ...metricOf(v, id) })).filter(x => x.m || !x.part?.data);
  items.sort((a, b) => (b.m?.count ? 1 : 0) - (a.m?.count ? 1 : 0));
  const status = v.loading ? (v.snap?.at ? `Actualizando. Datos de las ${hm(v.snap.at)}` : 'Calculando…') : v.at ? `Actualizado a las ${hm(v.at)}` : '';
  wrap.append(h('section', { class: 'work' },
    h('div', { class: 'sechead' }, h('h3', null, 'Requiere atención'), h('span', { class: 'small muted' }, status), h('span', { class: 'grow' }),
      h('button', { class: 'btn sm', onclick: load, disabled: v.loading, title: 'F5' }, v.loading ? spinner() : icon('refresh', 13), 'Actualizar')),
    h('table', { class: 't' },
      h('thead', null, h('tr', null, [['Comprobación'], ['Ahora', 'qn'], ['Últimos 14 días'], ['Hace 7 días', 'qn'], ['']].map(([t, c]) => h('th', { scope: 'col', class: c || null }, t)))),
      h('tbody', null, items.map(({ id, label, tone, m, old, part }) => {
        const tr = v.trend?.[id];
        const sev = !m ? 'wait' : m.count ? tone : 'zero';
        const go = () => goMetric(id);
        const note = !m ? (part?.error ? h('span', { title: part.error }, 'No se pudo calcular') : [spinner(), ' Calculando…'])
          : old && part?.error ? h('span', { title: part.error }, 'Dato anterior: no se pudo actualizar')
          : m.count ? 'Ver lista' : h('span', { class: 'muted' }, 'Nada pendiente');
        return h('tr', { class: `sev-${sev}${old ? ' old' : ''}`, tabindex: 0, title: m?.hint || '', onclick: go, onkeydown: e => { if (e.key === 'Enter') go(); },
          'aria-label': m ? `${label}: ${m.count}${old ? ' (dato anterior)' : ''}. Ver la lista` : label },
        h('td', null, h('i', { class: 'sevm', 'aria-hidden': 'true' }), label),
        h('td', { class: 'qn now' }, m ? String(m.count) : '–'),
        h('td', null, tr ? daybars(tr) : null),
        h('td', { class: 'qn muted' }, tr?.at(-8) != null ? String(tr.at(-8)) : '–'),
        h('td', { class: 'go' }, note));
      })))));

  const lk = metricOf(v, 'u_locked');
  const locked = lk.m?.items || [];
  if (locked.length && S.domain) loadLockLog();
  const lockedCard = h('div', { class: 'card' },
    h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, lk.m ? `Bloqueadas ahora (${lk.m.count})` : 'Bloqueadas ahora',
      h('span', { class: 'row' }, h('button', { class: 'btn sm ghost', onclick: () => openLockouts() }, 'Bloqueos y fallos'),
        locked.length > 1 ? h('button', { class: 'btn sm', onclick: () => unlockAll(locked) }, icon('unlock', 14), 'Desbloquear todas') : null)),
    locked.length
      ? h('div', { class: 'mini' }, locked.slice(0, 8).map(x => h('div', { oncontextmenu: e => { e.preventDefault(); objectMenu(e.clientX, e.clientY, x.dn); } },
        h('a', { class: 'grow', tabindex: 0, onclick: () => openDetail(x.dn), onkeydown: e => { if (e.key === 'Enter') openDetail(x.dn); } }, x.name),
        h('span', { class: 'small muted mono' }, x.account),
        originNode(x.account),
        h('button', { class: 'btn sm', onclick: () => unlockOne(x) }, icon('unlock', 13), 'Desbloquear'))),
        locked.length > 8 ? h('div', null, h('a', { tabindex: 0, onclick: () => goMetric('u_locked'), onkeydown: e => { if (e.key === 'Enter') goMetric('u_locked'); } }, `Ver las ${locked.length}…`)) : null)
      : h('div', { class: 'empty small', style: { padding: '22px' } }, lk.m ? 'Ninguna cuenta bloqueada. ✓' : lk.part?.error ? lk.part.error : [spinner(), ' Buscando cuentas bloqueadas…']));

  const actCard = h('div', { class: 'card' },
    h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, 'Actividad reciente',
      h('button', { class: 'btn sm ghost', onclick: () => { S.view = 'audit'; S.detail = null; changed(); } }, 'Ver registro')),
    v.audit?.length
      ? h('div', { class: 'mini' }, v.audit.map(a => h('div', null,
        h('span', { class: 'small muted', style: { width: '112px', flex: 'none' } }, fmtDate(new Date(a.ts))),
        h('span', { style: { fontWeight: 500, flex: 'none' } }, a.action),
        h('span', { class: 'small muted', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: a.target }, a.target.split(/(?<!\\),/)[0].replace(/^\w+=/, '')))))
      : h('div', { class: 'empty small', style: { padding: '22px' } }, 'Sin actividad todavía.'));

  const P = prefs();
  const kindIcon = k => ({ user: 'user', computer: 'computer', group: 'group', ou: 'ou' })[k] || 'cube';
  const objRow = x => h('div', { oncontextmenu: e => { e.preventDefault(); objectMenu(e.clientX, e.clientY, x.dn); } },
    icon(kindIcon(x.kind), 14, 1.8),
    h('a', { class: 'grow', tabindex: 0, title: x.dn, onclick: () => openDetail(x.dn), onkeydown: e => { if (e.key === 'Enter') openDetail(x.dn); } }, x.name));
  const favCard = h('div', { class: 'card' }, h('h3', null, 'Favoritos'),
    P.favorites.length ? h('div', { class: 'mini' }, P.favorites.slice(0, 10).map(objRow))
      : h('div', { class: 'empty small', style: { padding: '22px' } }, 'Pulsa ☆ en una ficha (o «Añadir a favoritos» con clic derecho) para tenerla a mano aquí y en Ctrl+K.'));
  const recCard = h('div', { class: 'card' }, h('h3', null, 'Abiertos recientemente'),
    P.history.length ? h('div', { class: 'mini' }, P.history.slice(0, 10).map(x => { const r = objRow(x); r.append(h('span', { class: 'small muted' }, fmtDate(new Date(x.at)))); return r; }))
      : h('div', { class: 'empty small', style: { padding: '22px' } }, 'Aún no has abierto ninguna ficha.'));
  wrap.append(h('div', { class: 'home2' },
    h('div', null, lockedCard, changesCard(v.snap?.changes, list => saveSnap({ changes: list.slice(0, 12) })), favCard),
    h('div', null, expiringCard(v.parts.pwd?.data?.expiring ?? v.snap?.expiring ?? null, !v.parts.pwd?.data, v.parts.pwd?.error), actCard, recCard)));
  if (PARTS.some(p => v.parts[p]?.data?.truncated)) wrap.append(h('div', { class: 'note' }, 'Algún recuento se ha recortado por el límite de resultados de Ajustes.'));
  return wrap;
}

async function unlockOne(x) {
  try { await call('admin_unlock', { dn: x.dn }); toast(`${x.name} desbloqueada`); }
  catch (e) { toast(`Desbloquear ${x.name}: ${errText(e)}`, true); }
  await reload();
}

async function unlockAll(list) {
  let ok = 0; const errs = [];
  await pool(list, 4, async x => { try { await call('admin_unlock', { dn: x.dn }); ok++; } catch (e) { errs.push(`${x.name}: ${errText(e)}`); } });
  toast(`${ok} de ${list.length} cuentas desbloqueadas${errs.length ? ` · ${errs.length} con error (${errs.slice(0, 2).join(' · ')})` : ''}`, { bad: !ok });
  await reload();
}

