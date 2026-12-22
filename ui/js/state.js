// Estado compartido de la interfaz.
export const S = {
  cfg: null,
  domain: null,
  version: '',
  view: 'list',          // wizard | inicio | list | detail | saved | audit | settings | laps | …
  kind: 'user',          // user | computer | group | ou
  predefined: [],
  catalogs: {},          // kind -> { columns, defaults, fields }
  lists: {},             // kind -> estado de la vista de lista
  detail: null,          // { dn, data, tab, from, stack, panel } · panel: abierta en el panel lateral
};

export const KINDS = {
  user: { label: 'Usuarios', one: 'usuario', icon: 'user' },
  computer: { label: 'Equipos', one: 'equipo', icon: 'computer' },
  group: { label: 'Grupos', one: 'grupo', icon: 'group' },
  ou: { label: 'Unidades organizativas', one: 'OU', icon: 'ou' },
};

const listeners = new Set();
export const onChange = fn => listeners.add(fn);
export const changed = () => listeners.forEach(fn => fn());

export function listState(kind) {
  if (!S.lists[kind]) {
    S.lists[kind] = {
      presetId: null,
      spec: { kind, scope: { type: 'managed' }, matchAll: true, conditions: [], rawFilter: '', columns: [], post: null },
      result: null, loading: false, error: null, page: 0, sort: null, quick: '', realLL: null, realLoading: false,
      editing: false, showCols: false, selected: null,
    };
  }
  return S.lists[kind];
}

export function visibleColumns(kind) {
  const saved = S.cfg?.columns?.[kind];
  if (saved && saved.length) return saved;
  return S.catalogs[kind]?.defaults || [];
}

/** Olvida los resultados y la ficha abiertos (p. ej. al cambiar de OU). */
export function resetLists() {
  S.lists = {};
  S.detail = null;
  S.ous = null; S.laps = null; S.bitlocker = null; S.health = null; S.sessions = null; S.home = null; S.lockouts = null;
}

/** OUs adicionales del ámbito actual. */
export function extraOus() {
  const m = (S.cfg?.managedOu || '').toLowerCase();
  return (S.cfg?.extraOus || {})[m] || [];
}

/** Nombre corto del ámbito: «Usuarios + Equipos». */
export function scopeName() {
  return [S.cfg?.managedOuLabel || S.cfg?.managedOu || 'Mi OU', ...extraOus().map(o => o.label)].join(' + ');
}
