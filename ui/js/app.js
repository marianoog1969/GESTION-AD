import { call, isDemo } from './api.js';
import { h, icon, chip, toast, undoLast, initials, errText, spinner, debounce, fmtDate, askConfirm } from './dom.js';
import { S, KINDS, onChange, changed, listState, resetLists, extraOus, scopeName } from './state.js';
import { renderWizard } from './wizard.js';
import { renderList, runPreset, addScopeOu, openView, startCacheRefresh } from './list.js';
import { renderDetail, openDetail, closePanel } from './detail.js';
import { renderHome } from './home.js';
import { renderOuTree } from './outree.js';
import { closeMenu } from './ctxmenu.js';
import { renderTabs, newTab, closeTab, cycleTab, resetAllTabs } from './tabs.js';
import { renderCompare } from './compare.js';
import { renderManual } from './manual.js';
import { bellButton, startNotify, resetNotify, winNotify } from './notify.js';
import { startSchedules } from './schedules.js';
import { prefs, setPref, applyLook, views, deleteView, saveView, ACCENTS } from './prefs.js';
import { splash, splashVersion, hideSplash } from './splash.js';
import { renderLaps } from './laps.js';
import { renderBitlocker } from './bitlocker.js';
import { renderSessions, renderHistory } from './sessions.js';
import { renderHealth } from './health.js';
import { renderBulk } from './bulk.js';
import { renderCleanup } from './cleanup.js';
import { renderRecycle } from './recycle.js';
import { startTour, tourPending } from './tour.js';
import { renderSplit } from './split.js';
import { initHoverCards } from './hovercard.js';
import { renderSchedules } from './schedules.js';

const root = document.getElementById('app');
// En Windows 11 la ventana usa Mica: el fondo del escritorio se ve difuminado detrás de la barra de título y la lateral.
// Windows 11 se reconoce por platformVersion >= 13 (Windows 10 da 10 o menos, y allí no hay Mica).
if (!isDemo()) navigator.userAgentData?.getHighEntropyValues?.(['platformVersion'])
  .then(v => { if (navigator.userAgentData.platform === 'Windows' && parseInt(v.platformVersion, 10) >= 13) document.documentElement.classList.add('mica'); })
  .catch(() => {});

