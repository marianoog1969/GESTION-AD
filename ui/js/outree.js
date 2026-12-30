// Árbol de OUs fijo en la barra lateral, como en la consola clásica: pulsar una OU muestra su contenido.
import { call } from './api.js';
import { h, icon, errText, spinner, toast } from './dom.js';
import { S, changed, listState, extraOus } from './state.js';
import { showMenu, anchorPoint } from './ctxmenu.js';
import { dropTarget } from './dnd.js';
import { moveObjects } from './admin.js';
import { toggleFavorite, isFavorite } from './prefs.js';

const parentOf = dn => dn.split(/(?<!\\),/).slice(1).join(',');
const low = s => (s || '').toLowerCase();

/** ¿Está el DN dentro de mi ámbito (OU administrada u OUs añadidas)? */
export function inMyScope(dn) {
  const d = low(dn);
  return [S.cfg?.managedOu, ...extraOus().map(o => o.dn)].filter(Boolean).map(low).some(b => d === b || d.endsWith(',' + b));
}

const T = () => (S.ouTree ||= { list: null, loading: false, error: null, open: null, filter: '', collapsed: false });

export async function loadTree(force = false) {
  const t = T();
  if (t.loading || (t.list && !force)) return;
  t.loading = true; t.error = null; changed();
  try { t.list = await call('list_ous'); } catch (e) { t.error = errText(e); }
  t.loading = false; changed();
}

/** OU que se está mostrando en el listado actual (si se abrió desde el árbol u «Otra OU»). */
function browsing() {
  if (S.view !== 'list') return null;
  const sc = listState(S.kind).spec.scope;
  return sc.type === 'custom' ? low(sc.dn) : null;
}

/** Muestra el contenido de una OU en el listado. */
export async function browseOu(o, kind) {
  const k = kind || (['user', 'computer', 'group'].includes(S.kind) ? S.kind : 'user');
  const ls = listState(k);
  ls.spec.scope = { type: 'custom', dn: o.dn, subtree: false };
  S.kind = k; S.view = 'list';
  if (S.detail?.panel) S.detail = null;
  const m = await import('./list.js');
  const prefix = { user: 'u_', computer: 'c_', group: 'g_' }[k];
  await m.runPreset(k, S.predefined.find(p => p.id.startsWith(prefix)) || null);
}

function expandTo(t, dn) {
  let p = parentOf(dn);
  while (p && p.includes('=')) { t.open.add(low(p)); p = parentOf(p); }
}

