// Filtros guardados: menú y botones de cada lista, ventana para guardar y página para administrarlos.
import { call } from './api.js';
import { h, icon, toast, askText, chip } from './dom.js';
import { S, KINDS, changed, listState } from './state.js';
import { views, saveView, deleteView, patchView, prefs, setPref } from './prefs.js';
import { condText, openView, runPreset, presetLabel, POST_LABELS, currentColumns, closeView } from './list.js';
import { showMenu } from './ctxmenu.js';

const clone = x => JSON.parse(JSON.stringify(x));
const live = colf => Object.fromEntries(Object.entries(colf || {}).filter(([, v]) => (v || '').trim()));
const low = s => (s || '').trim().toLowerCase();

/** Lo que hay ahora en la lista, en la forma en que se guarda. */
function capture(kind) {
  const ls = listState(kind);
  const sort = ls.sort && ls.result?.columns[ls.sort.i] ? { col: ls.result.columns[ls.sort.i].id, dir: ls.sort.dir } : null;
  return { kind, spec: clone(ls.spec), presetId: ls.presetId || null, columns: [...currentColumns(kind)], sort, colf: live(ls.colf), quick: (ls.quick || '').trim() };
}

/** Forma comparable: el orden de las claves y las columnas de la consulta no cuentan. */
function sign(v) {
  const s = v.spec;
  return JSON.stringify([s.scope?.type, s.scope?.dn || '', s.scope?.subtree !== false, s.matchAll !== false, (s.conditions || []).map(c => [c.field, c.op, c.value]),
    s.rawFilter || '', s.post || '', v.presetId || '', v.columns || [], v.sort ? [v.sort.col, v.sort.dir] : null, Object.entries(live(v.colf)).sort(), (v.quick || '').trim()]);
}

/** ¿Ha cambiado la lista desde que se abrió el filtro? */
export function isDirty(kind) {
  const ls = listState(kind);
  const v = ls.view;
  if (!v || !ls.result || ls.loading) return false;
  const now = capture(kind);
  // Un filtro antiguo puede no llevar columnas: se compara con las que se ven.
  return sign(now) !== sign({ ...v, columns: v.columns?.length ? v.columns : now.columns });
}

const scopeText = s => s?.type === 'domain' ? 'Todo el dominio' : s?.type === 'custom' ? (s.dn || '').split(/(?<!\\),/)[0].replace(/^\w+=/, '') + (s.subtree === false ? ' (sin subOU)' : '') : 'Mi ámbito';

/** El filtro explicado con etiquetas: consulta, condiciones, filtros de la tabla y ámbito. */
export function filterChips(v) {
  const out = [];
  const tag = (...kids) => out.push(h('span', { class: 'cond ro' }, ...kids));
  const preset = S.predefined.find(p => p.id === v.presetId);
  const cols = S.catalogs[v.kind]?.columns || [];
  if (preset && !preset.id.endsWith('_todos')) tag(h('b', null, presetLabel(preset)));
  else {
    if (v.spec.post) tag(h('b', null, POST_LABELS[v.spec.post] || v.spec.post));
    (v.spec.conditions || []).forEach((c, i) => {
      if (i) out.push(h('span', { class: 'small muted' }, v.spec.matchAll === false ? 'o' : 'y'));
      tag(condText(v.kind, c));
    });
    if (v.spec.rawFilter) tag('LDAP ', h('b', { class: 'mono' }, v.spec.rawFilter));
  }
  for (const [id, t] of Object.entries(live(v.colf))) tag(`${cols.find(c => c.id === id)?.label || id}: `, h('b', null, t.replace(/^=/, '')));
  if (v.quick?.trim()) tag('Texto: ', h('b', null, v.quick.trim()));
  if (!out.length) tag(h('b', null, `Todos: ${KINDS[v.kind]?.label.toLowerCase()}`));
  return out;
}

