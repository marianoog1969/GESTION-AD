// Manual de uso dentro de la aplicación (F1). El texto viene de docs/MANUAL.md (tools/manual.mjs).
import { h, icon } from './dom.js';
import { S } from './state.js';
import TEXT from './manual-text.js';

/** Convierte el Markdown sencillo del manual en nodos (sin HTML: todo se inserta como texto). */
function inline(text) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(h('b', null, t.slice(2, -2)));
    else if (t.startsWith('`')) out.push(h('code', { class: 'mono' }, t.slice(1, -1)));
    else out.push(h('i', null, t.slice(1, -1)));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function parse(md) {
  const lines = md.split('\n');
  const sections = [];
  let cur = { title: null, id: 'intro', nodes: [], text: '' };
  sections.push(cur);
  let para = [], list = null, table = null;
  const flush = () => {
    if (para.length) { cur.nodes.push(h('p', null, inline(para.join(' ')))); para = []; }
    if (list) { cur.nodes.push(list); list = null; }
    if (table) { cur.nodes.push(h('div', { class: 'tbl-wrap', style: { maxHeight: 'none', minHeight: 0 } }, table)); table = null; }
  };
  for (const raw of lines) {
    const l = raw.trimEnd();
    cur.text += l.toLowerCase() + '\n';
    let m;
    if ((m = l.match(/^(#{1,3}) (.*)$/))) {
      flush();
      if (m[1] === '#') continue;
      if (m[1] === '##') { cur = { title: m[2], id: `m${sections.length}`, nodes: [], text: m[2].toLowerCase() + '\n' }; sections.push(cur); }
      else cur.nodes.push(h('h4', null, m[2]));
    } else if ((m = l.match(/^\s*(-|\d+\.) (.*)$/))) {
      if (para.length) { cur.nodes.push(h('p', null, inline(para.join(' ')))); para = []; }
      const ordered = m[1] !== '-';
      if (!list || (list.tagName === 'OL') !== ordered) { if (list) cur.nodes.push(list); list = h(ordered ? 'ol' : 'ul'); }
      const li = h('li', null, inline(m[2])); li.src = m[2]; list.append(li);
    } else if (/^\s{2,}\S/.test(l) && list) {
      // Línea de continuación: se une al texto del punto y se vuelve a formatear (la negrita puede partirse en dos líneas).
      const li = list.lastElementChild; li.src += ' ' + l.trim(); li.replaceChildren(...inline(li.src));
    } else if (l.startsWith('|')) {
      if (/^\|[-| ]+\|$/.test(l)) continue;
      const cells = l.slice(1, -1).split('|').map(c => c.trim());
      if (!table) { table = h('table', { class: 't' }, h('thead', null, h('tr', null, cells.map(c => h('th', { style: { cursor: 'default' } }, c)))), h('tbody')); }
      else table.tBodies[0].append(h('tr', { style: { cursor: 'default' } }, cells.map(c => h('td', { style: { whiteSpace: 'normal' } }, inline(c)))));
    } else if (!l.trim()) {
      flush();
    } else {
      if (list) { cur.nodes.push(list); list = null; }
      para.push(l.trim());
    }
  }
  flush();
  return sections;
}

let SECTIONS = null;

export function renderManual() {
  SECTIONS ||= parse(TEXT);
  const v = (S.manual ||= { q: '' });
  const body = h('div', { class: 'card manual' });
  const toc = h('nav', { class: 'card mtoc', 'aria-label': 'Índice del manual' });
  const draw = () => {
    const q = v.q.trim().toLowerCase();
    const shown = SECTIONS.filter(s => !q || s.text.includes(q));
    body.replaceChildren(...(shown.length ? shown.map(s => h('section', { id: s.id }, s.title ? h('h2', null, s.title) : null, ...s.nodes.map(n => n.cloneNode(true))))
      : [h('div', { class: 'empty' }, 'Ningún apartado contiene ese texto.')]));
    toc.replaceChildren(h('div', { class: 'small muted', style: { padding: '4px 10px 8px', fontWeight: 600 } }, 'ÍNDICE'),
      ...shown.filter(s => s.title).map(s => h('a', { href: '#', onclick: e => { e.preventDefault(); body.querySelector(`#${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, s.title)));
  };
  const search = h('input', { class: 'input quickf', placeholder: 'Buscar en el manual (p. ej. «grupo»)…', value: v.q, 'aria-label': 'Buscar en el manual', style: { width: '320px' } });
  search.addEventListener('input', () => { v.q = search.value; draw(); });
  draw();
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    h('div', { class: 'card', style: { padding: '14px 16px', display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' } },
      icon('book', 20), h('div', { class: 'grow' }, h('b', null, 'Manual de Consola AD'), h('div', { class: 'small muted' }, `Versión ${S.version} · también en docs/MANUAL.md del repositorio`)),
      h('button', { class: 'btn', onclick: () => import('./app.js').then(m => m.runTour()) }, icon('play', 14), 'Ver el tour guiado'), search),
    h('div', { class: 'mwrap' }, toc, body));
}