/** Sección del árbol para la barra lateral. `onManage(o)`: pasar a administrar esa OU. `onList()`: verlas en una tabla. */
export function renderOuTree({ onManage, onList }) {
  const t = T();
  if (!t.list && !t.loading && !t.error && S.domain) setTimeout(loadTree);
  const managed = low(S.cfg?.managedOu);
  const extra = new Set(extraOus().map(o => low(o.dn)));
  const cur = browsing();
  const box = h('div', { class: 'stree', role: 'region', 'aria-label': 'Árbol de OUs' });
  box.append(h('div', { class: 'sh' },
    h('button', { 'aria-label': t.collapsed ? 'Mostrar árbol' : 'Ocultar árbol', 'aria-expanded': t.collapsed ? 'false' : 'true', onclick: () => { t.collapsed = !t.collapsed; changed(); } }, icon(t.collapsed ? 'chev' : 'chevd', 13)),
    h('span', { class: 'grow' }, 'Árbol de OUs'),
    h('button', { title: 'Ver las OUs en una lista', 'aria-label': 'Ver las OUs en una lista', onclick: onList }, icon('log', 12)),
    h('button', { title: 'Volver a leer las OUs', 'aria-label': 'Volver a leer las OUs', onclick: () => loadTree(true) }, icon('refresh', 12))));
  if (t.collapsed) return box;
  if (t.error) { box.append(h('div', { class: 'small', style: { color: '#ff8f86', padding: '0 12px' } }, t.error)); return box; }
  if (!t.list) { box.append(h('div', { class: 'small', style: { color: '#93a0b8', padding: '0 12px' } }, spinner(), ' Leyendo OUs…')); return box; }

  const byDn = new Map(t.list.map(o => [low(o.dn), o]));
  const kids = new Map();
  const roots = [];
  for (const o of t.list) {
    const p = low(parentOf(o.dn));
    if (byDn.has(p)) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(o); } else roots.push(o);
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'es');
  roots.sort(byName); for (const l of kids.values()) l.sort(byName);
  if (!t.open) { t.open = new Set(); if (managed) { expandTo(t, S.cfg.managedOu); t.open.add(managed); } }

  const filter = h('input', { class: 'tf', placeholder: 'Filtrar OUs…', 'aria-label': 'Filtrar OUs', value: t.filter });
  filter.addEventListener('input', () => { t.filter = filter.value; drawNodes(); });
  filter.addEventListener('keydown', e => { if (e.key === 'ArrowDown') { e.preventDefault(); nodes.querySelector('.ol')?.focus(); } if (e.key === 'Escape' && filter.value) { e.stopPropagation(); filter.value = t.filter = ''; drawNodes(); } });
  const nodes = h('div', { class: 'otree', role: 'tree' });

  const menuFor = (o, x, y, from) => {
    const isMine = low(o.dn) === managed;
    showMenu(x, y, [{ header: o.path },
      { label: 'Ver usuarios aquí', icon: 'user', onclick: () => browseOu(o, 'user') },
      { label: 'Ver equipos aquí', icon: 'computer', onclick: () => browseOu(o, 'computer') },
      { label: 'Ver grupos aquí', icon: 'group', onclick: () => browseOu(o, 'group') },
      'sep',
      { label: isMine ? 'Ya es la OU que administras' : 'Administrar esta OU', icon: 'check', disabled: isMine, onclick: () => onManage({ dn: o.dn, label: o.name }) },
      { label: 'Añadir a mi ámbito', icon: 'ou', disabled: isMine || extra.has(low(o.dn)), title: extra.has(low(o.dn)) ? 'Ya está en tu ámbito' : null, onclick: async () => {
        try { S.cfg = await call('add_extra_ou', { dn: o.dn, label: o.name }); for (const k of Object.keys(S.lists)) S.lists[k].result = null; toast(`${o.name} añadida a tu ámbito`, { undo: async () => { S.cfg = await call('remove_extra_ou', { dn: o.dn }); for (const k of Object.keys(S.lists)) S.lists[k].result = null; changed(); } }); changed(); }
        catch (e) { toast(errText(e), true); }
      } },
      { label: isFavorite(o.dn) ? 'Quitar de favoritos' : 'Añadir a favoritos', icon: 'star', onclick: () => { const on = toggleFavorite({ dn: o.dn, name: o.name, kind: 'ou' }); toast(on ? `${o.name} añadida a favoritos` : `${o.name} quitada de favoritos`); changed(); } },
      { label: 'Copiar DN', icon: 'copy', onclick: () => navigator.clipboard.writeText(o.dn).then(() => toast('DN copiado')).catch(() => toast('No se pudo copiar', true)) }], from);
  };

  const node = (o, depth, forceOpen) => {
    const key = low(o.dn);
    const ch = kids.get(key) || [];
    const open = forceOpen || t.open.has(key);
    const out = [];
    const label = h('button', { class: 'ol', role: 'treeitem', 'aria-expanded': ch.length ? String(open) : null, title: `${o.path}\n${o.writable ? 'Tienes permisos de escritura' : 'Solo lectura'}\nClic derecho: más opciones`,
      onclick: () => browseOu(o),
      oncontextmenu: e => { e.preventDefault(); menuFor(o, e.clientX, e.clientY, e.currentTarget); },
      onkeydown: e => {
        const all = [...nodes.querySelectorAll('.ol')];
        const i = all.indexOf(e.currentTarget);
        if (e.key === 'ArrowDown') { e.preventDefault(); all[i + 1]?.focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); (all[i - 1] || filter).focus(); }
        else if (e.key === 'ArrowRight' && ch.length && !open) { e.preventDefault(); t.open.add(key); t.focus = key; drawNodes(); }
        else if (e.key === 'ArrowLeft' && open && ch.length) { e.preventDefault(); t.open.delete(key); t.focus = key; drawNodes(); }
        else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const [x, y] = anchorPoint(e.currentTarget); menuFor(o, x, y, e.currentTarget); }
      } },
    icon('ou', 14, 1.8), h('span', null, o.name),
    key === managed ? h('span', { class: 'mine', title: 'La OU que administras' }, 'tu OU') : extra.has(key) ? h('span', { class: 'mine', title: 'En tu ámbito' }, 'ámbito') : null,
    o.writable ? null : h('span', { class: 'ro', title: 'Solo lectura' }, icon('lock', 11)));
    label.dataset.key = key;
    const row = h('div', { class: 'onode' + (cur === key ? ' on' : ''), style: { paddingLeft: `${depth * 12}px` } },
      ch.length ? h('button', { class: 'tw', tabindex: -1, 'aria-label': open ? 'Contraer' : 'Expandir', onclick: () => { if (open) t.open.delete(key); else t.open.add(key); drawNodes(); } }, icon(open ? 'chevd' : 'chev', 12))
        : h('span', { class: 'tw' }), label);
    dropTarget(row, {
      title: `Soltar para mover a ${o.name}`,
      accept: items => {
        if (!inMyScope(o.dn)) return 'Esta OU está fuera de tu ámbito';
        if (items.some(x => x.inManaged === false || !inMyScope(x.dn))) return 'Algún objeto está fuera de tu ámbito';
        if (items.every(x => low(parentOf(x.dn)) === key)) return 'Ya están en esta OU';
        return true;
      },
      onDrop: items => moveObjects(items, { dn: o.dn, name: o.name }),
    });
    out.push(row);
    if (open) for (const c of ch) out.push(...node(c, depth + 1, forceOpen));
    return out;
  };

  const drawNodes = () => {
    const q = low(t.filter.trim());
    let list;
    if (q) {
      const hits = t.list.filter(o => low(o.path).includes(q)).slice(0, 200);
      list = hits.length ? hits.map(o => {
        const n = node(o, 0, false)[0];
        n.querySelector('.ol span').textContent = o.path;
        n.querySelector('.tw')?.replaceWith(h('span', { class: 'tw' }));
        return n;
      }) : [h('div', { class: 'small', style: { color: '#93a0b8', padding: '4px 12px' } }, 'Ninguna OU coincide.')];
    } else list = roots.flatMap(r => node(r, 0, false));
    nodes.replaceChildren(...list);
    if (t.focus) { nodes.querySelector(`.ol[data-key="${CSS.escape(t.focus)}"]`)?.focus(); t.focus = null; }
  };
  drawNodes();
  box.append(filter, nodes);
  return box;
}
