// Pestañas de trabajo: cada pestaña guarda su vista, sus listados (con filtros y selección) y la ficha abierta.
import { h, icon } from './dom.js';
import { S, KINDS, changed } from './state.js';

let seq = 1;
const KEYS = ['view', 'kind', 'lists', 'detail', 'prevView', 'compare'];

function T() {
  if (!S.tabs) { S.tabs = [{ id: seq++, snap: null }]; S.tabActive = 0; }
  return S.tabs;
}

const snapshot = () => Object.fromEntries(KEYS.map(k => [k, S[k]]));

function restore(snap) {
  for (const k of KEYS) S[k] = snap[k];
  S.lists ||= {};
}

export function saveCurrent() {
  const tabs = T();
  tabs[S.tabActive].snap = snapshot();
}

export function switchTab(i) {
  const tabs = T();
  if (i === S.tabActive || !tabs[i]) return;
  saveCurrent();
  S.tabActive = i;
  restore(tabs[i].snap);
  changed();
}

/** Nueva pestaña. Sin `snap` empieza en Inicio; con `clone`, copia la vista actual (sus filtros). */
export function newTab({ clone = false } = {}) {
  const tabs = T();
  saveCurrent();
  const snap = clone
    ? { ...snapshot(), lists: structuredClone(Object.fromEntries(Object.entries(S.lists).map(([k, v]) => [k, { ...v, multi: new Set(), selInfo: new Map(), loading: false }]))), detail: S.detail ? { ...S.detail } : null }
    : { view: 'inicio', kind: S.kind, lists: {}, detail: null, prevView: null, compare: null };
  tabs.splice(S.tabActive + 1, 0, { id: seq++, snap });
  S.tabActive++;
  restore(snap);
  changed();
}

/** Abre la ficha de un objeto a pantalla completa en una pestaña nueva. */
export async function openInNewTab(dn) {
  newTab();
  const { openDetail } = await import('./detail.js');
  openDetail(dn, 'resumen', { full: true });
}

export function closeTab(i = S.tabActive) {
  const tabs = T();
  if (tabs.length === 1) return;
  if (i === S.tabActive) {
    tabs.splice(i, 1);
    S.tabActive = Math.min(i, tabs.length - 1);
    restore(tabs[S.tabActive].snap);
  } else {
    saveCurrent();
    tabs.splice(i, 1);
    if (i < S.tabActive) S.tabActive--;
  }
  changed();
}

export function cycleTab(dir) {
  const tabs = T();
  if (tabs.length > 1) switchTab((S.tabActive + dir + tabs.length) % tabs.length);
}

/** Al cambiar de OU, todas las pestañas olvidan sus resultados. */
export function resetAllTabs() {
  for (const t of T()) if (t.snap) { t.snap.lists = {}; t.snap.detail = null; if (t.snap.view === 'detail' || t.snap.view === 'compare') t.snap.view = 'inicio'; }
}

const TITLES = { inicio: 'Inicio', manual: 'Manual', acerca: 'Acerca de', saved: 'Filtros guardados', bloqueos: 'Bloqueos y fallos', audit: 'Registro', settings: 'Ajustes', laps: 'LAPS', bitlocker: 'BitLocker', sesiones: 'Sesiones', salud: 'Salud del ámbito', masivas: 'Acciones masivas', compare: 'Comparar', limpieza: 'Limpieza de equipos', historial: 'Historial de sesiones', dividida: 'Vista dividida', programados: 'Informes programados' };

function titleOf(st) {
  if (st.view === 'detail') return st.detail?.data?.name || 'Ficha';
  if (st.view === 'list') {
    const ls = st.lists?.[st.kind];
    const sc = ls?.spec?.scope;
    const where = sc?.type === 'custom' ? ` · ${sc.dn.split(/(?<!\\),/)[0].replace(/^\w+=/, '')}` : '';
    const preset = ls?.presetId && S.predefined.find(p => p.id === ls.presetId);
    return `${KINDS[st.kind]?.label || 'Lista'}${preset && preset.label !== 'Todos' ? ' · ' + preset.label : ''}${ls?.view ? ' · ' + ls.view.name : ''}${where}`;
  }
  if (st.view === 'compare' && st.compare?.a?.name) return `${st.compare.a.name} ↔ ${st.compare.b?.name || '…'}`;
  return TITLES[st.view] || st.view;
}

/** Barra de pestañas (encima de la cabecera). */
export function renderTabs() {
  const tabs = T();
  return h('div', { class: 'wtabs', role: 'tablist', 'aria-label': 'Pestañas de trabajo' },
    tabs.map((t, i) => {
      const on = i === S.tabActive;
      const title = titleOf(on ? snapshot() : t.snap || {});
      return h('div', { class: 'wtab' + (on ? ' on' : ''), role: 'tab', 'aria-selected': on ? 'true' : 'false', tabindex: 0, title,
        onclick: () => switchTab(i),
        onauxclick: e => { if (e.button === 1) { e.preventDefault(); closeTab(i); } },
        onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTab(i); } } },
      h('span', { class: 'tt' }, title),
      tabs.length > 1 ? h('button', { class: 'x', 'aria-label': `Cerrar pestaña ${title}`, title: 'Cerrar (Ctrl+W)', onclick: e => { e.stopPropagation(); closeTab(i); } }, '×') : null);
    }),
    h('button', { class: 'wtab add', title: 'Nueva pestaña con la vista actual (Ctrl+T)', 'aria-label': 'Nueva pestaña', onclick: () => newTab({ clone: true }) }, icon('plus', 14)));
}
