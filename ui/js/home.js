// Inicio: resumen del ámbito con lo que requiere atención hoy y acceso directo a cada lista.
import { call, isDemo } from './api.js';
import { h, icon, errText, spinner, fmtDate, toast } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { kpi, tableState, pool } from './table.js';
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

/** Va a «Salud del ámbito» con la lista del indicador abierta. */
function goMetric(id) {
  const cur = S.health;
  if (!cur || cur.scope.type !== 'managed') S.health = { scope: { type: 'managed' }, data: null, loading: false, error: null, sel: null, tbl: tableState(), at: null };
  S.health.sel = id;
  S.health.tbl = tableState();
  S.view = 'salud';
  S.detail = null;
  changed();
  requestAnimationFrame(() => document.querySelector('.kpi.on')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}

function goList(kind, presetId) {
  S.kind = kind; S.view = 'list'; S.detail = null;
  const p = S.predefined.find(x => x.id === presetId);
  changed();
  import('./list.js').then(m => m.runPreset(kind, p || null));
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

/** Minigráfico de tendencia (SVG) con los valores de los últimos días; null = sin dato ese día. */
function sparkline(vals, tone) {
  const pts = vals.map((v, i) => [i, v]).filter(([, v]) => v != null);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 32'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'spark'); svg.setAttribute('aria-hidden', 'true');
  if (pts.length < 2) return svg;
  const max = Math.max(1, ...pts.map(p => p[1])), n = vals.length - 1;
  const xy = pts.map(([i, v]) => [(i / n) * 100, 29 - (v / max) * 25]);
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  svg.innerHTML = `<path d="${d} L${xy.at(-1)[0].toFixed(1)} 32 L${xy[0][0].toFixed(1)} 32 Z" class="sa"/><path d="${d}" class="sl"/><circle cx="${xy.at(-1)[0].toFixed(1)}" cy="${xy.at(-1)[1].toFixed(1)}" r="2.2" class="sd"/>`;
  svg.style.color = `var(--${tone})`;
  return svg;
}

function trendNote(vals) {
  const now = vals.at(-1), past = vals.at(-8);
  if (now == null || past == null) return null;
  const d = now - past;
  return h('span', { class: 'delta' + (d > 0 ? ' up' : d < 0 ? ' down' : '') }, d === 0 ? 'igual que hace 7 días' : `${d > 0 ? '▲' : '▼'} ${Math.abs(d)} en 7 días`);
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
  const d = S.domain;
  const who = (d?.identity || '').split('\\').pop();
  const hour = new Date().getHours();
  const hello = hour < 14 ? 'Buenos días' : hour < 21 ? 'Buenas tardes' : 'Buenas noches';
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    h('div', { class: 'card hero' },
      h('div', { class: 'grow' },
        h('h2', null, who ? `${hello}, ${who}` : hello),
        h('div', { class: 'muted' }, `Resumen de ${scopeName()}. Pulsa un indicador para ver la lista.`)),
      h('div', { class: 'row' },
        v.loading ? h('span', { class: 'small muted' }, v.snap?.at ? `Actualizando… (datos de las ${new Date(v.snap.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })})` : 'Calculando…')
          : v.at ? h('span', { class: 'small muted' }, `Actualizado a las ${v.at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`) : null,
        h('button', { class: 'btn', onclick: load, disabled: v.loading || !S.domain, title: 'F5' }, v.loading ? spinner() : icon('refresh', 14), 'Actualizar'))));

  if (!S.domain) { wrap.append(h('div', { class: 'card empty' }, S.connError ? 'Sin conexión con el dominio.' : [spinner(), ' Conectando con el dominio…'])); return wrap; }
  const errs = PARTS.map(p => v.parts[p]?.error).filter(Boolean);
  if (errs.length === PARTS.length && !v.snap) { wrap.append(h('div', { class: 'err' }, errs[0])); return wrap; }

  wrap.append(h('div', { class: 'kpis six' }, TILES.map(([id, label, tone]) => {
    const { m, old, part } = metricOf(v, id);
    if (!m && part?.data) return null;
    if (!m) {
      const b = kpi(part?.error ? '—' : '·', label, null, null, () => goMetric(id));
      b.classList.add('wait');
      b.append(h('span', { class: 'go' }, part?.error ? h('span', { title: part.error }, 'No se pudo calcular') : [spinner(), ' Calculando…']));
      return b;
    }
    const b = kpi(m.count, label, null, m.count ? tone : 'ok', () => goMetric(id));
    b.title = m.hint || '';
    if (old) b.classList.add('old');
    const tr = v.trend?.[id];
    if (tr) b.append(sparkline(tr, m.count ? tone : 'ok'), trendNote(tr) || '');
    b.append(h('span', { class: 'go' }, old ? (part?.error ? h('span', { title: part.error }, 'Dato anterior: no se pudo actualizar') : [spinner(), ' Actualizando…']) : m.count ? 'Ver la lista →' : 'Nada pendiente'));
    b.setAttribute('aria-label', `${label}: ${m.count}${old ? ' (dato anterior)' : ''}. Ver la lista`);
    return b;
  }).filter(Boolean)));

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
        locked.length > 8 ? h('div', null, h('a', { onclick: () => goMetric('u_locked') }, `Ver las ${locked.length}…`)) : null)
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

  const quick = h('div', { class: 'card' }, h('h3', null, 'Accesos rápidos'),
    h('div', { class: 'quick' },
      h('button', { class: 'btn', onclick: () => document.querySelector('.searchbtn')?.click() }, icon('search', 14), 'Buscar', h('span', { class: 'kbd' }, 'Ctrl K')),
      h('button', { class: 'btn', onclick: () => goList('user', 'u_bloqueados') }, icon('unlock', 14), 'Usuarios bloqueados'),
      h('button', { class: 'btn', onclick: () => goList('computer', 'c_inactivos') }, icon('computer', 14), 'Equipos inactivos'),
      h('button', { class: 'btn', onclick: () => { S.view = 'laps'; changed(); } }, icon('laps', 14), 'LAPS'),
      h('button', { class: 'btn', onclick: () => { S.view = 'bitlocker'; changed(); } }, icon('lock', 14), 'BitLocker'),
      h('button', { class: 'btn', onclick: () => { S.view = 'masivas'; changed(); } }, icon('bulk', 14), 'Acciones masivas')),
    h('div', { class: 'small muted', style: { padding: '0 16px 14px' } }, 'Pulsa ', h('span', { class: 'kbd' }, '?'), ' para ver todos los atajos de teclado.'));

  const P = prefs();
  const kindIcon = k => ({ user: 'user', computer: 'computer', group: 'group', ou: 'ou' })[k] || 'cube';
  const objRow = x => h('div', { oncontextmenu: e => { e.preventDefault(); objectMenu(e.clientX, e.clientY, x.dn); } },
    icon(kindIcon(x.kind), 14, 1.8),
    h('a', { class: 'grow', tabindex: 0, title: x.dn, onclick: () => openDetail(x.dn), onkeydown: e => { if (e.key === 'Enter') openDetail(x.dn); } }, x.name));
  const favCard = h('div', { class: 'card' }, h('h3', null, '★ Favoritos'),
    P.favorites.length ? h('div', { class: 'mini' }, P.favorites.slice(0, 10).map(objRow))
      : h('div', { class: 'empty small', style: { padding: '22px' } }, 'Pulsa ☆ en una ficha (o «Añadir a favoritos» con clic derecho) para tenerla a mano aquí y en Ctrl+K.'));
  const recCard = h('div', { class: 'card' }, h('h3', null, 'Abiertos recientemente'),
    P.history.length ? h('div', { class: 'mini' }, P.history.slice(0, 10).map(x => { const r = objRow(x); r.append(h('span', { class: 'small muted' }, fmtDate(new Date(x.at)))); return r; }))
      : h('div', { class: 'empty small', style: { padding: '22px' } }, 'Aún no has abierto ninguna ficha.'));
  wrap.append(h('div', { class: 'home2' }, lockedCard, actCard), h('div', { class: 'home2' }, changesCard(v.snap?.changes, list => saveSnap({ changes: list.slice(0, 12) })), expiringCard(v.parts.pwd?.data?.expiring ?? v.snap?.expiring ?? null, !v.parts.pwd?.data, v.parts.pwd?.error)), h('div', { class: 'home2' }, favCard, recCard), quick);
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

