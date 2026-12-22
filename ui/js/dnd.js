// Arrastrar y soltar objetos (filas) sobre OUs del árbol o sobre un grupo abierto en el panel.
import { h } from './dom.js';

let payload = null;

/** Objetos que se están arrastrando ahora ([{ dn, name, kind, inManaged }]) o null. */
export const dragging = () => payload;

/** Empieza a arrastrar `items` (desde un manejador dragstart). */
export function startDrag(e, items) {
  if (e.target.closest?.('input,button,a') && e.target !== e.currentTarget) { e.preventDefault(); return; }
  payload = items;
  if (!payload?.length) { e.preventDefault(); return; }
  e.dataTransfer.effectAllowed = 'copyMove';
  e.dataTransfer.setData('text/plain', payload.map(x => x.name).join('\n'));
  const ghost = h('div', { class: 'dragghost' }, payload.length === 1 ? payload[0].name : `${payload.length} objetos`);
  (document.getElementById('app') || document.body).append(ghost);
  e.dataTransfer.setDragImage(ghost, 12, 16);
  setTimeout(() => ghost.remove());
}

export function endDrag() {
  payload = null;
  document.querySelectorAll('.drop,.nodrop').forEach(x => x.classList.remove('drop', 'nodrop'));
}

/**
 * Convierte un elemento en destino. `accept(items)` devuelve true, o un texto con el motivo si no se admite.
 * `onDrop(items)` se llama al soltar.
 */
export function dropTarget(el, { accept, onDrop, title }) {
  let depth = 0;
  const ok = () => payload && accept(payload) === true;
  el.addEventListener('dragenter', e => {
    if (!payload) return;
    depth++;
    const a = accept(payload);
    el.classList.toggle('drop', a === true);
    el.classList.toggle('nodrop', a !== true);
    el.title = a === true ? (title || '') : a;
    if (a === true) e.preventDefault();
  });
  el.addEventListener('dragover', e => { if (ok()) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } });
  el.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; el.classList.remove('drop', 'nodrop'); } });
  el.addEventListener('drop', e => {
    depth = 0;
    el.classList.remove('drop', 'nodrop');
    if (!ok()) return;
    e.preventDefault();
    const items = payload;
    payload = null;
    onDrop(items);
  });
}
