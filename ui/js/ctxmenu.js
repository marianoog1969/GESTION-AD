// Menú contextual (clic derecho, tecla Menú o Mayús+F10) para filas de objetos y nodos del árbol de OUs.
import { call } from './api.js';
import { h, icon, toast, errText, spinner } from './dom.js';
import { openDetail } from './detail.js';
import { unlockObj, setEnabledObj, resetModal, editModal, bulkAction, moveObjects, groupMembers, resetComputerModal, deleteObjects } from './admin.js';
import { pickOu } from './oupicker.js';
import { isFavorite, toggleFavorite } from './prefs.js';
import { changed } from './state.js';

/** Elige un objeto con la búsqueda global (Ctrl+K en modo selección). `kinds`: tipos admitidos. */
export async function pickObject(title, kinds) {
  const app = await import('./app.js');
  return app.pickWithPalette(title, kinds);
}

export async function moveTo(items) {
  const o = await pickOu(items.length === 1 ? `Mover «${items[0].name}» a…` : `Mover ${items.length} objetos a…`);
  if (o) moveObjects(items, { dn: o.dn, name: o.name });
}

export async function addToGroup(items) {
  const g = await pickObject(items.length === 1 ? `Añadir «${items[0].name}» a un grupo: escribe parte del nombre del grupo` : `Añadir ${items.length} objetos a un grupo: escribe parte del nombre del grupo`, ['group']);
  if (g) groupMembers(items, { dn: g.dn, name: g.name }, true);
}

/** Añadir miembros a un grupo: buscador de usuarios, equipos o grupos. */
export async function addMembers(group) {
  const m = await pickObject(`Añadir a «${group.name}»: busca el usuario, equipo o grupo`, ['user', 'computer', 'group']);
  if (m) groupMembers([m], { dn: group.dn, name: group.name }, true);
}

/** Menú con los grupos del objeto para quitarlo de uno. */
export function removeFromGroupMenu(x, y, o) {
  if (!o.memberOf?.length) { toast(`${o.name} no es miembro directo de ningún grupo`, { ms: 2500 }); return; }
  showMenu(x, y, [{ header: `Quitar a ${o.name} de…` }, ...o.memberOf.slice(0, 40).map(g => ({
    label: g.name, icon: 'group', title: g.dn,
    onclick: () => groupMembers([{ dn: o.dn, name: o.name }], { dn: g.dn, name: g.name }, false),
  }))]);
}

export async function compareWith(o) {
  const other = await pickObject(`Comparar «${o.name}» con…`, [o.kind]);
  if (other) (await import('./compare.js')).openCompare(o.dn, other.dn);
}

let current = null;

export function closeMenu() {
  if (!current) return;
  current.remove();
  document.removeEventListener('keydown', onKey, true);
  document.removeEventListener('mousedown', onDown, true);
  window.removeEventListener('blur', closeMenu);
  window.removeEventListener('resize', closeMenu);
  current = null;
}

function onDown(e) { if (current && !current.contains(e.target)) closeMenu(); }