// ---------------------------------------------------------------- tema
function applyTheme() {
  const t = S.cfg?.theme || 'system';
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dk', dark);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

async function toggleTheme() {
  const dark = root.classList.contains('dk');
  S.cfg = await call('update_settings', { s: { theme: dark ? 'light' : 'dark' } });
  applyTheme();
  changed();
}

// ---------------------------------------------------------------- arranque
async function boot() {
  splash('Leyendo la configuración…', 15);
  const st = await call('get_state');
  S.cfg = st.config; S.domain = st.domain; S.version = st.version;
  splashVersion(st.version, S.cfg.managedOuLabel);
  applyTheme();
  applyLook(root);
  initHoverCards();
  startCacheRefresh();
  startSchedules();
  splash('Cargando consultas y columnas…', 30);
  S.predefined = await call('predefined');
  for (const k of Object.keys(KINDS)) S.catalogs[k] = await call('catalog', { kind: k });
  if (!S.cfg.managedOu) {
    S.view = 'wizard';
    splash('Primera vez: vamos a elegir la OU que administras', 100);
    hideSplash(400);
  } else {
    S.view = 'inicio';
    splash('Buscando un controlador de dominio…', 55);
    connectQuiet(() => {
      splash(`Conectado a ${(S.domain.server || '').split('.')[0].toUpperCase()} · ${S.domain.channel.includes('LDAPS') ? 'LDAPS' : 'Kerberos'}`, 100);
      hideSplash(350);
    }).then(() => { if (!S.domain) { splash(`No se pudo conectar: ${S.connError || 'error desconocido'}`, 100, true); hideSplash(2200); } });
    // Si el dominio tarda, se entra igualmente: la cabecera sigue mostrando «Conectando…».
    setTimeout(() => { splash('El dominio tarda en responder; entrando…', 80); hideSplash(600); }, 8000);
  }
  render();
}

async function connectQuiet(onConnected = null) {
  try {
    S.domain = await call('connect', {});
    changed();
    onConnected?.();
    startNotify();
    const ls = listState(S.kind);
    if (!ls.result && !ls.loading) await runPreset(S.kind, firstPreset(S.kind));
  } catch (e) {
    S.connError = errText(e);
    changed();
  }
}

export function firstPreset(kind) {
  const prefix = { user: 'u_', computer: 'c_', group: 'g_' }[kind];
  return S.predefined.find(p => prefix && p.id.startsWith(prefix)) || null;
}

// ---------------------------------------------------------------- render principal
let lastShape = '';
export function render() {
  closeMenu();
  if (S.view === 'wizard') {
    root.replaceChildren(titlebar(), renderWizard({ onDone: ouChanged, onCancel: () => { S.view = S.prevView || 'list'; render(); }, toggleTheme }));
    lastShape = 'wizard';
    return;
  }
  // Repintar no debe mover al usuario: se guardan los desplazamientos y el foco y se restauran después.
  const shape = `${S.view}|${S.kind}`;
  const sameView = shape === lastShape;
  const panelDn = S.detail?.panel ? S.detail.dn : null;
  const scrolls = [...root.querySelectorAll('.side, .otree, .tbl-wrap, .dpanel')].map(el => [el.className.split(' ')[0], el.scrollTop, el.scrollLeft, el.dataset.dn || null]);
  const winY = scrollY;
  const act = document.activeElement;
  const caret = act?.selectionStart ?? null;
  const focusSel = act?.dataset?.colf ? `input[data-colf="${CSS.escape(act.dataset.colf)}"]` : act?.dataset?.dn ? `tr[data-dn="${CSS.escape(act.dataset.dn)}"]` : act?.dataset?.key ? `.ol[data-key="${CSS.escape(act.dataset.key)}"]` : null;
  // Las ventanas abiertas (diálogos, contraseñas generadas…) sobreviven al repintado.
  const keep = [...root.querySelectorAll(':scope > .overlay, :scope > .tourlay')];
  const panel = S.view !== 'detail' && S.detail?.panel ? h('aside', { class: 'dpanel', 'aria-label': 'Ficha', 'data-dn': S.detail.dn }, renderDetail()) : null;
  const content = body();
  if (!sameView) content.classList.add('enter');
  root.replaceChildren(titlebar(), h('div', { class: 'shell withtabs' + (panel ? ' withpanel' : '') }, sidebar(), h('main', null, renderTabs(), topbar(), content), panel), ...keep);
  const seen = {};
  for (const el of root.querySelectorAll('.side, .otree, .tbl-wrap, .dpanel')) {
    const cls = el.className.split(' ')[0];
    const i = seen[cls] = (seen[cls] ?? -1) + 1;
    const prev = scrolls.filter(x => x[0] === cls)[i];
    if (!prev) continue;
    if (cls === 'tbl-wrap' && !sameView) continue;
    if (cls === 'side' && root.classList.contains('m2') && !el.matches(':hover')) continue;
    if (cls === 'dpanel' && prev[3] !== panelDn) continue;
    el.scrollTop = prev[1]; el.scrollLeft = prev[2];
  }
  if (sameView) window.scrollTo(0, winY);
  // Mover una ventana abierta al repintar le quita el foco: se le devuelve al mismo control.
  if (act && keep.some(o => o.contains(act))) act.focus({ preventScroll: true });
  else if (focusSel) {
    const el = root.querySelector(focusSel);
    el?.focus({ preventScroll: true });
    if (el && caret != null && el.setSelectionRange) el.setSelectionRange(caret, caret);
  }
  lastShape = shape;
  // Primera vez (ya conectado y sin el splash delante): tour guiado.
  if (!tourAsked && S.domain && tourPending() && !document.getElementById('splash')) {
    tourAsked = true;
    setTimeout(() => { if (S.view !== 'wizard') runTour(); else tourAsked = false; }, 900);
  }
}

let tourAsked = false;
/** Abre el tour guiado (también desde el Manual y la lista de atajos). */
export function runTour() { startTour({ go: goSection }); }
onChange(() => render());

// ---------------------------------------------------------------- cambio de OU
/**
 * Tras elegir otra OU: se descartan los resultados de la anterior y se abre el listado que
 * tenga contenido (una OU de estaciones abre Equipos, no Usuarios vacío).
 * `counts`: recuentos de la prueba de conexión, si los hay.
 */
async function ouChanged(counts) {
  resetAllTabs();
  resetLists();
  resetNotify();
  S.view = 'list';
  if (counts) {
    const k = pickKind(counts);
    if (k) S.kind = k;
    render();
    connectQuiet();
    return;
  }
  render();
  await connectQuiet();
  // Sin recuentos (cambio desde el menú): si la vista actual sale vacía, pasa a la primera que tenga algo.
  const cur = listState(S.kind);
  if (!cur.result || cur.result.rows.length || cur.error) return;
  for (const k of ['user', 'computer', 'group'].filter(x => x !== S.kind)) {
    await runPreset(k, firstPreset(k));
    if (listState(k).result?.rows.length) { S.kind = k; render(); return; }
  }
}

function pickKind(c) {
  const order = [['user', c.users], ['computer', c.computers], ['group', c.groups]];
  if ((order.find(([k]) => k === S.kind)?.[1] || 0) > 0) return S.kind;
  return order.find(([, n]) => n > 0)?.[0] || null;
}

function openWizard() {
  if (S.view !== 'wizard') S.prevView = S.view === 'detail' ? 'list' : S.view;
  S.view = 'wizard';
  render();
}

async function switchOu(o) {
  if (o.dn.toLowerCase() === (S.cfg.managedOu || '').toLowerCase()) return;
  // Mismo camino que el asistente: recuentos de la OU para abrir la vista que tenga contenido.
  resetLists();
  S.view = 'list';
  root.replaceChildren(h('div', { class: 'empty' }, spinner(), ` Cambiando a ${o.label}…`));
  try {
    const before = S.cfg.managedOu ? { dn: S.cfg.managedOu, label: S.cfg.managedOuLabel || S.cfg.managedOu } : null;
    const counts = await call('check_ou', { dn: o.dn }).catch(() => null);
    S.cfg = await call('set_managed_ou', { dn: o.dn, label: o.label });
    toast(`Ahora administras ${o.label}`, before ? { undo: () => switchOu(before), undoLabel: `Volver a ${before.label}` } : {});
    await ouChanged(counts);
  } catch (e) { toast(errText(e), true); render(); }
}

let ouMenuOpen = false;
function openOuMenu(anchor) {
  if (ouMenuOpen) return;
  ouMenuOpen = true;
  const close = () => { ouMenuOpen = false; ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  const cur = (S.cfg.managedOu || '').toLowerCase();
  const recents = S.cfg.recentOus?.length ? S.cfg.recentOus : (S.cfg.managedOu ? [{ dn: S.cfg.managedOu, label: S.cfg.managedOuLabel || S.cfg.managedOu }] : []);
  const r = anchor.getBoundingClientRect();
  const menu = h('div', { class: 'card oumenu', role: 'menu', 'aria-label': 'Cambiar de OU', style: { left: `${r.left}px`, top: `${r.bottom + 6}px` } },
    h('div', { class: 'small muted', style: { padding: '4px 8px 6px' } }, 'OUs recientes'),
    ...recents.map(o => {
      const on = o.dn.toLowerCase() === cur;
      return h('div', { class: 'ourow' + (on ? ' on' : '') },
        h('button', { class: 'grow', role: 'menuitem', title: o.dn, onclick: () => { close(); switchOu(o); } },
          icon(on ? 'check' : 'ou', 15, 1.8), h('span', { class: 'grow' }, h('b', null, o.label), h('br'), h('span', { class: 'small muted mono' }, o.dn))),
        on ? null : h('button', { class: 'x', 'aria-label': `Quitar ${o.label} de recientes`, title: 'Quitar de la lista', onclick: async e => {
          e.stopPropagation();
          try { S.cfg = await call('forget_ou', { dn: o.dn }); close(); openOuMenu(anchor); } catch (err) { toast(errText(err), true); }
        } }, '×'));
    }),
    h('div', { style: { borderTop: '1px solid var(--line)', marginTop: '6px', paddingTop: '6px' } },
      h('button', { class: 'btn sm', style: { width: '100%', justifyContent: 'center' }, onclick: () => { close(); openWizard(); } }, icon('search', 14), 'Elegir otra OU…')));
  const ov = h('div', { class: 'overlay clear', onclick: e => { if (e.target === ov) close(); } }, menu);
  document.addEventListener('keydown', onKey, true);
  root.append(ov);
  menu.querySelector('button')?.focus();
}

function navItem(id, label, ic, opts = {}) {
  const on = (S.view === 'list' || S.view === 'detail') ? (S.kind === id && !opts.view) : S.view === opts.view;
  const b = h('button', {
    class: on ? 'on' : '', disabled: opts.soon, 'data-nav': id,
    title: opts.soon ? 'Llega en la siguiente fase' : null,
    onclick: () => {
      if (S.detail?.panel || S.view === 'detail') S.detail = null;
      if (opts.view) { S.view = opts.view; render(); return; }
      S.kind = id; S.view = 'list'; render();
      const ls = listState(id);
      if (!ls.result && !ls.loading && S.domain) runPreset(id, firstPreset(id));
    },
  }, icon(ic, 18, 1.6), h('span', { class: 'lbl' }, label), opts.soon ? h('span', { class: 'badge' }, 'fase 2') : null);
  if (prefs().sideMini) { b.title = label; b.setAttribute('aria-label', label); }
  return b;
}

// ---------------------------------------------------------------- barra de título propia
// La ventana no tiene marco de Windows: esta barra sirve para moverla (arrastrando) y tiene
// los botones de minimizar, maximizar y cerrar. Con Mica, Windows 11 difumina el escritorio detrás.
const tauriWin = () => window.__TAURI__?.window?.getCurrentWindow?.();
function titlebar() {
  const w = tauriWin();
  const d = S.domain;
  const btn = (cls, label, svg, fn) => h('button', { class: 'tbtn ' + cls, title: label, 'aria-label': label, onclick: fn, tabindex: -1 }, svg);
  const line = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('width', 10); s.setAttribute('height', 10); s.setAttribute('viewBox', '0 0 10 10'); s.innerHTML = `<path d="${d}" stroke="currentColor" stroke-width="1" fill="none"/>`; return s; };
  return h('div', { class: 'titlebar', 'data-tauri-drag-region': '', ondblclick: e => { if (!e.target.closest('button')) w?.toggleMaximize(); } },
    h('span', { class: 'tlogo', 'data-tauri-drag-region': '' }, iconWhite('cube', 11)),
    h('span', { class: 'ttl', 'data-tauri-drag-region': '' }, 'Consola AD'),
    h('span', { class: 'tsub', 'data-tauri-drag-region': '' }, [d?.locator?.dnsDomain, S.cfg?.managedOuLabel].filter(Boolean).join(' · ')),
    h('span', { class: 'grow', 'data-tauri-drag-region': '' }),
    btn('min', 'Minimizar', line('M0 5.5h10'), () => w?.minimize()),
    btn('max', 'Maximizar', line('M.5.5h9v9h-9z'), () => w?.toggleMaximize()),
    btn('close', 'Cerrar', line('M0 0l10 10M10 0L0 10'), () => w?.close()));
}

/** Pliega o despliega la barra lateral (Ctrl+B). */
function toggleSide() { setPref('sideMini', !prefs().sideMini); render(); }

function sidebar() {
  const d = S.domain;
  const mini = !!prefs().sideMini;
  return h('aside', { class: 'side' + (mini ? ' mini' : ''), onmouseleave: e => { if (root.classList.contains('m2') && !e.currentTarget.contains(document.activeElement)) e.currentTarget.scrollTop = 0; } },
    h('div', { class: 'brand' }, h('div', { class: 'logo' }, iconWhite('cube', 18)),
      h('div', { class: 'bt' }, h('b', null, 'Consola AD'), h('span', null, `${d?.locator?.dnsDomain || '…'} · v${S.version}`)),
      h('button', { class: 'fold', title: mini ? 'Desplegar la barra (Ctrl+B)' : 'Plegar a solo iconos (Ctrl+B)', 'aria-label': mini ? 'Desplegar la barra lateral' : 'Plegar la barra lateral', onclick: toggleSide },
        icon(mini ? 'chev' : 'back', 15, 1.8))),
    h('button', { class: 'scope', title: `${S.cfg.managedOu || ''}\nPulsa para cambiar de OU`, 'aria-haspopup': 'menu', onclick: e => openOuMenu(e.currentTarget) },
      h('div', { class: 'k row', style: { justifyContent: 'space-between' } }, 'Administras', h('span', { class: 'chg' }, 'Cambiar ▾')),
      h('div', { class: 'v' }, S.cfg.managedOuLabel || S.cfg.managedOu || '—'),
      extraOus().length ? h('div', { class: 'v', style: { fontWeight: 400 } }, '+ ' + extraOus().map(o => o.label).join(', ')) : null,
      h('div', { class: 'k', style: { marginTop: '4px' } }, 'Resto del dominio: solo lectura')),
    h('nav', { class: 'nav', 'aria-label': 'Secciones' },
      navItem('inicio', 'Inicio', 'home', { view: 'inicio' }),
      navItem('user', 'Usuarios', 'user'),
      navItem('computer', 'Equipos', 'computer'),
      navItem('group', 'Grupos', 'group'),
      navItem('ou', 'Unidades org.', 'ou'),
      navItem('saved', 'Mis consultas', 'query', { view: 'saved' }),
      navItem('dividida', 'Vista dividida', 'columns', { view: 'dividida' }),
      viewsNav(),
      h('div', { class: 'sep' }, 'SEGURIDAD Y EQUIPOS'),
      navItem('laps', 'LAPS', 'laps', { view: 'laps' }),
      navItem('bitlocker', 'BitLocker', 'lock', { view: 'bitlocker' }),
      navItem('sesiones', 'Sesiones abiertas', 'monitor', { view: 'sesiones' }),
      navItem('historial', 'Historial de sesiones', 'clock', { view: 'historial' }),
      navItem('salud', 'Salud del ámbito', 'health', { view: 'salud' }),
      navItem('limpieza', 'Limpieza de equipos', 'trash', { view: 'limpieza' }),
      navItem('papelera', 'Papelera', 'undo', { view: 'papelera' }),
      navItem('masivas', 'Acciones masivas', 'bulk', { view: 'masivas' }),
      h('div', { class: 'sep' }, 'HERRAMIENTA'),
      navItem('programados', 'Informes programados', 'clock', { view: 'programados' }),
      navItem('audit', 'Registro', 'log', { view: 'audit' }),
      navItem('settings', 'Ajustes', 'settings', { view: 'settings' }),
      navItem('manual', 'Manual', 'book', { view: 'manual' }),
    ),
    renderOuTree({ onManage: switchOu }),
    h('div', { class: 'me' }, h('div', { class: 'avatar' }, initials((d?.identity || '').split('\\').pop())),
      h('div', { class: 'who' }, h('b', null, d?.identity || 'Sin conectar'),
        h('span', null, d ? `${d.channel.split(' · ')[0]} · ${(d.server || '').split('.')[0].toUpperCase()}` : '')))
  );
}

/** Vistas guardadas: a un clic desde la barra lateral. */
function viewsNav() {
  const list = views();
  if (!list.length) return null;
  const kindIcon = { user: 'user', computer: 'computer', group: 'group', ou: 'ou' };
  return [h('div', { class: 'sep' }, 'VISTAS GUARDADAS'), ...list.map(v => {
    const on = S.view === 'list' && S.kind === v.kind && listState(v.kind).view?.id === v.id;
    return h('div', { class: 'vitem' + (on ? ' on' : '') },
      h('button', { class: on ? 'on' : '', title: `${KINDS[v.kind]?.label || ''} · ${v.name}`, onclick: () => openView(v) }, icon(kindIcon[v.kind] || 'query', 18, 1.8), h('span', { class: 'lbl' }, v.name)),
      h('button', { class: 'vdel', title: `Borrar la vista «${v.name}»`, 'aria-label': `Borrar la vista ${v.name}`, onclick: e => {
        e.stopPropagation();
        const old = deleteView(v.id);
        if (listState(v.kind).view?.id === v.id) listState(v.kind).view = null;
        changed();
        toast(`Vista «${v.name}» borrada`, { undo: () => { saveView(old); changed(); } });
      } }, icon('x', 13)));
  })];
}

function iconWhite(name, size) { const s = icon(name, size); s.setAttribute('stroke', '#fff'); return s; }

function topbar() {
  const titles = { inicio: 'Inicio', manual: 'Manual', compare: 'Comparar', saved: 'Mis consultas', audit: 'Registro de actividad', settings: 'Ajustes', laps: 'LAPS', bitlocker: 'BitLocker', sesiones: 'Sesiones abiertas', salud: 'Salud del ámbito', masivas: 'Acciones masivas', limpieza: 'Limpieza de equipos', papelera: 'Papelera', historial: 'Historial de sesiones', dividida: 'Vista dividida', programados: 'Informes programados' };
  const title = titles[S.view] || (S.view === 'detail' ? (S.detail?.data?.name || 'Ficha') : KINDS[S.kind].label);
  const d = S.domain;
  let conn;
  if (d) conn = h('span', { class: 'chip ok', title: d.channel }, h('span', { class: 'dot' }), `${(d.server || '').split('.')[0].toUpperCase()} · ${d.channel.includes('LDAPS') ? 'LDAPS' : 'Kerberos'}`);
  else if (S.connError) conn = h('button', { class: 'chip bad', style: { border: 0, cursor: 'pointer' }, title: S.connError, onclick: () => { S.connError = null; changed(); connectQuiet(); } }, 'Sin conexión · reintentar');
  else conn = h('span', { class: 'chip neu' }, spinner(), 'Conectando…');
  return h('header', { class: 'top' },
    prefs().look === 'cis' ? cisBand() : null,
    h('div', { class: 'grow', style: { minWidth: '200px' } },
      h('div', { class: 'small muted' }, [d?.locator?.dnsDomain, scopeName()].filter(Boolean).join(' › ')),
      h('h1', null, title)),
    h('button', { class: 'btn searchbtn', onclick: openPalette },
      h('span', { class: 'row' }, icon('search'), 'Buscar usuarios, equipos, grupos…'), h('span', { class: 'kbd' }, 'Ctrl K')),
    h('div', { class: 'topr' },
      conn,
      isDemo() ? chip('Modo demostración', 'warn') : null,
      bellButton(),
      h('button', { class: 'iconbtn', title: 'Atajos de teclado (?)', 'aria-label': 'Atajos de teclado', onclick: showKeys }, icon('keyboard', 18)),
      h('button', { class: 'btn', onclick: toggleTheme }, root.classList.contains('dk') ? 'Modo claro' : 'Modo oscuro')),
  );
}

/** Banda del tema institucional: nombre del centro a la izquierda, nombre de la herramienta a la derecha. */
function cisBand() {
  const P = prefs();
  return h('div', { class: 'cisband' },
    h('span', { class: 'cisname' }, h('span', { class: 'cisbar' }), P.centre || 'Nombre del centro'),
    h('span', { class: 'cisorg' }, P.centreOrg || ''),
    h('span', { class: 'cistool' }, 'CONSOLA AD'));
}

function body() {
  const wrap = h('div', { class: 'content' });
  if (S.connError && !S.domain) {
    wrap.append(h('div', { class: 'err' }, h('b', null, 'No se pudo conectar con el dominio. '), S.connError));
  }
  if (S.view === 'inicio') wrap.append(renderHome());
  else if (S.view === 'list') wrap.append(renderList(S.kind));
  else if (S.view === 'detail') wrap.append(renderDetail());
  else if (S.view === 'compare') wrap.append(renderCompare());
  else if (S.view === 'manual') wrap.append(renderManual());
  else if (S.view === 'saved') wrap.append(renderSaved());
  else if (S.view === 'laps') wrap.append(renderLaps());
  else if (S.view === 'bitlocker') wrap.append(renderBitlocker());
  else if (S.view === 'sesiones') wrap.append(renderSessions());
  else if (S.view === 'salud') wrap.append(renderHealth());
  else if (S.view === 'masivas') wrap.append(renderBulk());
  else if (S.view === 'limpieza') wrap.append(renderCleanup());
  else if (S.view === 'papelera') wrap.append(renderRecycle());
  else if (S.view === 'historial') wrap.append(renderHistory());
  else if (S.view === 'dividida') wrap.append(renderSplit());
  else if (S.view === 'audit') wrap.append(renderAudit());
  else if (S.view === 'programados') wrap.append(renderSchedules());
  else if (S.view === 'settings') wrap.append(renderSettings());
  return wrap;
}

// ---------------------------------------------------------------- Ctrl+K
let paletteOpen = false;

// Acciones de la paleta: escribe «nuevo usuario», «dividida», «oscuro»… (o empieza por > para ver solo acciones).
const nav = id => () => document.querySelector(`[data-nav="${id}"]`)?.click();
const COMMANDS = [
  ['Nuevo usuario', 'plus', 'alta crear usuario asistente', () => import('./create.js').then(m => m.newUser())],
  ['Nuevo equipo', 'plus', 'alta crear equipo ordenador', () => import('./create.js').then(m => m.newComputer())],
  ['Ir a Inicio', 'home', 'inicio resumen', nav('inicio')],
  ['Ir a Usuarios', 'user', 'usuarios lista', nav('user')],
  ['Ir a Equipos', 'computer', 'equipos ordenadores lista', nav('computer')],
  ['Ir a Grupos', 'group', 'grupos lista', nav('group')],
  ['Vista dividida', 'columns', 'dividida dos listas arrastrar', nav('dividida')],
  ['Salud del ámbito', 'health', 'salud problemas', nav('salud')],
  ['LAPS', 'laps', 'laps contraseñas administrador local', nav('laps')],
  ['BitLocker', 'lock', 'bitlocker claves recuperacion', nav('bitlocker')],
  ['Acciones masivas desde CSV', 'bulk', 'masivas csv', nav('masivas')],
  ['Limpieza de equipos', 'trash', 'limpieza obsoletos', nav('limpieza')],
  ['Papelera: restaurar borrados', 'undo', 'papelera restaurar recuperar borrado eliminado recycle', nav('papelera')],
  ['Registro de actividad', 'clock', 'registro auditoria log', nav('audit')],
  ['Ajustes', 'settings', 'ajustes configuracion preferencias', nav('settings')],
  ['Manual', 'book', 'manual ayuda novedades f1', nav('manual')],
  ['Cambiar modo claro / oscuro', 'moon', 'oscuro claro tema modo noche', () => toggleTheme()],
].map(([name, ic, kw, run]) => ({ cmd: true, name, icon: ic, kw, run, kind: 'cmd' }));
const norm = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function matchCommands(q) {
  const words = norm(q.replace(/^>\s*/, '')).split(/\s+/).filter(Boolean);
  if (!words.length) return COMMANDS;
  return COMMANDS.filter(c => { const t = norm(`${c.name} ${c.kw}`); return words.every(w => t.includes(w)); });
}
/**
 * Búsqueda global. Con `pick` ({ title, kinds, resolve }) sirve para elegir un objeto (grupo, otro usuario…)
 * en lugar de abrir su ficha. Sin texto muestra favoritos y recientes.
 */
function openPalette(pick = null) {
  if (paletteOpen) { pick?.resolve(null); return; }
  paletteOpen = true;
  let hits = [], sel = 0, seq = 0;
  const kinds = pick?.kinds ? new Set(pick.kinds) : null;
  const input = h('input', { 'aria-label': pick ? pick.title : 'Buscar en el directorio', placeholder: pick ? pick.title : 'Busca personas y equipos, o escribe una acción: «nuevo usuario», «oscuro»…', autocomplete: 'off' });
  const res = h('div', { class: 'res', role: 'listbox' });
  let resolved = false;
  const close = () => { paletteOpen = false; ov.remove(); document.removeEventListener('keydown', onKey, true); if (pick && !resolved) pick.resolve(null); };
  const open = hit => {
    if (hit.cmd) { close(); hit.run(); return; }
    if (pick) { resolved = true; close(); pick.resolve(hit); return; }
    close(); openDetail(hit.dn);
  };
  const quick = () => {
    const P = prefs();
    const ok = x => !kinds || kinds.has(x.kind);
    const fav = P.favorites.filter(ok).map(x => ({ ...x, group: 'FAVORITOS', detail: x.dn.split(/(?<!\\),/).slice(1, 3).map(p => p.replace(/^\w+=/, '')).join(' › '), inManaged: true }));
    const favSet = new Set(fav.map(x => x.dn.toLowerCase()));
    const rec = P.history.filter(x => ok(x) && !favSet.has(x.dn.toLowerCase())).slice(0, 10).map(x => ({ ...x, group: 'RECIENTES', detail: fmtDate(new Date(x.at)), inManaged: true }));
    return [...fav, ...rec];
  };
  const draw = () => {
    res.replaceChildren();
    const empty = input.value.trim().length < 2;
    if (!hits.length) {
      res.append(h('div', { class: 'empty small' }, empty ? (pick ? 'Escribe al menos 2 letras para buscar.' : 'Escribe al menos 2 letras. Busca en todo el dominio. Marca objetos con ☆ para tenerlos aquí.') : 'Sin coincidencias.'));
      return;
    }
    let last = null;
    hits.forEach((x, i) => {
      const g = x.cmd ? 'ACCIONES' : x.group || { user: 'USUARIOS', computer: 'EQUIPOS', group: 'GRUPOS', ou: 'UNIDADES ORGANIZATIVAS' }[x.kind] || 'OTROS';
      if (g !== last) { res.append(h('div', { class: 'grp' }, g)); last = g; }
      if (x.cmd) {
        res.append(h('div', { class: 'hit cmd' + (i === sel ? ' on' : ''), role: 'option', onclick: () => open(x), onmouseenter: () => { sel = i; draw(); } },
          h('span', { class: 'row' }, h('span', { class: 'cmdic' }, icon(x.icon, 15)), h('b', null, x.name)), h('span', { class: 'small muted' }, '↵ ejecutar')));
        return;
      }
      res.append(h('div', { class: 'hit' + (i === sel ? ' on' : ''), role: 'option', onclick: () => open(x), onmouseenter: () => { sel = i; draw(); } },
        h('span', null, x.group === 'FAVORITOS' ? '★ ' : '', h('b', null, x.name), x.account ? h('span', { class: 'muted' }, ` · ${x.account}`) : null),
        h('span', { class: 'small muted row' }, x.status ? chip(x.status.t, x.status.tone) : null, x.detail, x.inManaged ? null : h('span', { class: 'lock', title: 'Fuera de tu OU: solo lectura' }, icon('lock', 12)))));
    });
    res.querySelector('.hit.on')?.scrollIntoView({ block: 'nearest' });
  };
  const search = debounce(async () => {
    const my = ++seq;
    const q = input.value.trim();
    const cmds = pick ? [] : matchCommands(q);
    if (!pick && q.startsWith('>')) { hits = cmds; sel = 0; draw(); return; }
    if (q.length < 2) { hits = [...quick(), ...(pick ? [] : COMMANDS.slice(0, 4))]; sel = 0; draw(); return; }
    hits = cmds.slice(0, 4); sel = 0; draw();
    res.append(h('div', { class: 'empty small' }, spinner(), ' Buscando en el directorio…'));
    try { const r = await call('global_search', { text: q }); if (my === seq) { hits = [...cmds.slice(0, 4), ...(kinds ? r.filter(x => kinds.has(x.kind)) : r)]; sel = 0; draw(); } }
    catch (e) { if (my === seq) res.replaceChildren(h('div', { class: 'err' }, errText(e))); }
  }, 250);
  input.addEventListener('input', search);
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, hits.length - 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
    else if (e.key === 'Enter' && hits[sel]) { e.preventDefault(); open(hits[sel]); }
  };
  document.addEventListener('keydown', onKey, true);
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) close(); } },
    h('div', { class: 'card palette', role: 'dialog', 'aria-label': pick ? pick.title : 'Búsqueda global' },
      pick ? h('div', { class: 'small', style: { padding: '10px 16px 0', fontWeight: 600 } }, pick.title) : null,
      h('div', { class: 'in' }, icon('search', 18), input, h('button', { class: 'btn sm', onclick: close }, 'Esc')),
      res,
      h('div', { class: 'foot' }, h('span', null, '↑↓ moverse'), h('span', null, pick ? '↵ elegir' : '↵ abrir ficha'), h('span', null, 'Esc cerrar'))));
  root.append(ov);
  hits = [...quick(), ...(pick ? [] : COMMANDS.slice(0, 4))]; draw();
  input.focus();
}

