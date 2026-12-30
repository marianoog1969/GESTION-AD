// Tour guiado: seis pasos que señalan las partes clave. Sale solo la primera vez; se repite desde el
// Manual o desde la lista de atajos.
import { h, icon } from './dom.js';
import { prefs, setPref } from './prefs.js';

const STEPS = [
  { sel: '.scope', title: 'Tu ámbito', text: 'Aquí ves la OU que administras. Lo que está dentro lo puedes cambiar; el resto del dominio se puede consultar pero es de solo lectura. Pulsa «Cambiar» para administrar otra OU o añadir más a tu ámbito.' },
  { sel: '.nav', title: 'Secciones', text: 'Usuarios, equipos y grupos, y debajo lo que conviene vigilar: salud del ámbito, bloqueos, LAPS y BitLocker, sesiones y tareas. Los números son lo que hay pendiente. Los filtros que fijes también aparecen aquí.' },
  { sel: '.searchbtn', title: 'Buscar en todo el dominio', text: 'Pulsa aquí o Ctrl+K y escribe parte de un nombre, cuenta, correo o equipo. Sin escribir nada te enseña tus favoritos y lo último que has abierto.' },
  { sel: 'main .cmdbar', go: 'user', title: 'Consultas y vista', text: '«Consultas» reúne las preparadas, por temas y con buscador, y desde ahí añades tus condiciones. «Guardados» tiene tus filtros. «Vista» cambia las columnas y agrupa. Dónde se busca se elige arriba, junto al título.' },
  { sel: 'main .tbl-wrap', go: 'user', title: 'La lista', text: 'Un clic abre la ficha en el panel de la derecha. Clic derecho: acciones (desbloquear, mover, añadir a un grupo…). Ctrl+clic o Mayús+clic para elegir varias filas. Doble clic en una celda para editarla.' },
  { sel: '[data-nav="manual"]', title: 'Ayuda', text: 'El manual completo está aquí o con F1, con buscador. Desde el manual puedes repetir este tour cuando quieras.' },
];

let cur = null;

/** ¿Toca enseñarlo (primera vez)? */
export const tourPending = () => !prefs().tourDone;

/** Abre el tour. `go(section)` cambia de vista para los pasos que lo necesitan. */
export function startTour({ go } = {}) {
  if (cur) return;
  let i = 0;
  const hole = h('div', { class: 'tour-hole' });
  const title = h('h3', null);
  const text = h('div', { class: 'small' });
  const count = h('span', { class: 'small muted grow' });
  const prev = h('button', { class: 'btn sm ghost' }, 'Atrás');
  const next = h('button', { class: 'btn sm pri' }, 'Siguiente');
  const card = h('div', { class: 'card tour-card', role: 'dialog', 'aria-live': 'polite' },
    h('div', { class: 'row' }, title, h('span', { class: 'grow' }), h('button', { class: 'iconbtn', 'aria-label': 'Cerrar el tour', title: 'Cerrar (Esc)', onclick: () => end() }, icon('x', 15))),
    text, h('div', { class: 'row' }, count, prev, next));
  const el = h('div', { class: 'tourlay' }, hole, card);
  const target = () => document.querySelector(STEPS[i].sel);
  const place = () => {
    const t = target();
    const r = t ? t.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
    const pad = 6;
    const top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
    const width = Math.min(r.width + pad * 2, innerWidth - left - 4), height = Math.min(r.height + pad * 2, innerHeight - top - 4);
    Object.assign(hole.style, { top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px` });
    // La tarjeta va a la derecha del hueco si cabe; si no, debajo o encima.
    const cw = card.offsetWidth || 360, ch = card.offsetHeight || 180;
    let x, y;
    if (left + width + 16 + cw < innerWidth) { x = left + width + 16; y = Math.min(Math.max(8, top), innerHeight - ch - 8); }
    else if (top + height + 16 + ch < innerHeight) { x = Math.min(Math.max(8, left), innerWidth - cw - 8); y = top + height + 16; }
    else { x = Math.min(Math.max(8, left), innerWidth - cw - 8); y = Math.max(8, top - ch - 16); }
    Object.assign(card.style, { left: `${x}px`, top: `${y}px` });
  };
  const show = async () => {
    const s = STEPS[i];
    if (s.go) go?.(s.go);
    title.textContent = s.title; text.textContent = s.text;
    count.textContent = `${i + 1} de ${STEPS.length}`;
    prev.disabled = i === 0;
    next.textContent = i === STEPS.length - 1 ? 'Terminar' : 'Siguiente';
    // La vista puede tardar en pintarse: se espera a que exista el elemento.
    for (let k = 0; k < 20 && !target(); k++) await new Promise(r => setTimeout(r, 100));
    target()?.scrollIntoView({ block: 'nearest' });
    place();
    next.focus();
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); }
    else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); next.click(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); prev.click(); }
    else { e.stopPropagation(); }
  };
  const timer = setInterval(place, 300);
  const end = () => {
    clearInterval(timer);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', place);
    el.remove(); cur = null;
    setPref('tourDone', true);
  };
  prev.addEventListener('click', () => { if (i > 0) { i--; show(); } });
  next.addEventListener('click', () => { if (i < STEPS.length - 1) { i++; show(); } else end(); });
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', place);
  (document.getElementById('app') || document.body).append(el);
  cur = el;
  show();
}
