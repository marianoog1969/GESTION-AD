// Vista dividida: dos listas lado a lado (una OU o los miembros de un grupo en cada lado).
// Arrastrar filas de un lado al otro mueve a esa OU o añade al grupo.
import { call } from './api.js';
import { h, icon, errText, spinner } from './dom.js';
import { S, KINDS, changed } from './state.js';
import { dataTable, tableState } from './table.js';
import { dropTarget } from './dnd.js';
import { pickOu } from './oupicker.js';
import { moveObjects, groupMembers } from './admin.js';
import { openDetail } from './detail.js';

const parentOf = dn => dn.split(/(?<!\\),/).slice(1).join(',').toLowerCase();

function pane(side) {
  S.split ||= {};
  return S.split[side] ||= { source: null, kind: 'user', st: tableState(), rows: null, columns: null, loading: false, error: null };
}

/** Pone por defecto: tu OU de usuarios a la izquierda y la de equipos a la derecha. */
function defaults() {
  const base = S.cfg?.managedOu || '';
  const l = pane('left'), r = pane('right');
  if (!l.source) { l.source = { type: 'ou', dn: base, name: S.cfg?.managedOuLabel || 'Mi OU' }; l.kind = 'user'; load('left'); }
  if (!r.source) { r.source = null; r.kind = 'user'; }
}

async function load(side) {
  const p = pane(side);
  if (!p.source) return;
  const tok = p.tok = (p.tok || 0) + 1;
  p.loading = true; p.error = null; changed();
  try {
    if (p.source.type === 'group') {
      const g = await call('get_object', { dn: p.source.dn });
      p.columns = [{ id: 'nombre', label: 'Miembro' }, { id: 'ou', label: 'Ubicación' }];
      if (tok !== p.tok) return;
      p.rows = g.members.map(m => ({ dn: m.dn, name: m.name, inManaged: true, kind: 'user', cells: [{ t: m.name }, { t: m.detail || '' }] }));
    } else {
      const r = await call('run_query', { spec: { kind: p.kind, scope: { type: 'custom', dn: p.source.dn, subtree: false }, matchAll: true, conditions: [], rawFilter: '', columns: [], post: null } });
      if (tok !== p.tok) return;
      p.columns = r.columns; p.rows = r.rows;
    }
  } catch (e) { if (tok !== p.tok) return; p.error = errText(e); p.rows = null; }
  p.loading = false; changed();
}

async function chooseOu(side) {
  const o = await pickOu('Elige la OU de este lado');
  if (!o) return;
  const p = pane(side);
  p.source = { type: 'ou', dn: o.dn, name: o.name }; p.st = tableState();
  load(side);
}

async function chooseGroup(side) {
  const { pickObject } = await import('./ctxmenu.js');
  const g = await pickObject('Elige el grupo de este lado: escribe parte del nombre', ['group']);
  if (!g) return;
  const p = pane(side);
  p.source = { type: 'group', dn: g.dn, name: g.name }; p.st = tableState();
  load(side);
}

function paneCard(side) {
  const p = pane(side);
  const kindSel = h('select', { class: 'select', 'aria-label': 'Qué mostrar', disabled: p.source?.type === 'group', onchange: e => { p.kind = e.target.value; p.st = tableState(); load(side); } },
    ['user', 'computer', 'group'].map(k => h('option', { value: k }, KINDS[k].label)));
  kindSel.value = p.kind;
  const head = h('div', { class: 'sphead' },
    h('div', { class: 'grow' },
      h('div', { class: 'small muted' }, side === 'left' ? 'IZQUIERDA' : 'DERECHA'),
      h('b', null, p.source ? [icon(p.source.type === 'group' ? 'group' : 'ou', 15, 1.8), ' ', p.source.name] : 'Elige qué ver aquí')),
    kindSel,
    h('button', { class: 'btn sm', onclick: () => chooseOu(side) }, icon('ou', 14), 'OU…'),
    h('button', { class: 'btn sm', onclick: () => chooseGroup(side) }, icon('group', 14), 'Grupo…'));
  let body;
  if (!p.source) body = h('div', { class: 'empty spempty' }, icon('columns', 28, 1.4), h('div', null, h('b', null, 'Este lado está vacío')),
    h('div', { class: 'small muted' }, 'Elige una OU o un grupo. Luego arrastra filas desde el otro lado para moverlas aquí o añadirlas al grupo.'));
  else if (!p.rows && !p.error) body = h('div', { class: 'empty' }, spinner(), ' Leyendo…');
  else if (p.error) body = h('div', { class: 'err' }, p.error);
  else {
    const cols = p.columns.map((c, i) => ({ id: c.id, label: c.label, mono: c.mono, get: r => r.cells[i] }));
    body = dataTable(p.st, cols, p.rows, {
      exportable: false, objects: { kind: r => r.kind, name: r => r.cells[0].t },
      onOpen: r => openDetail(r.dn),
      emptyText: p.source.type === 'group' ? 'El grupo no tiene miembros.' : 'No hay objetos de este tipo directamente en esta OU.',
    });
  }
  const card = h('section', { class: 'card sppane', 'aria-label': `Lado ${side === 'left' ? 'izquierdo' : 'derecho'}` }, head, h('div', { class: 'spbody' }, body),
    h('div', { class: 'sphint small muted' }, p.source?.type === 'group' ? 'Suelta aquí usuarios o equipos para añadirlos al grupo.' : p.source ? 'Suelta aquí filas del otro lado para moverlas a esta OU.' : ''));
  if (p.source) dropTarget(card, {
    title: p.source.type === 'group' ? `Añadir a ${p.source.name}` : `Mover a ${p.source.name}`,
    accept: items => {
      if (p.source.type === 'group') return items.every(i => i.dn.toLowerCase() !== p.source.dn.toLowerCase()) || 'Un grupo no puede ser miembro de sí mismo';
      if (!items.every(i => i.inManaged)) return 'Solo puedes mover objetos de tu ámbito';
      if (items.every(i => parentOf(i.dn) === p.source.dn.toLowerCase())) return 'Ya están en esta OU';
      return true;
    },
    onDrop: async items => {
      if (p.source.type === 'group') await groupMembers(items, { dn: p.source.dn, name: p.source.name }, true);
      else await moveObjects(items, { dn: p.source.dn, name: p.source.name });
      load('left'); load('right');
    },
  });
  return card;
}

export function renderSplit() {
  defaults();
  return h('div', { class: 'split' }, paneCard('left'),
    h('div', { class: 'spmid', 'aria-hidden': 'true' }, icon('move', 18, 1.6)),
    paneCard('right'));
}

/** Prepara una demostración: tu OU a la izquierda y la OU indicada a la derecha. */
export function presetSplit(left, right) {
  const l = pane('left'), r = pane('right');
  Object.assign(l, { source: left.source, kind: left.kind || 'user', st: tableState(), rows: null });
  Object.assign(r, { source: right.source, kind: right.kind || 'user', st: tableState(), rows: null });
  load('left'); load('right');
}