/** Elegir un objeto con la búsqueda. Devuelve { dn, name, kind, … } o null. */
export function pickWithPalette(title, kinds) {
  return new Promise(resolve => openPalette({ title, kinds, resolve }));
}
// ---------------------------------------------------------------- atajos de teclado
const SECTIONS = [
  ['1', 'inicio', 'Inicio'], ['2', 'user', 'Usuarios'], ['3', 'computer', 'Equipos'], ['4', 'group', 'Grupos'], ['5', 'ou', 'Unidades org.'],
  ['6', 'laps', 'LAPS'], ['7', 'bitlocker', 'BitLocker'], ['8', 'salud', 'Salud del ámbito'], ['9', 'masivas', 'Acciones masivas'],
];
const LIST_KINDS = new Set(['user', 'computer', 'group', 'ou']);

function goSection(id) {
  if (S.detail?.panel || S.view === 'detail') S.detail = null;
  if (LIST_KINDS.has(id)) {
    S.kind = id; S.view = 'list'; render();
    const ls = listState(id);
    if (!ls.result && !ls.loading && S.domain) runPreset(id, firstPreset(id));
  } else { S.view = id; render(); }
}

async function refreshView() {
  if (S.view === 'detail' && S.detail) { openDetail(S.detail.dn, S.detail.tab, { reload: true }); return; }
  if (S.view === 'list') { const m = await import('./list.js'); m.runQuery(S.kind); }
  else if (S.view === 'inicio') { if (S.home) { S.home.stale = true; changed(); } }
  else if (S.view === 'salud') { if (S.health) { S.health.stale = true; changed(); } }
  else if (S.view === 'laps' && S.laps) { S.laps.data = null; S.laps.error = null; changed(); }
  else if (S.view === 'bitlocker' && S.bitlocker) { S.bitlocker.data = null; S.bitlocker.error = null; changed(); }
  else render();
  toast('Vista actualizada', { ms: 1500 });
}

