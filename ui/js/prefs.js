// Preferencias de interfaz de este equipo (densidad, letra, anchos de columna, favoritos, historial, avisos).
// Se guardan en el almacenamiento local de la ventana: no van a AD ni a config.json.
const KEY = 'consola-ad-ui';

const DEFAULTS = {
  density: 'normal',      // normal | compacta
  look: 'normal',
  accent: 'azul',         // color de acento (tema estándar)
  sideMini: false,        // barra lateral plegada a iconos
  trend: {},              // recuentos de Inicio por día: { 'AAAA-MM-DD': { id: n } } (para los minigráficos)         // normal | cis (tema institucional)
  homeSnap: null,         // último resumen de Inicio (recuentos y listas cortas) para enseñarlo al abrir mientras se actualiza
  centre: '',             // nombre del centro en la banda del tema institucional
  centreOrg: '',
  fontSize: 14,           // 12–17
  widths: {},             // kind -> { colId: px }
  favorites: [],          // [{ dn, name, kind }]
  history: [],            // [{ dn, name, kind, at }]
  notify: true,           // avisar de cuentas bloqueadas nuevas
  notifyMinutes: 5,
  winNotify: { locked: true, laps: true, failed: true }, // avisos en el escritorio de Windows
  updates: true,          // avisar de versiones nuevas publicadas en GitHub
  updateSeen: '',         // última versión de la que ya se avisó con un mensaje
  schedules: [],          // informes programados: [{ id, name, source, format, freq, day, at, folder, skipEmpty, on, last }]
  views: [],              // filtros guardados: [{ id, name, kind, spec, presetId, columns, sort, colf, quick, pinned, usedAt }]
  savedMigrated: false,   // las consultas de «Mis consultas» (hasta la 1.5) ya se pasaron a filtros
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
  root.dataset.acc = P.accent || 'azul';
  root.classList.add('pro');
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

// ---------------------------------------------------------------- filtros guardados
export const views = () => P.views || [];

/** Guarda un filtro nuevo o sustituye al que tiene el mismo id (o el mismo nombre y tipo). Devuelve el guardado. */
export function saveView(v) {
  const out = { ...v, id: v.id || `v${Date.now()}` };
  const list = views().filter(x => x.id !== out.id && !(x.kind === out.kind && x.name.toLowerCase() === out.name.toLowerCase()));
  setPref('views', [...list, out].sort((a, b) => a.name.localeCompare(b.name)));
  return out;
}

/** Cambia algún dato de un filtro (nombre, fijado, último uso) sin tocar lo demás. */
export function patchView(id, patch) {
  setPref('views', views().map(v => (v.id === id ? Object.assign(v, patch) : v)).sort((a, b) => a.name.localeCompare(b.name)));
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

/** Colores de acento que se pueden elegir en Ajustes. */
export const ACCENTS = [['azul', 'Azul', '#2350c8'], ['indigo', 'Índigo', '#5b4bdb'], ['violeta', 'Violeta', '#8b3fd1'], ['rosa', 'Frambuesa', '#c2255c'], ['naranja', 'Naranja', '#d0541a'], ['verde', 'Verde', '#16804a'], ['turquesa', 'Turquesa', '#0b7f8a'], ['grafito', 'Grafito', '#475569']];

/** Guarda los recuentos de hoy y devuelve los de los últimos `days` días por indicador. */
export function recordTrend(counts, days = 14) {
  const today = new Date().toISOString().slice(0, 10);
  const t = { ...(P.trend || {}), [today]: counts };
  const keep = Object.keys(t).sort().slice(-60);
  setPref('trend', Object.fromEntries(keep.map(k => [k, t[k]])));
  const out = {};
  for (let i = days - 1; i >= 0; i--) {
    const k = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    for (const [id] of Object.entries(counts)) (out[id] ||= []).push(P.trend[k]?.[id] ?? null);
  }
  return out;
}