/** Ventana «Guardar filtro»: nombre, qué se guarda y si va a la barra lateral. */
function saveDialog(kind, { title = 'Guardar filtro', name = '', pinned = true } = {}) {
  return new Promise(resolve => {
    const v = capture(kind);
    const input = h('input', { class: 'input', value: name, placeholder: 'Bajas pendientes', 'aria-label': 'Nombre del filtro', style: { width: '100%' } });
    const pin = h('input', { type: 'checkbox', checked: pinned });
    const warn = h('div', { class: 'small', style: { color: 'var(--warn)', minHeight: '18px' } });
    const okBtn = h('button', { class: 'btn pri', onclick: () => ok() }, 'Guardar');
    const clash = () => views().find(x => x.kind === kind && low(x.name) === low(input.value));
    const sync = () => { const c = clash(); warn.textContent = c ? `Ya tienes un filtro «${c.name}»: se sustituirá.` : ''; okBtn.textContent = c ? 'Sustituir' : 'Guardar'; okBtn.disabled = !input.value.trim(); };
    const done = r => { ov.remove(); resolve(r); };
    const ok = () => { if (input.value.trim()) done({ ...v, id: clash()?.id, name: input.value.trim(), pinned: pin.checked }); };
    input.addEventListener('input', sync);
    const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) done(null); }, onkeydown: e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } if (e.key === 'Enter' && e.target === input) ok(); } },
      h('div', { class: 'card modal', role: 'dialog', 'aria-label': title },
        h('h2', { style: { fontSize: '17px' } }, title),
        h('label', { class: 'small muted' }, 'Nombre'), input, warn,
        h('div', { class: 'small muted' }, 'Se guarda esto:'),
        h('div', { class: 'fchips' }, filterChips(v)),
        h('div', { class: 'small muted' }, `${KINDS[kind].label} de ${scopeText(v.spec.scope).toLowerCase()} · ${v.columns.length} columnas${v.sort ? ' y su orden' : ''}`),
        h('label', { class: 'check' }, pin, 'Fijar en la barra lateral'),
        h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn ghost', onclick: () => done(null) }, 'Cancelar'), okBtn)));
    document.getElementById('app').append(ov);
    sync(); input.focus(); input.select();
  });
}

export async function saveAs(kind) {
  const ls = listState(kind);
  const v = await saveDialog(kind, { name: ls.view ? `${ls.view.name} (2)` : '' });
  if (!v) return;
  ls.view = saveView(v); ls.viewCols = null;
  toast(`Filtro «${v.name}» guardado${v.pinned ? ' y fijado en la barra lateral' : ''}`);
  changed();
}

function saveChanges(kind) {
  const ls = listState(kind);
  const old = clone(ls.view);
  ls.view = saveView({ ...ls.view, ...capture(kind) }); ls.viewCols = null;
  toast(`Cambios guardados en «${old.name}»`, { undo: () => { const back = saveView(old); if (ls.view?.id === old.id) ls.view = back; changed(); } });
  changed();
}

function openMenu(kind, btn) {
  const ls = listState(kind);
  const mine = views().filter(v => v.kind === kind);
  const r = btn.getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, [
    { header: mine.length ? `Tus filtros de ${KINDS[kind].label.toLowerCase()}` : `Aún no tienes filtros de ${KINDS[kind].label.toLowerCase()}` },
    ...mine.map(v => ({ label: v.name, icon: ls.view?.id === v.id ? 'check' : v.pinned !== false ? 'star' : 'query', onclick: () => openView(v) })),
    'sep',
    { label: ls.view ? 'Guardar como filtro nuevo…' : 'Guardar lo que veo ahora…', icon: 'save', onclick: () => saveAs(kind) },
    ls.view ? { label: `Cerrar «${ls.view.name}»`, icon: 'x', onclick: () => { closeView(kind); runPreset(kind, S.predefined.find(p => p.id.endsWith('_todos') && p.kind === kind) || null); } } : null,
    { label: 'Administrar filtros…', icon: 'settings', onclick: () => { S.view = 'saved'; S.detail = null; changed(); } },
  ], btn);
}