const KEYS = [
  ['F1', 'Abrir el manual'],
  ['Ctrl K', 'Buscar en todo el dominio'],
  ['/  o  Ctrl F', 'Filtrar en los resultados de la lista'],
  ['F5', 'Volver a consultar la vista actual'],
  ['Alt 1 … 9', 'Ir a Inicio, Usuarios, Equipos, Grupos, OUs, LAPS, BitLocker, Salud, Masivas'],
  ['↑ ↓  Inicio  Fin', 'Moverse por las filas'],
  ['Intro', 'Abrir la fila en el panel lateral'],
  ['Espacio', 'Marcar o desmarcar la fila'],
  ['Mayús ↑ ↓  ·  Mayús clic', 'Seleccionar un rango'],
  ['Ctrl clic', 'Añadir o quitar una fila de la selección'],
  ['Ctrl A', 'Seleccionar todas las filas visibles'],
  ['Menú  o  Mayús F10', 'Acciones de la fila (como el clic derecho)'],
  ['Esc', 'Quitar la selección, cerrar menús o el panel'],
  ['Ctrl Z', 'Deshacer el último cambio mientras su aviso está visible'],
  ['F2  o  doble clic', 'Editar la celda (teléfono, cargo, descripción…)'],
  ['Ctrl T  ·  Ctrl W', 'Nueva pestaña con la vista actual · cerrar pestaña'],
  ['Ctrl Tab', 'Pasar a la pestaña siguiente (Mayús: anterior)'],
  ['Clic central', 'Abrir la fila en una pestaña nueva'],
  ['Arrastrar filas', 'Sobre una OU del árbol: mover · sobre la ficha de un grupo: añadir'],
  ['?', 'Mostrar esta ayuda'],
];

