// Comparar dos objetos lado a lado: datos de la ficha y grupos (solo en uno, en ambos).
import { call } from './api.js';
import { h, icon, chip, errText, spinner, toast } from './dom.js';
import { S, changed } from './state.js';
import { openDetail } from './detail.js';

export async function openCompare(a, b) {
  const from = S.view === 'compare' ? S.compare?.from : S.view;
  S.compare = { a: { dn: a }, b: { dn: b }, from, error: null };
  if (S.detail?.panel) S.detail = null;
  S.view = 'compare';
  changed();
  const mine = S.compare;
  try {
    const [x, y] = await Promise.all([call('get_object', { dn: a }), call('get_object', { dn: b })]);
    mine.a = x; mine.b = y;
  } catch (e) { mine.error = errText(e); }
  changed();
}

const low = s => (s || '').toLowerCase();

export function renderCompare() {
  const c = S.compare;
  const back = h('div', { class: 'row' },
    h('button', { class: 'btn sm', onclick: () => { S.view = c?.from && c.from !== 'compare' ? c.from : 'list'; changed(); } }, icon('back', 14), 'Volver'),
    c?.a?.name ? h('button', { class: 'btn sm', onclick: () => openCompare(c.b.dn, c.a.dn), title: 'Intercambiar columnas' }, '⇄ Intercambiar') : null);
  if (!c) return back;
  if (c.error) return h('div', null, back, h('div', { class: 'err', style: { marginTop: '12px' } }, c.error));
  if (!c.a.name || !c.b.name) return h('div', null, back, h('div', { class: 'card empty', style: { marginTop: '12px' } }, spinner(), ' Leyendo los dos objetos…'));
  const { a, b } = c;
  const name = (o) => h('a', { style: { cursor: 'pointer', fontWeight: 600 }, onclick: () => openDetail(o.dn) }, o.name);

  // Campos de la ficha (secciones), unidos por etiqueta.
  const fields = new Map();
  const put = (o, side) => { for (const s of o.sections) for (const it of s.items) { if (!fields.has(it.label)) fields.set(it.label, { a: '', b: '' }); fields.get(it.label)[side] = it.value; } };
  put(a, 'a'); put(b, 'b');
  fields.set('Estado', { a: a.status?.t || '', b: b.status?.t || '' });
  fields.set('OU', { a: a.ouPath || '', b: b.ouPath || '' });
  const skip = new Set(['DN', 'Nombre', 'Nombre para mostrar', 'Cuenta', 'UPN', 'Correo', 'Nombre DNS', 'SID', 'GUID']);
  const diffOnly = !!c.diffOnly;
  const rows = [...fields.entries()].filter(([k, v]) => !(diffOnly && v.a === v.b));
  const table = h('table', { class: 'cmp' },
    h('thead', null, h('tr', null, h('th', null, 'Campo'), h('th', null, name(a)), h('th', null, name(b)))),
    h('tbody', null, rows.map(([k, v]) => h('tr', { class: v.a !== v.b && !skip.has(k) ? 'diff' : null }, h('td', null, k), h('td', null, v.a || '—'), h('td', null, v.b || '—')))));

  // Grupos.
  const ga = new Map(a.memberOf.map(g => [low(g.dn), g])), gb = new Map(b.memberOf.map(g => [low(g.dn), g]));
  const onlyA = [...ga.values()].filter(g => !gb.has(low(g.dn)));
  const onlyB = [...gb.values()].filter(g => !ga.has(low(g.dn)));
  const both = [...ga.values()].filter(g => gb.has(low(g.dn)));
  const gchip = (g, tone) => h('span', { class: `chip ${tone}`, style: { cursor: 'pointer' }, title: g.detail || g.dn, onclick: () => openDetail(g.dn) }, g.name);
  const copyBtn = (to, list) => list.length && to.inManaged !== false
    ? h('button', { class: 'btn sm', title: `Añade a ${to.name} a los grupos que le faltan (tienes que poder modificar cada grupo)`, onclick: async () => {
      const ok = [], errs = [];
      for (const g of list) {
        try { if (await call('admin_group_member', { group: g.dn, member: to.dn, add: true })) ok.push(g); }
        catch (e) { errs.push(`${g.name}: ${errText(e)}`); }
      }
      toast(`${to.name} añadido a ${ok.length} de ${list.length} grupos${errs.length ? ` · ${errs.length} con error (${errs.slice(0, 2).join(' · ')})` : ''}`, {
        bad: !ok.length && errs.length > 0,
        undo: ok.length ? async () => { for (const g of ok) await call('admin_group_member', { group: g.dn, member: to.dn, add: false }); openCompare(a.dn, b.dn); } : null,
      });
      openCompare(a.dn, b.dn);
    } }, icon('plus', 13), `Añadir a ${to.name} a estos ${list.length}`) : null;
  const groups = h('div', { class: 'card' }, h('h3', null, `Grupos (${a.memberOf.length} y ${b.memberOf.length})`),
    h('table', { class: 'cmp' },
      h('thead', null, h('tr', null, h('th', null, ''), h('th', null, `Solo ${a.name}`), h('th', null, `Solo ${b.name}`))),
      h('tbody', null,
        h('tr', null, h('td', null, `Distintos (${onlyA.length} / ${onlyB.length})`),
          h('td', null, h('div', { class: 'only' }, onlyA.length ? onlyA.map(g => gchip(g, 'warn')) : '—'), h('div', { style: { marginTop: '8px' } }, copyBtn(b, onlyA))),
          h('td', null, h('div', { class: 'only' }, onlyB.length ? onlyB.map(g => gchip(g, 'warn')) : '—'), h('div', { style: { marginTop: '8px' } }, copyBtn(a, onlyB)))),
        h('tr', null, h('td', null, `En los dos (${both.length})`), h('td', { colspan: 2 }, h('div', { class: 'only' }, both.length ? both.map(g => gchip(g, 'neu')) : '—'))))));

  const diffs = rows.filter(([k, v]) => v.a !== v.b && !skip.has(k)).length;
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } }, back,
    h('div', { class: 'card', style: { padding: '14px 16px' } },
      h('div', { class: 'row' }, h('b', { class: 'grow' }, `${a.kindLabel}: ${a.name} ↔ ${b.name}`),
        chip(`${diffs} campo${diffs === 1 ? '' : 's'} distinto${diffs === 1 ? '' : 's'}`, diffs ? 'warn' : 'ok'),
        chip(`${onlyA.length + onlyB.length} grupo${onlyA.length + onlyB.length === 1 ? '' : 's'} distinto${onlyA.length + onlyB.length === 1 ? '' : 's'}`, onlyA.length + onlyB.length ? 'warn' : 'ok'),
        h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: diffOnly, onchange: e => { c.diffOnly = e.target.checked; changed(); } }), 'Solo diferencias'))),
    groups,
    h('div', { class: 'card' }, h('h3', null, 'Datos de la ficha'), table));
}
