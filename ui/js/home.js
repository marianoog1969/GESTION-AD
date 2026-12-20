// Inicio: resumen del ámbito con lo que requiere atención hoy y acceso directo a cada lista.
import { call, isDemo } from './api.js';
import { h, icon, errText, spinner, fmtDate, toast } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { kpi, tableState, pool } from './table.js';
import { openDetail } from './detail.js';
import { reload } from './admin.js';
import { objectMenu } from './ctxmenu.js';
import { prefs, setPref, recordTrend } from './prefs.js';
import { changesCard, expiringCard } from './insight.js';

const V = () => (S.home ||= { data: null, loading: false, error: null, at: null, audit: null, stale: false });

async function load() {
  const v = V();
  v.loading = true; v.error = null; v.stale = false; changed();
  try {
    v.data = await call('ou_health', { scope: { type: 'managed' } });
    v.at = new Date();
    const counts = Object.fromEntries(v.data.sections.flatMap(x => x.metrics).map(m => [m.id, m.count]));
    if (isDemo()) seedDemoTrend(counts);
    v.trend = recordTrend(counts);
    // Salud del ámbito reutiliza este cálculo si aún no tiene el suyo.
    if (!S.health?.data) S.health = { scope: { type: 'managed' }, data: v.data, loading: false, error: null, sel: null, tbl: tableState(), at: v.at };
  } catch (e) { v.error = errText(e); }
  try { v.audit = (await call('audit_list', { limit: 8 })).slice(0, 8); } catch { v.audit = []; }
  v.loading = false; changed();
}

/** Va a «Salud del ámbito» con la lista del indicador abierta. */
function goMetric(id) {
  const v = V();
  const cur = S.health;
  if (!cur || cur.scope.type !== 'managed' || !cur.data) S.health = { scope: { type: 'managed' }, data: v.data, loading: false, error: null, sel: null, tbl: tableState(), at: v.at };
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
  if (S.domain && ((!v.data && !v.loading && !v.error) || (v.stale && !v.loading))) load();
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
        v.at ? h('span', { class: 'small muted' }, `Actualizado a las ${v.at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`) : null,
        h('button', { class: 'btn', onclick: load, disabled: v.loading || !S.domain, title: 'F5' }, v.loading ? spinner() : icon('refresh', 14), 'Actualizar'))));

  if (!S.domain) { wrap.append(h('div', { class: 'card empty' }, S.connError ? 'Sin conexión con el dominio.' : [spinner(), ' Conectando con el dominio…'])); return wrap; }
  if (v.error) { wrap.append(h('div', { class: 'err' }, v.error)); return wrap; }
  if (!v.data) { wrap.append(h('div', { class: 'card empty' }, spinner(), ' Revisando cuentas y equipos de tu ámbito…')); return wrap; }

  const metrics = Object.fromEntries(v.data.sections.flatMap(s => s.metrics).map(m => [m.id, m]));
  wrap.append(h('div', { class: 'kpis six' }, TILES.filter(([id]) => metrics[id]).map(([id, label, tone]) => {
    const m = metrics[id];
    const b = kpi(m.count, label, null, m.count ? tone : 'ok', () => goMetric(id));
    b.title = m.hint || '';
    const tr = v.trend?.[id];
    if (tr) b.append(sparkline(tr, m.count ? tone : 'ok'), trendNote(tr) || '');
    b.append(h('span', { class: 'go' }, m.count ? 'Ver la lista →' : 'Nada pendiente'));
    b.setAttribute('aria-label', `${label}: ${m.count}. Ver la lista`);
    return b;
  })));

  const locked = metrics.u_locked?.items || [];
  const lockedCard = h('div', { class: 'card' },
    h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, `Bloqueadas ahora (${locked.length})`,
      locked.length > 1 ? h('button', { class: 'btn sm', onclick: () => unlockAll(locked) }, icon('unlock', 14), 'Desbloquear todas') : null),
    locked.length
      ? h('div', { class: 'mini' }, locked.slice(0, 8).map(x => h('div', { oncontextmenu: e => { e.preventDefault(); objectMenu(e.clientX, e.clientY, x.dn); } },
        h('a', { class: 'grow', tabindex: 0, onclick: () => openDetail(x.dn), onkeydown: e => { if (e.key === 'Enter') openDetail(x.dn); } }, x.name),
        h('span', { class: 'small muted mono' }, x.account),
        h('button', { class: 'btn sm', onclick: () => unlockOne(x) }, icon('unlock', 13), 'Desbloquear'))),
        locked.length > 8 ? h('div', null, h('a', { onclick: () => goMetric('u_locked') }, `Ver las ${locked.length}…`)) : null)
      : h('div', { class: 'empty small', style: { padding: '22px' } }, 'Ninguna cuenta bloqueada. ✓'));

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
  wrap.append(h('div', { class: 'home2' }, lockedCard, actCard), h('div', { class: 'home2' }, changesCard(), expiringCard()), h('div', { class: 'home2' }, favCard, recCard), quick);
  if (v.data.truncated) wrap.append(h('div', { class: 'note' }, 'Algún recuento se ha recortado por el límite de resultados de Ajustes.'));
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