function showKeys() {
  if (root.querySelector(':scope > .overlay.keys-ov')) return;
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); close(); } };
  const ov = h('div', { class: 'overlay keys-ov', onclick: e => { if (e.target === ov) close(); } },
    h('div', { class: 'card modal', role: 'dialog', 'aria-label': 'Atajos de teclado', style: { width: '600px' } },
      h('h2', { style: { fontSize: '17px' } }, 'Atajos de teclado'),
      h('div', { class: 'keys' }, KEYS.flatMap(([k, t]) => [h('span', { class: 'kbd' }, k), h('span', null, t)])),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
        h('button', { class: 'btn', onclick: () => { close(); goSection('manual'); } }, icon('book', 14), 'Abrir el manual (F1)'),
        h('button', { class: 'btn', onclick: () => { close(); runTour(); } }, icon('play', 14), 'Ver el tour guiado'),
        h('button', { class: 'btn pri', onclick: close }, 'Entendido'))));
  document.addEventListener('keydown', onKey, true);
  root.append(ov);
  ov.querySelector('.btn').focus();
}

const typing = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

document.addEventListener('keydown', e => {
  if (S.view === 'wizard') return;
  const k = e.key;
  const mod = e.ctrlKey || e.metaKey;
  const overlay = root.querySelector(':scope > .overlay') || document.querySelector('.ctx');
  if (mod && k.toLowerCase() === 'k') { e.preventDefault(); if (!overlay) openPalette(); return; }
  if (mod && k === 'Tab') { e.preventDefault(); if (!overlay) cycleTab(e.shiftKey ? -1 : 1); return; }
  if (mod && !e.shiftKey && k.toLowerCase() === 't') { e.preventDefault(); if (!overlay) newTab({ clone: true }); return; }
  if (mod && k.toLowerCase() === 'w') { e.preventDefault(); if (!overlay) closeTab(); return; }
  // F5 / Ctrl+R recargarían la ventana entera: aquí repiten la consulta.
  if (k === 'F1') { e.preventDefault(); if (!overlay) goSection('manual'); return; }
  if (k === 'F5' || (mod && k.toLowerCase() === 'r')) { e.preventDefault(); if (!overlay) refreshView(); return; }
  if (overlay) return;
  if (mod && k.toLowerCase() === 'f') { const q = document.querySelector('main .quickf'); if (q) { e.preventDefault(); q.focus(); q.select(); } return; }
  if (e.altKey && !mod && /^[1-9]$/.test(k)) { e.preventDefault(); goSection(SECTIONS.find(x => x[0] === k)[1]); return; }
  if (typing(e.target)) {
    if (k === 'Escape' && e.target.classList.contains('quickf')) { e.target.blur(); document.querySelector('main tbody tr')?.focus(); }
    return;
  }
  if (mod && k.toLowerCase() === 'z') { if (undoLast()) e.preventDefault(); else toast('No hay nada que deshacer', { ms: 2000 }); return; }
  if (k === '/') { const q = document.querySelector('main .quickf'); if (q) { e.preventDefault(); q.focus(); q.select(); } return; }
  if (k === '?') { e.preventDefault(); showKeys(); return; }
  if (k === 'Escape') {
    if (S.detail?.panel) { e.preventDefault(); const dn = S.detail.dn; closePanel(); root.querySelector(`tr[data-dn="${CSS.escape(dn)}"]`)?.focus(); }
    else if (S.view === 'detail') { e.preventDefault(); root.querySelector('main .content .btn')?.click(); }
    return;
  }
  // Flechas sin foco en la tabla: entran en la primera fila.
  if ((k === 'ArrowDown' || k === 'j') && !e.target.closest?.('tr,.dpanel,.side')) {
    const tr = document.querySelector('main tbody tr[tabindex]');
    if (tr) { e.preventDefault(); tr.focus(); }
  }
});

