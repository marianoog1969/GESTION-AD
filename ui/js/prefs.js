// Preferencias de interfaz de este equipo (densidad, letra, anchos de columna, favoritos, historial, avisos).
// Se guardan en el almacenamiento local de la ventana: no van a AD ni a config.json.
const KEY = 'consola-ad-ui';

const DEFAULTS = {
  density: 'normal',      // normal | compacta
  look: 'normal',         // normal | cis (tema institucional)
  centre: '',             // nombre del centro en la banda del tema institucional
  centreOrg: '',
  fontSize: 14,           // 12–17
  widths: {},             // kind -> { colId: px }
  favorites: [],          // [{ dn, name, kind }]
  history: [],            // [{ dn, name, kind, at }]
  notify: true,           // avisar de cuentas bloqueadas nuevas
  notifyMinutes: 5,
  views: [],              // vistas guardadas: [{ id, name, kind, spec, presetId, columns, sort, colf, quick }]
  templates: [],          // plantillas de alta: [{ id, name, parent, parentLabel, fields: {}, groups: [{ dn, name }], enabled, mustChange }]
};

let P = load();

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}

export const prefs = () => P;

export function setPref(k, v) {
  P[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(P)); } catch { /* sin almacenamiento */ }
}

/** Aplica densidad y tamaño de letra a la ventana. */
export function applyLook(root) {
  root.classList.toggle('compact', P.density === 'compacta');
  root.classList.toggle('cis', P.look === 'cis');
  root.style.setProperty('--k', String(P.fontSize / 14));
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export const isFavorite = dn => P.favorites.some(f => same(f.dn, dn));

export function toggleFavorite(o) {
  const list = isFavorite(o.dn) ? P.favorites.filter(f => !same(f.dn, o.dn)) : [{ dn: o.dn, name: o.name, kind: o.kind }, ...P.favorites].slice(0, 50);
  setPref('favorites', list);
  return isFavorite(o.dn);
}

export function pushHistory(o) {
  setPref('history', [{ dn: o.dn, name: o.name, kind: o.kind, at: Date.now() }, ...P.history.filter(x => !same(x.dn, o.dn))].slice(0, 30));
}

/** Tras mover un objeto, sus favoritos e historial siguen apuntando a él. */
export function renameDn(from, to) {
  const fix = l => l.map(x => same(x.dn, from) ? { ...x, dn: to } : x);
  setPref('favorites', fix(P.favorites));
  setPref('history', fix(P.history));
}

export function colWidth(kind, id) { return P.widths[kind]?.[id] || null; }

export function setColWidth(kind, id, px) {
  const w = { ...P.widths, [kind]: { ...(P.widths[kind] || {}), [id]: px } };
  setPref('widths', w);
}

export function resetColWidths(kind) {
  const w = { ...P.widths }; delete w[kind];
  setPref('widths', w);
}

// ---------------------------------------------------------------- vistas guardadas
export const views = () => P.views || [];

export function saveView(v) {
  const list = views().filter(x => x.name.toLowerCase() !== v.name.toLowerCase());
  setPref('views', [...list, { ...v, id: v.id || `v${Date.now()}` }].sort((a, b) => a.name.localeCompare(b.name)));
}

export function deleteView(id) {
  const old = views().find(v => v.id === id);
  setPref('views', views().filter(v => v.id !== id));
  return old;
}

// ---------------------------------------------------------------- plantillas de alta
export const templates = () => P.templates || [];

export function saveTemplate(t) {
  const list = templates().filter(x => x.id !== t.id && x.name.toLowerCase() !== t.name.toLowerCase());
  setPref('templates', [...list, { ...t, id: t.id || `t${Date.now()}` }].sort((a, b) => a.name.localeCompare(b.name)));
}

export function deleteTemplate(id) { setPref('templates', templates().filter(t => t.id !== id)); }
