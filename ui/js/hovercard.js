// Tarjeta al pasar el ratón por una fila: resumen del objeto sin abrir la ficha.
import { call } from './api.js';
import { h, icon, chip, initials } from './dom.js';
import { dragging } from './dnd.js';

const cache = new Map();
let timer = null, card = null, curDn = null;

const hue = s => [...(s || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0) % 360;
const item = (o, label) => o.sections?.flatMap(s => s.items).find(i => i.label === label)?.value;

function hide() {
  clearTimeout(timer); timer = null; curDn = null;
  card?.remove(); card = null;
}

function build(o) {
  const groups = (o.memberOf || []).map(g => g.name);
  const facts = o.kind === 'user'
    ? [['Cuenta', item(o, 'Cuenta')], ['Último inicio', item(o, 'Último inicio (replicado)')], ['Contraseña cambiada', item(o, 'Contraseña cambiada')]]
    : o.kind === 'computer'
      ? [['Sistema', item(o, 'Sistema operativo')], ['Último inicio', item(o, 'Último inicio (replicado)')], ['DNS', item(o, 'Nombre DNS')]]
      : [['Tipo', item(o, 'Tipo')]];
  return h('div', { class: 'hcard', role: 'tooltip' },
    h('div', { class: 'hc-top' },
      h('span', { class: 'hc-av' + (o.kind === 'user' ? ' person' : ''), style: { '--hue': String(hue(o.name)) } },
        o.kind === 'user' ? initials(o.name) : icon({ computer: 'computer', group: 'group' }[o.kind] || 'cube', 20)),
      h('div', { class: 'grow', style: { minWidth: 0 } },
        h('b', { class: 'hc-name' }, o.name),
        h('div', { class: 'small muted hc-sub' }, o.subtitle || o.kindLabel)),
      o.status ? chip(o.status.t, o.status.tone) : null),
    h('div', { class: 'hc-facts' }, facts.filter(f => f[1]).map(([k, v]) => h('div', null, h('span', null, k), h('span', null, v)))),
    groups.length ? h('div', { class: 'hc-groups' }, icon('group', 13), groups.slice(0, 3).map(g => h('span', { class: 'hc-g' }, g)),
      groups.length > 3 ? h('span', { class: 'small muted' }, `+${groups.length - 3}`) : null) : null,
    h('div', { class: 'hc-foot small muted' }, o.inManaged ? null : h('span', null, icon('lock', 12), ' Solo lectura · '), o.ouPath || ''));
}

function place(el, tr, x) {
  const r = tr.getBoundingClientRect();
  const w = 340;
  const left = Math.min(Math.max(12, x - 40), innerWidth - w - 12);
  el.style.left = `${left}px`;
  el.style.width = `${w}px`;
  document.getElementById('app').append(el);
  const hgt = el.offsetHeight;
  el.style.top = `${r.bottom + 6 + hgt > innerHeight - 8 ? r.top - hgt - 6 : r.bottom + 6}px`;
}

/** Activa las tarjetas en las tablas de listados (filas con data-dn). Llamar una vez. */
export function initHoverCards() {
  document.addEventListener('mouseover', e => {
    const tr = e.target.closest?.('main table.t tbody tr[data-dn]');
    if (!tr || e.target.closest('.ck,.ra,input,button')) { if (!e.target.closest?.('.hcard')) hide(); return; }
    const dn = tr.dataset.dn;
    if (dn === curDn) return;
    hide();
    curDn = dn;
    const x = e.clientX;
    timer = setTimeout(async () => {
      if (dragging() || document.querySelector('.overlay,.ctx')) return;
      try {
        let o = cache.get(dn);
        if (!o) { o = await call('get_object', { dn }); cache.set(dn, o); setTimeout(() => cache.delete(dn), 60000); }
        if (curDn !== dn || !tr.isConnected) return;
        card = build(o);
        place(card, tr, x);
      } catch { /* sin tarjeta */ }
    }, 700);
  });
  for (const ev of ['mousedown', 'keydown', 'dragstart', 'wheel']) document.addEventListener(ev, hide, true);
  document.addEventListener('mouseleave', hide);
}