// ---------------------------------------------------------------- Mis consultas
function renderSaved() {
  const box = h('div', { class: 'card' }, h('div', { class: 'empty' }, spinner()));
  call('saved_list').then(list => {
    if (!list.length) { box.replaceChildren(h('div', { class: 'empty' }, 'Aún no has guardado consultas. En cualquier listado, ajusta el filtro y pulsa «Guardar consulta».')); return; }
    const t = h('table', { class: 't' },
      h('thead', null, h('tr', null, ['Nombre', 'Tipo', 'Condiciones', 'Guardada', ''].map(x => h('th', { scope: 'col', style: { cursor: 'default' } }, x)))),
      h('tbody', null, list.map(q => h('tr', { onclick: () => runSaved(q) },
        h('td', null, h('b', null, q.name)),
        h('td', null, KINDS[q.spec.kind]?.label || q.spec.kind),
        h('td', { class: 'muted' }, describeSpec(q.spec)),
        h('td', { class: 'muted' }, fmtDate(new Date(q.created))),
        h('td', { style: { textAlign: 'right' } },
          h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); runSaved(q); } }, icon('play', 14), 'Ejecutar'), ' ',
          h('button', { class: 'btn sm ghost', 'aria-label': `Eliminar ${q.name}`, onclick: async e => {
            e.stopPropagation();
            if (!(await askConfirm(`¿Eliminar la consulta «${q.name}»?`, 'Eliminar'))) return;
            await call('saved_delete', { id: q.id });
            toast(`Consulta «${q.name}» eliminada`, { undo: async () => { await call('saved_save', { name: q.name, spec: q.spec }); render(); } });
            render();
          } }, icon('trash', 14)))))));
    box.replaceChildren(h('div', { style: { overflowX: 'auto' } }, t));
  }).catch(e => box.replaceChildren(h('div', { class: 'err' }, errText(e))));
  return box;
}

export function describeSpec(spec) {
  const n = spec.conditions?.length || 0;
  const scope = spec.scope?.type === 'domain' ? 'todo el dominio' : spec.scope?.type === 'custom' ? 'otra OU' : 'mi OU';
  return `${n} condición${n === 1 ? '' : 'es'}${spec.rawFilter ? ' + filtro LDAP' : ''} · ${scope}`;
}

function runSaved(q) {
  const k = q.spec.kind;
  S.kind = k; S.view = 'list';
  const ls = listState(k);
  ls.spec = JSON.parse(JSON.stringify(q.spec));
  ls.presetId = null; ls.savedName = q.name;
  render();
  import('./list.js').then(m => m.runQuery(k));
}

// ---------------------------------------------------------------- Registro
const short = t => (t || '').replace(/,(OU|DC)=.*$/i, '').replace(/^(CN|OU)=/i, '');
const undoText = a => ({ group: a.undo.add ? `Volver a añadir a ${short(a.undo.member)} al grupo ${short(a.undo.group)}` : `Quitar a ${short(a.undo.member)} del grupo ${short(a.undo.group)}`,
  field: `Devolver ${a.undo.attr} de ${short(a.undo.dn)} a «${a.undo.value}»`, move: `Devolver a ${short(a.undo.dn)} a ${short(a.undo.target)}`, enable: `${a.undo.enabled ? 'Habilitar' : 'Deshabilitar'} de nuevo a ${short(a.undo.dn)}` })[a.undo.op] || 'Deshacer';
async function undoAudit(a) {
  if (!(await askConfirm(`¿Deshacer «${a.action}» del ${fmtDate(new Date(a.ts))}? Se hará lo contrario: ${undoText(a)}.`, 'Deshacer'))) return;
  try { await call('audit_undo', { id: a.id }); toast('Hecho: ' + undoText(a)); render(); } catch (e) { toast(errText(e), true); }
}
function renderAudit() {
  const box = h('div', { class: 'card' }, h('div', { class: 'empty' }, spinner()));
  call('audit_list', { limit: 1000 }).then(list => {
    if (!list.length) { box.replaceChildren(h('div', { class: 'empty' }, 'Sin actividad registrada todavía.')); return; }
    const t = h('table', { class: 't' },
      h('thead', null, h('tr', null, ['Fecha', 'Usuario', 'Acción', 'Objeto', 'Detalle', ''].map(x => h('th', { scope: 'col', style: { cursor: 'default' } }, x)))),
      h('tbody', null, list.map(a => h('tr', { style: { cursor: 'default' }, class: a.undone ? 'undone' : null },
        h('td', null, fmtDate(new Date(a.ts))), h('td', { class: 'mono' }, a.user), h('td', null, a.action),
        h('td', { title: a.target }, short(a.target)), h('td', { class: 'muted', title: a.detail }, short(a.detail)),
        h('td', { class: 'ra', style: { textAlign: 'right' } }, a.undone ? h('span', { class: 'chip neu' }, 'Deshecho')
          : a.undo ? h('button', { class: 'btn sm', title: undoText(a), onclick: () => undoAudit(a) }, icon('undo', 13), 'Deshacer') : null)))));
    box.replaceChildren(h('div', { class: 'small muted', style: { padding: '12px 16px' } }, 'Registro local de este equipo: conexiones, cambios de OU, exportaciones, consultas de contraseñas LAPS y claves BitLocker, y cambios.'),
      h('div', { class: 'tbl-wrap' }, t));
  }).catch(e => box.replaceChildren(h('div', { class: 'err' }, errText(e))));
  return box;
}