/** Botones de la tarjeta de filtro. Se redibujan también al escribir en la tabla (ver refreshSaveBar). */
export function saveBar(kind) {
  const box = h('span', { class: 'row savebar', 'data-savebar': kind });
  fillSaveBar(box, kind);
  return box;
}
function fillSaveBar(box, kind) {
  const ls = listState(kind);
  const n = views().filter(v => v.kind === kind).length;
  const dirty = isDirty(kind);
  // «Guardar filtro» solo sale cuando hay algo que guardar; siempre está también en el menú.
  const ls0 = ls.spec, custom = ls0.conditions.length || ls0.post || ls0.rawFilter || ls.quick?.trim() || Object.keys(live(ls.colf)).length;
  box.replaceChildren(...[
    h('button', { class: 'btn sm' + (ls.view ? ' on' : ''), 'aria-haspopup': 'menu', title: 'Abrir, guardar o administrar tus filtros', onclick: e => openMenu(kind, e.currentTarget) },
      icon('star', 14), ls.view ? ls.view.name : `Guardados${n ? ` (${n})` : ''}`, icon('chevd', 13)),
    dirty ? chip('Modificado', 'warn') : null,
    dirty ? h('button', { class: 'btn sm pri', title: `Actualiza «${ls.view.name}» con lo que ves ahora`, onclick: () => saveChanges(kind) }, icon('save', 14), 'Guardar cambios') : null,
    dirty ? h('button', { class: 'btn sm ghost', title: `Volver a «${ls.view.name}» tal como estaba`, onclick: () => openView(ls.view) }, 'Descartar') : null,
    ls.view || !custom || !ls.result ? null : h('button', { class: 'btn sm ghost', title: 'Guarda la consulta, el ámbito, las columnas, el orden y los filtros de la tabla', onclick: () => saveAs(kind) }, icon('save', 14), 'Guardar filtro'),
  ].filter(Boolean));
}
export function refreshSaveBar(kind) {
  for (const b of document.querySelectorAll(`[data-savebar="${kind}"]`)) fillSaveBar(b, kind);
}

// ---------------------------------------------------------------- página
const F = () => (S.filters ||= { text: '', kind: '' });

async function rename(v) {
  const name = await askText('Cambiar el nombre', 'Nombre del filtro', v.name);
  if (!name || name === v.name) return;
  if (views().some(x => x.id !== v.id && x.kind === v.kind && low(x.name) === low(name))) { toast(`Ya tienes un filtro «${name}»`, true); return; }
  patchView(v.id, { name }); changed();
}
function duplicate(v) {
  let name = `${v.name} (copia)`;
  for (let i = 2; views().some(x => x.kind === v.kind && low(x.name) === low(name)); i++) name = `${v.name} (copia ${i})`;
  saveView({ ...clone(v), id: null, name, pinned: false, usedAt: null });
  toast(`Creado «${name}»`); changed();
}
function remove(v) {
  const sch = (prefs().schedules || []).filter(s => s.source?.type === 'view' && s.source.id === v.id);
  const old = deleteView(v.id);
  for (const ls of Object.values(S.lists)) if (ls.view?.id === v.id) ls.view = null;
  changed();
  toast(`Filtro «${v.name}» borrado${sch.length ? `. Lo usaba el informe programado «${sch[0].name}», que dejará de funcionar` : ''}`, { undo: () => { saveView(old); changed(); } });
}
export function togglePin(v) { patchView(v.id, { pinned: v.pinned === false }); changed(); }

function card(v) {
  const pinned = v.pinned !== false;
  const more = e => {
    const r = e.currentTarget.getBoundingClientRect();
    showMenu(r.right - 210, r.bottom + 4, [
      { label: 'Cambiar el nombre…', icon: 'edit', onclick: () => rename(v) },
      { label: 'Duplicar', icon: 'copy', onclick: () => duplicate(v) },
      { label: pinned ? 'Quitar de la barra lateral' : 'Fijar en la barra lateral', icon: 'star', onclick: () => togglePin(v) },
      'sep', { label: 'Borrar', icon: 'trash', danger: true, onclick: () => remove(v) }], e.currentTarget);
  };
  return h('article', { class: 'card fcard' },
    h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
      h('span', { class: 'chg-ic' }, icon(KINDS[v.kind]?.icon || 'query', 15)),
      h('button', { class: 'fname grow', title: 'Abrir', onclick: () => openView(v) }, v.name),
      h('button', { class: 'iconbtn sm pinb' + (pinned ? ' on' : ''), 'aria-pressed': String(pinned), title: pinned ? 'Fijado en la barra lateral: pulsa para quitarlo' : 'Fijar en la barra lateral', 'aria-label': `Fijar ${v.name} en la barra lateral`, onclick: () => togglePin(v) }, icon('star', 16)),
      h('button', { class: 'iconbtn sm', title: 'Más acciones', 'aria-label': `Más acciones de ${v.name}`, onclick: more }, h('span', { style: { fontSize: '18px', lineHeight: '1' } }, '⋯'))),
    h('div', { class: 'fchips' }, filterChips(v)),
    h('div', { class: 'row ffoot' }, h('span', { class: 'small muted grow' }, `${KINDS[v.kind]?.label} · ${scopeText(v.spec.scope)}${v.columns?.length ? ` · ${v.columns.length} columnas` : ''}`),
      h('button', { class: 'btn sm pri', onclick: () => openView(v) }, icon('play', 13), 'Abrir')));
}

