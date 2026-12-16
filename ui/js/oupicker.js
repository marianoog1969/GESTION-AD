// Selector de OU en ventana modal (para añadir OUs al ámbito).
import { call } from './api.js';
import { h, icon, chip, errText, spinner } from './dom.js';

/** Abre el selector. Devuelve { dn, name } o null. `exclude`: DNs que no se ofrecen. */
export function pickOu(title, exclude = []) {
  const skip = new Set(exclude.map(d => d.toLowerCase()));
  return new Promise(resolve => {
    let ous = null, q = '';
    const done = v => { ov.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
    const input = h('input', { class: 'input', placeholder: 'Filtrar OUs…', 'aria-label': 'Filtrar OUs', style: { width: '100%' } });
    const tree = h('div', { class: 'tree', style: { maxHeight: '50vh' } }, h('div', { class: 'empty' }, spinner(), ' Leyendo las OUs…'));
    const manual = h('input', { class: 'input grow mono', placeholder: 'OU=Equipos,DC=corp,DC=local', 'aria-label': 'DN de la OU' });
    const draw = () => {
      const s = q.toLowerCase();
      const list = ous.filter(o => !skip.has(o.dn.toLowerCase()) && (!s || o.path.toLowerCase().includes(s)));
      tree.replaceChildren(...(list.length ? list.slice(0, 600).map(o => h('button', { title: o.dn, onclick: () => done({ dn: o.dn, name: o.name }) },
        icon('ou', 15, 1.8), h('span', { class: 'grow' }, o.path),
        chip(o.writable ? 'Escritura' : 'Lectura', o.writable ? 'ok' : 'neu'))) : [h('div', { class: 'empty small' }, 'Ninguna OU coincide.')]));
    };
    input.addEventListener('input', () => { q = input.value; if (ous) draw(); });
    call('list_ous').then(r => { ous = r; draw(); }).catch(e => tree.replaceChildren(h('div', { class: 'err' }, errText(e))));
    const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) done(null); } },
      h('div', { class: 'card modal', role: 'dialog', 'aria-label': title, style: { width: '640px', maxWidth: '92vw' } },
        h('h2', { style: { fontSize: '17px' } }, title),
        input, tree,
        h('details', null, h('summary', { class: 'small muted', style: { cursor: 'pointer' } }, 'O escribe el DN'),
          h('div', { class: 'row', style: { marginTop: '8px' } }, manual, h('button', { class: 'btn sm', onclick: () => {
            const dn = manual.value.trim();
            if (dn) done({ dn, name: dn.split(',')[0].split('=')[1] || dn });
          } }, 'Usar'))),
        h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'Cancelar'))));
    document.addEventListener('keydown', onKey, true);
    document.getElementById('app').append(ov);
    input.focus();
  });
}