function onKey(e) {
  if (!current) return;
  const items = [...current.querySelectorAll('button:not(:disabled)')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const back = current._from; closeMenu(); back?.focus?.(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === 'Tab') { e.preventDefault(); }
}

/**
 * Muestra un menú en (x, y). `items`: { label, icon, onclick, disabled, title, danger, kbd } | 'sep' | { header }.
 * `items` puede ser una promesa: se muestra un indicador mientras llega.
 */
export function showMenu(x, y, items, from = null) {
  closeMenu();
  const menu = h('div', { class: 'card ctx', role: 'menu' });
  menu._from = from;
  const fill = list => {
    menu.replaceChildren(...list.filter(Boolean).map(it => {
      if (it === 'sep') return h('div', { class: 'cs', role: 'separator' });
      if (it.header) return h('div', { class: 'ch', title: it.header }, it.header);
      return h('button', {
        role: 'menuitem', class: it.danger ? 'danger' : null, disabled: !!it.disabled, title: it.title || null,
        onclick: () => { closeMenu(); it.onclick(); },
      }, icon(it.icon || 'chev', 15, 1.8), h('span', null, it.label), it.kbd ? h('span', { class: 'kb' }, it.kbd) : null);
    }));
    place();
    menu.querySelector('button:not(:disabled)')?.focus();
  };
  const place = () => {
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(x, innerWidth - r.width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(y, innerHeight - r.height - 6))}px`;
  };
  (document.getElementById('app') || document.body).append(menu);
  current = menu;
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('mousedown', onDown, true);
  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', closeMenu);
  if (Array.isArray(items)) fill(items);
  else {
    menu.replaceChildren(h('div', { class: 'ch' }, spinner(), ' Comprobando permisos…'));
    place();
    items.then(l => { if (current === menu) fill(l); })
      .catch(e => { if (current === menu) fill([{ header: errText(e) }]); });
  }
  return menu;
}

/** Posición para abrir el menú desde el teclado: bajo el elemento. */
export function anchorPoint(el) {
  const r = el.getBoundingClientRect();
  return [r.left + 24, r.top + Math.min(r.height, 30)];
}

export async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { toast('No se pudo copiar al portapapeles', true); }
}

/** Menú de un objeto (usuario, equipo, grupo, OU). Lee la ficha para saber qué se puede hacer. */
export function objectMenu(x, y, dn, from = null) {
  const items = call('get_object', { dn }).then(o => {
    const a = o.admin;
    const inScope = o.inManaged && a;
    const why = !o.inManaged ? 'Fuera de tu OU: solo lectura' : null;
    const out = [{ header: `${o.kindLabel} · ${o.name}` },
      { label: 'Ver en el panel', icon: 'panel', kbd: 'Intro', onclick: () => openDetail(dn) },
      { label: 'Abrir ficha completa', icon: 'expand', onclick: () => openDetail(dn, 'resumen', { full: true }) },
      { label: 'Abrir en pestaña nueva', icon: 'tab', kbd: 'clic central', onclick: () => import('./tabs.js').then(m => m.openInNewTab(dn)) }];
    if (o.kind === 'user' || o.kind === 'computer') out.push('sep');
    if (o.kind === 'user') {
      out.push({ label: 'Desbloquear', icon: 'unlock', disabled: !inScope || !a.locked || !a.canUnlock,
        title: why || (!a?.locked ? 'La cuenta no está bloqueada' : !a.canUnlock ? 'Tus permisos no permiten desbloquearla' : null),
        onclick: () => unlockObj(o) });
      out.push({ label: 'Restablecer contraseña…', icon: 'key', disabled: !inScope || !a.canReset,
        title: why || (!a?.canReset ? 'Tus permisos no permiten restablecerla' : null), onclick: () => resetModal(o) });
      out.push({ label: 'Nuevo usuario como este…', icon: 'plus', title: 'Asistente de alta con su OU, campos y grupos', onclick: () => import('./create.js').then(m => m.newUserLike(o)) });
      out.push({ label: 'Crear plantilla desde este usuario…', icon: 'copy', onclick: () => import('./create.js').then(m => m.templateFromUser(o)) });
    }
    if (o.kind === 'computer') {
      out.push({ label: 'Ver contraseña LAPS', icon: 'laps', onclick: () => openDetail(dn, 'laps') });
      out.push({ label: 'Ver claves BitLocker', icon: 'lock', onclick: () => openDetail(dn, 'bitlocker') });
      out.push({ label: 'Sesiones e historial', icon: 'monitor', onclick: () => openDetail(dn, 'sesiones') });
      out.push({ label: 'Restablecer cuenta de equipo…', icon: 'key', disabled: !inScope || !a?.canReset,
        title: why || (!a?.canReset ? 'Tus permisos no permiten restablecer la cuenta' : 'Para cuando falla la relación de confianza con el dominio'), onclick: () => resetComputerModal(o) });
    }
    if (o.kind === 'user' || o.kind === 'computer') {
      const dis = a?.disabled;
      out.push({ label: dis ? 'Habilitar' : 'Deshabilitar', icon: 'power', danger: !dis, disabled: !inScope || !a.canEnable,
        title: why || (!a?.canEnable ? 'Tus permisos no permiten cambiar el estado' : null), onclick: () => setEnabledObj(o, !!dis) });
    }
    if (a) {
      const editable = a.fields.some(f => f.writable);
      out.push({ label: 'Editar campos…', icon: 'edit', disabled: !inScope || !editable, title: why || (!editable ? 'No tienes permiso para editar campos' : null), onclick: () => editModal(o) });
    }
    const me = { dn: o.dn, name: o.name, kind: o.kind, inManaged: o.inManaged };
    out.push('sep');
    if (o.kind !== 'ou') {
      out.push({ label: 'Mover a otra OU…', icon: 'move', disabled: !o.inManaged, title: why, onclick: () => moveTo([me]) });
      out.push({ label: 'Añadir a un grupo…', icon: 'group', onclick: () => addToGroup([me]) });
      out.push({ label: 'Quitar de un grupo…', icon: 'x', disabled: !o.memberOf?.length, title: o.memberOf?.length ? null : 'No es miembro directo de ningún grupo', onclick: () => removeFromGroupMenu(x, y, o) });
    }
    if (o.kind === 'group') out.push({ label: 'Añadir miembros…', icon: 'plus', disabled: !o.inManaged, title: why || 'También puedes arrastrar filas sobre el panel de este grupo', onclick: () => addMembers(o) });
    if (['user', 'computer', 'group'].includes(o.kind)) out.push({ label: 'Comparar con…', icon: 'compare', onclick: () => compareWith(me) });
    if (o.kind === 'user' || o.kind === 'computer') out.push({ label: 'Borrar…', icon: 'trash', danger: true, disabled: !inScope || !a.canDelete, title: why || null, onclick: () => deleteObjects([me]) });
    out.push({ label: isFavorite(o.dn) ? 'Quitar de favoritos' : 'Añadir a favoritos', icon: 'star', onclick: () => { const on = toggleFavorite(me); toast(on ? `${o.name} añadido a favoritos` : `${o.name} quitado de favoritos`); changed(); } });
    out.push('sep',
      { label: 'Copiar nombre', icon: 'copy', onclick: () => copyText(o.name, 'Nombre copiado') },
      { label: 'Copiar DN', icon: 'copy', onclick: () => copyText(o.dn, 'DN copiado') });
    return out;
  });
  return showMenu(x, y, items, from);
}

/**
 * Menú para varias filas seleccionadas. `rows`: [{ dn, name, kind, inManaged }].
 * `extra`: entradas añadidas al final (p. ej. exportar la selección).
 */
export function selectionMenu(x, y, rows, kind, extra = [], from = null) {
  return showMenu(x, y, selectionItems(rows, kind, extra), from);
}

/** Entradas de las acciones sobre una selección. Las marcadas con `quick` salen también como botones en la barra flotante. */
export function selectionItems(rows, kind, extra = []) {
  const own = rows.filter(r => r.inManaged !== false);
  const ro = rows.length - own.length;
  const note = ro ? ` · ${ro} fuera de tu OU` : '';
  const list = [{ header: `${rows.length} seleccionados${note}` }];
  if (kind === 'user') list.push({ quick: 'Desbloquear', label: `Desbloquear (${own.length})`, icon: 'unlock', disabled: !own.length, onclick: () => bulkAction(own, 'unlock') });
  if (kind === 'user' || kind === 'computer') {
    list.push({ label: `Habilitar (${own.length})`, icon: 'power', disabled: !own.length, onclick: () => bulkAction(own, 'enable') });
    list.push({ quick: 'Deshabilitar', label: `Deshabilitar (${own.length})`, icon: 'power', danger: true, disabled: !own.length, onclick: () => bulkAction(own, 'disable') });
  }
  if (kind === 'user') list.push({ quick: 'Editar campos', label: `Editar campos… (${own.length})`, icon: 'edit', disabled: !own.length, onclick: () => import('./bulkedit.js').then(m => m.bulkEdit(own.map(r => ({ ...r, kind: r.kind || kind })))) });
  const deletable = own.filter(r => r.kind === 'user' || r.kind === 'computer' || ((kind === 'user' || kind === 'computer') && !r.kind));
  if (kind === 'user' || kind === 'computer') list.push({ quick: 'Borrar', label: `Borrar… (${deletable.length})`, icon: 'trash', danger: true, disabled: !deletable.length, onclick: () => deleteObjects(deletable.map(r => ({ ...r, kind: r.kind || kind }))) });
  list.push('sep',
    { quick: 'Mover', label: `Mover a otra OU… (${own.length})`, icon: 'move', disabled: !own.length, onclick: () => moveTo(own) },
    { quick: 'A un grupo', label: `Añadir a un grupo… (${rows.length})`, icon: 'group', onclick: () => addToGroup(rows) },
    { label: `Quitar de un grupo… (${rows.length})`, icon: 'x', onclick: async () => {
      const g = await pickObject(`Quitar ${rows.length} objetos de un grupo: escribe parte del nombre del grupo`, ['group']);
      if (g) groupMembers(rows, { dn: g.dn, name: g.name }, false);
    } });
  if (rows.length === 2 && kind && kind !== 'ou') list.push({ label: 'Comparar los dos', icon: 'compare', onclick: () => import('./compare.js').then(m => m.openCompare(rows[0].dn, rows[1].dn)) });
  list.push('sep', { label: 'Copiar nombres', icon: 'copy', onclick: () => copyText(rows.map(r => r.name).join('\n'), `${rows.length} nombres copiados`) },
    { label: 'Copiar DN', icon: 'copy', onclick: () => copyText(rows.map(r => r.dn).join('\n'), `${rows.length} DN copiados`) }, ...extra);
  return list;
}