export function renderFilters() {
  const f = F();
  const all = views();
  const grid = h('div', { class: 'fgrid' });
  const draw = () => {
    const words = low(f.text).split(/\s+/).filter(Boolean);
    const list = views().filter(v => !f.kind || v.kind === f.kind)
      .map(v => ({ v, el: card(v) }))
      .filter(({ el }) => { const t = el.textContent.toLowerCase(); return words.every(w => t.includes(w)); })
      .sort((a, b) => (b.v.usedAt || 0) - (a.v.usedAt || 0) || a.v.name.localeCompare(b.v.name, 'es'));
    grid.replaceChildren(...(list.length ? list.map(x => x.el) : [h('div', { class: 'card empty', style: { gridColumn: '1/-1' } }, 'Ningún filtro coincide con la búsqueda.')]));
  };
  if (!all.length) {
    return h('div', { class: 'card empty emptyx' }, h('b', null, 'Aún no has guardado ningún filtro'),
      h('div', { class: 'small' }, 'Abre una lista, deja a la vista lo que te interesa y pulsa «Guardar filtro». Se guardan la consulta, el ámbito, las columnas y el orden.'),
      h('div', { class: 'row', style: { justifyContent: 'center' } }, ['user', 'computer', 'group'].map(k => h('button', { class: 'btn', onclick: () => { S.kind = k; S.view = 'list'; changed(); if (!listState(k).result) runPreset(k, S.predefined.find(p => p.kind === k) || null); } }, icon(KINDS[k].icon, 14), `Ir a ${KINDS[k].label}`))));
  }
  const q = h('input', { class: 'input', value: f.text, placeholder: 'Buscar por nombre o condición…', 'aria-label': 'Buscar en tus filtros', style: { width: '280px' }, oninput: e => { f.text = e.target.value; draw(); } });
  const kinds = [...new Set(all.map(v => v.kind))];
  const out = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    h('div', { class: 'pills' }, q,
      h('button', { class: 'pill' + (!f.kind ? ' on' : ''), onclick: () => { f.kind = ''; changed(); } }, `Todos (${all.length})`),
      kinds.map(k => h('button', { class: 'pill' + (f.kind === k ? ' on' : ''), onclick: () => { f.kind = k; changed(); } }, `${KINDS[k]?.label} (${all.filter(v => v.kind === k).length})`)),
      h('span', { class: 'grow' }), h('span', { class: 'small muted' }, 'La estrella fija el filtro en la barra lateral. Primero salen los últimos usados.')),
    grid);
  draw();
  return out;
}

/**
 * Hasta la 1.5 había «Mis consultas» (en la base de datos) y «Vistas guardadas» (en las preferencias).
 * La primera vez se pasan las consultas a filtros, y los informes programados que las usaban, también.
 * Las consultas originales no se borran.
 */
export async function migrateSaved() {
  if (prefs().savedMigrated) return;
  const list = await call('saved_list');
  const ids = {};
  for (const q of list) {
    const kind = q.spec.kind;
    let name = q.name;
    for (let i = 1; views().some(x => x.kind === kind && low(x.name) === low(name)); i++) name = `${q.name} (consulta${i > 1 ? ` ${i}` : ''})`;
    ids[q.id] = `q${q.id}`;
    saveView({ id: ids[q.id], name, kind, spec: q.spec, presetId: null, columns: q.spec.columns || [], sort: null, colf: {}, quick: '', pinned: false });
  }
  setPref('schedules', (prefs().schedules || []).map(s => s.source?.type === 'saved' && ids[s.source.id] ? { ...s, source: { ...s.source, type: 'view', id: ids[s.source.id] } } : s));
  setPref('savedMigrated', true);
}