// ---------------------------------------------------------------- Copia local y avisos de Windows
const kb = n => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`;
function cacheCard(line) {
  const c = S.cfg;
  const set = async s => { try { S.cfg = await call('update_settings', { s }); render(); } catch (e) { toast(errText(e), true); } };
  const mode = h('select', { class: 'select', 'aria-label': 'Copia local', onchange: e => set({ cacheOn: e.target.value === 'on' }) },
    h('option', { value: 'on' }, 'Activada: abrir al instante y comprobar con AD'), h('option', { value: 'off' }, 'Desactivada: preguntar siempre a AD'));
  mode.value = c.cacheOn === false ? 'off' : 'on';
  const every = h('select', { class: 'select', 'aria-label': 'Comprobar cambios', disabled: c.cacheOn === false, onchange: e => set({ cacheMinutes: +e.target.value }) },
    [2, 5, 10, 15, 30].map(n => h('option', { value: n }, `cada ${n} min`)));
  every.value = String(c.cacheMinutes || 5);
  const size = h('span', { class: 'small muted' }, '…');
  call('cache_info').then(i => { size.textContent = `${i.queries} consultas guardadas · ${kb(i.bytes)}`; }).catch(() => { size.textContent = ''; });
  return h('div', { class: 'card' }, h('h3', null, 'Copia local'),
    line('Copia local (caché)', mode, 'Las listas que ya abriste salen al momento desde este equipo; a la vez se repite la consulta en AD y se cambia sola.'),
    line('Comprobar cambios', every, 'La lista abierta se vuelve a pedir a AD con esa frecuencia y al volver a la ventana.'),
    line('Tamaño', h('div', { class: 'row' }, size,
      h('button', { class: 'btn sm', onclick: async () => { await call('cache_clear'); for (const k of Object.keys(S.lists)) S.lists[k].cache = null; toast('Copia local vaciada'); render(); } }, icon('trash', 13), 'Vaciar')),
      'Se guarda en la base de datos local de la consola. No guarda contraseñas LAPS ni claves BitLocker.'));
}

function winNotifyCard(line) {
  const P = prefs();
  const W = { locked: true, laps: true, failed: true, ...(P.winNotify || {}) };
  const opt = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!W[key], onchange: e => setPref('winNotify', { ...W, [key]: e.target.checked }) }), label);
  return h('div', { class: 'card' }, h('h3', null, 'Avisos de Windows'),
    line('Avisarme en el escritorio de', h('div', { style: { display: 'grid', gap: '6px' } },
      opt('locked', 'Cuentas bloqueadas nuevas'), opt('laps', 'Contraseñas LAPS caducadas'), opt('failed', 'Informes programados que fallan')),
      'Salen en la esquina de Windows aunque la consola esté minimizada. Se comprueba con la frecuencia de «Avisar de cuentas bloqueadas nuevas».'),
    line('Prueba', h('button', { class: 'btn sm', onclick: () => winNotify('Consola AD', 'Así se verán los avisos en Windows.') }, icon('bell', 13), 'Enviar un aviso de prueba')));
}

/** En la demostración (navegador) simula el aviso de Windows 11; en la app real lo muestra Windows. */
export function winToast({ title, text, actions = [] }) {
  document.querySelector('.wintoast')?.remove();
  const t = h('div', { class: 'wintoast', role: 'status' },
    h('div', { class: 'wt-app' }, h('span', { class: 'wt-ic' }, icon('cube', 12)), 'Consola AD', h('span', { class: 'grow' }), h('span', null, '···'), h('button', { class: 'wt-x', 'aria-label': 'Cerrar', onclick: () => t.remove() }, icon('x', 12))),
    h('div', { class: 'wt-body' }, h('span', { class: 'wt-big' }, icon('bell', 20)), h('div', null, h('b', null, title), h('div', null, text))),
    actions.length ? h('div', { class: 'wt-acts' }, actions.map(a => h('button', { onclick: () => t.remove() }, a))) : null);
  document.body.append(t);
  setTimeout(() => t.remove(), 12000);
}

// ---------------------------------------------------------------- Ajustes
/** Apariencia y avisos: se aplican al momento y se guardan en este equipo. */
function appearanceCard(line) {
  const P = prefs();
  const dens = h('select', { class: 'select', 'aria-label': 'Densidad', onchange: e => { setPref('density', e.target.value); applyLook(root); render(); } },
    h('option', { value: 'normal' }, 'Normal'), h('option', { value: 'compacta' }, 'Compacta (más filas en pantalla)'));
  dens.value = P.density;
  const size = h('select', { class: 'select', 'aria-label': 'Tamaño de letra', onchange: e => { setPref('fontSize', +e.target.value); applyLook(root); render(); } },
    [12, 13, 14, 15, 16, 17].map(n => h('option', { value: n }, `${n} px${n === 14 ? ' (normal)' : ''}`)));
  size.value = String(P.fontSize);
  const on = h('input', { type: 'checkbox', checked: P.notify, onchange: e => { setPref('notify', e.target.checked); startNotify(); render(); } });
  const mins = h('select', { class: 'select', 'aria-label': 'Cada cuántos minutos', disabled: !P.notify, onchange: e => { setPref('notifyMinutes', +e.target.value); startNotify(); } },
    [2, 5, 10, 15, 30].map(n => h('option', { value: n }, `cada ${n} min`)));
  mins.value = String(P.notifyMinutes);
  const look = h('select', { class: 'select', 'aria-label': 'Tema', onchange: e => { setPref('look', e.target.value); applyLook(root); render(); } },
    h('option', { value: 'normal' }, 'Estándar (azul Consola AD)'), h('option', { value: 'cis' }, 'Institucional (colores del CIS)'));
  look.value = P.look || 'normal';
  const centre = h('input', { class: 'input', style: { width: '320px' }, value: P.centre || '', placeholder: 'CIS «Guillermo Miranda» — Murcia', 'aria-label': 'Nombre del centro',
    onchange: e => { setPref('centre', e.target.value.trim()); render(); } });
  const mode = h('select', { class: 'select', 'aria-label': 'Modo claro u oscuro', onchange: async e => { S.cfg = await call('update_settings', { s: { theme: e.target.value } }); applyTheme(); render(); } },
    h('option', { value: 'system' }, 'Como Windows (cambia solo)'), h('option', { value: 'light' }, 'Claro'), h('option', { value: 'dark' }, 'Oscuro'));
  mode.value = S.cfg?.theme || 'system';
  const acc = h('div', { class: 'accents', role: 'radiogroup', 'aria-label': 'Color de acento' }, ACCENTS.map(([id, name, hex]) =>
    h('button', { class: 'accdot' + ((P.accent || 'azul') === id ? ' on' : ''), role: 'radio', 'aria-checked': String((P.accent || 'azul') === id), title: name, 'aria-label': name, style: { background: hex },
      disabled: P.look === 'cis', onclick: () => { setPref('accent', id); applyLook(root); render(); } })));
  return h('div', { class: 'card' }, h('h3', null, 'Apariencia y avisos'),
    line('Modo claro u oscuro', mode, 'Como Windows sigue el modo de Windows y cambia a la vez que él.'),
    line('Color de acento', acc, P.look === 'cis' ? 'El tema institucional usa sus propios colores.' : 'Botones, selección y enlaces.'),
    line('Tema', look, 'Institucional usa los colores de los informes del centro y muestra su nombre arriba.'),
    P.look === 'cis' || S.cfg?.pdfStyle === 'cis' ? line('Nombre del centro', centre, 'Sale en la banda superior de las pantallas (tema institucional) y en la portada y cabecera de los PDF institucionales.') : null,
    S.cfg?.pdfStyle === 'cis' ? line('Organismo', h('input', { class: 'input', style: { width: '320px' }, value: P.centreOrg || '', placeholder: 'Secretaría General de Instituciones Penitenciarias', 'aria-label': 'Organismo',
      onchange: e => setPref('centreOrg', e.target.value.trim()) }), 'Banda inferior de la portada del PDF. Vacío: Gobierno de España · Ministerio del Interior · SGIP.') : null,
    line('Densidad', dens, 'Compacta reduce el espacio entre filas y controles.'),
    line('Tamaño de letra', size),
    line('Avisar de cuentas bloqueadas nuevas', h('div', { class: 'row' }, h('label', { class: 'check' }, on, 'Activado'), mins), 'Aparecen en la campana de la barra superior.'),
    line('Favoritos e historial', h('div', { class: 'row' },
      h('span', { class: 'small muted' }, `${P.favorites.length} favoritos · ${P.history.length} recientes`),
      h('button', { class: 'btn sm', onclick: () => { setPref('history', []); toast('Historial borrado'); render(); } }, 'Borrar historial')),
    'Se ven al abrir Ctrl+K sin escribir y en Inicio.'));
}

function renderSettings() {
  const c = S.cfg;
  const f = {
    server: h('input', { class: 'input', value: c.serverOverride || '', placeholder: 'Automático (el que indique Windows)', style: { width: '320px' } }),
    ldaps: h('input', { type: 'checkbox', checked: c.useLdaps }),
    inactive: h('input', { class: 'input', type: 'number', min: 1, value: c.inactiveDays, style: { width: '100px' } }),
    max: h('input', { class: 'input', type: 'number', min: 100, step: 1000, value: c.maxResults, style: { width: '120px' } }),
    page: h('input', { class: 'input', type: 'number', min: 50, max: 1000, value: c.pageSize, style: { width: '100px' } }),
    save: h('select', { class: 'select' }, h('option', { value: 'descargas' }, 'Directamente en Descargas'), h('option', { value: 'preguntar' }, 'Preguntar dónde guardar cada vez')),
    open: h('input', { type: 'checkbox', checked: !!c.exportOpen }),
    pdf: h('select', { class: 'select' }, h('option', { value: 'sencillo' }, 'Sencillo'), h('option', { value: 'cis' }, 'Institucional (portada azul y cabecera del centro)')),
  };
  f.pdf.value = c.pdfStyle;
  f.save.value = c.exportSave || 'descargas';
  const line = (label, ctl, help) => h('div', { style: { display: 'grid', gridTemplateColumns: '240px 1fr', gap: '12px', padding: '12px 16px', borderBottom: '1px solid var(--line)', alignItems: 'center' } },
    h('div', null, h('div', { style: { fontWeight: 500 } }, label), help ? h('div', { class: 'small muted' }, help) : null), h('div', null, ctl));
  const save = async () => {
    try {
      S.cfg = await call('update_settings', { s: {
        serverOverride: f.server.value, useLdaps: f.ldaps.checked, inactiveDays: +f.inactive.value,
        maxResults: +f.max.value, pageSize: +f.page.value, pdfStyle: f.pdf.value, exportSave: f.save.value, exportOpen: f.open.checked,
      } });
      S.predefined = await call('predefined');
      toast('Ajustes guardados');
      if (!S.domain || S.domain.server !== (S.cfg.serverOverride || S.domain.server)) { S.domain = null; connectQuiet(); }
      render();
    } catch (e) { toast(errText(e), true); }
  };
  const d = S.domain;
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '900px' } },
    h('div', { class: 'card' }, h('h3', null, 'Tu ámbito'),
      line('OU que administras', h('div', { class: 'row' }, h('span', { class: 'mono' }, c.managedOu || '—'),
        h('button', { class: 'btn sm', onclick: openWizard }, 'Cambiar OU…')), 'Fuera de tu ámbito todo es solo lectura.'),
      line('OUs adicionales', h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        ...extraOus().map(o => h('div', { class: 'row' }, h('span', { class: 'mono grow', title: o.dn }, o.dn),
          h('button', { class: 'btn sm ghost', 'aria-label': `Quitar ${o.label} del ámbito`, onclick: async () => {
            try {
              S.cfg = await call('remove_extra_ou', { dn: o.dn }); for (const k of Object.keys(S.lists)) S.lists[k].result = null;
              toast(`${o.label} quitada del ámbito`, { undo: async () => { S.cfg = await call('add_extra_ou', { dn: o.dn, label: o.label }); for (const k of Object.keys(S.lists)) S.lists[k].result = null; render(); } });
              render();
            } catch (e) { toast(errText(e), true); }
          } }, icon('trash', 14)))),
        h('div', null, h('button', { class: 'btn sm', onclick: () => addScopeOu(null) }, 'Añadir OU…'))),
        'Úsalo si tus usuarios y tus equipos están en OUs distintas: «Mi ámbito» buscará en todas.')),
    appearanceCard(line),
    cacheCard(line),
    winNotifyCard(line),
    h('div', { class: 'card' }, h('h3', null, 'Conexión'),
      line('Controlador de dominio', f.server, 'Déjalo vacío para usar el que asigna Windows.'),
      line('Usar LDAPS (636)', h('label', { class: 'check' }, f.ldaps, 'Cifrado TLS en lugar de LDAP sellado con Kerberos'), 'Actívalo si el DC rechaza LDAP sin TLS.'),
      d ? line('Conectado a', h('span', { class: 'mono' }, `${d.server} · ${d.channel} · ${d.connectMs} ms`)) : null),
    h('div', { class: 'card' }, h('h3', null, 'Consultas'),
      line('Días para considerar inactiva', f.inactive, 'Se usa en «Inactivos» y en el estado de cada cuenta.'),
      line('Máximo de resultados', f.max, 'Protege la memoria en dominios grandes.'),
      line('Tamaño de página LDAP', f.page)),
    h('div', { class: 'card' }, h('h3', null, 'Exportación'),
      line('Dónde se guardan', f.save, 'En Descargas no se pregunta nada; si el nombre ya existe se añade (2), (3)…'),
      line('Al terminar', h('label', { class: 'check' }, f.open, 'Abrir el archivo automáticamente'), 'Siempre sale un aviso con «Abrir» y «Abrir carpeta».'),
      line('Estilo del PDF', f.pdf, 'El estilo institucional se podrá elegir aquí cuando esté listo.')),
    h('div', null, h('button', { class: 'btn pri', onclick: save }, 'Guardar ajustes')),
    h('div', { class: 'small muted' }, `Consola AD ${S.version}${isDemo() ? ' · modo demostración con datos ficticios' : ''}`));
}

boot().catch(e => { splash(`Error al iniciar: ${errText(e)}`, 100, true); hideSplash(2500); return Promise.reject(e); }).catch(e => root.replaceChildren(h('div', { class: 'wizard' }, h('div', { class: 'err' }, 'Error al iniciar: ', errText(e)))));
