// Ficha de un objeto: resumen, grupos, miembros, último inicio real y atributos.
import { call } from './api.js';
import { h, icon, chip, errText, spinner, initials } from './dom.js';
import { S, changed } from './state.js';
import { lapsTab } from './laps.js';
import { bitlockerTab } from './bitlocker.js';

export async function openDetail(dn, tab = 'resumen') {
  const from = S.view === 'detail' ? S.detail?.from : S.view;
  const stack = S.view === 'detail' && S.detail ? [...(S.detail.stack || []), S.detail.dn] : [];
  S.detail = { dn, data: null, error: null, tab, from, stack, real: null };
  S.view = 'detail';
  changed();
  try {
    const data = await call('get_object', { dn });
    if (S.detail?.dn === dn) { S.detail.data = data; if (['user', 'computer', 'group', 'ou'].includes(data.kind)) S.kind = data.kind; }
  } catch (e) {
    if (S.detail?.dn === dn) S.detail.error = errText(e);
  }
  changed();
}

function back() {
  const d = S.detail;
  if (d?.stack?.length) {
    const prev = d.stack.pop();
    const stack = d.stack;
    openDetail(prev).then(() => { if (S.detail) S.detail.stack = stack; });
    S.detail.stack = stack;
    return;
  }
  S.view = d?.from && d.from !== 'detail' ? d.from : 'list';
  changed();
}

export function renderDetail() {
  const d = S.detail;
  const top = h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: back }, icon('back', 14), d?.stack?.length ? 'Atrás' : 'Volver a resultados'));
  if (!d) return top;
  if (d.error) return h('div', null, top, h('div', { class: 'err', style: { marginTop: '12px' } }, d.error));
  if (!d.data) return h('div', null, top, h('div', { class: 'card empty', style: { marginTop: '12px' } }, spinner(), ' Leyendo el objeto…'));
  const o = d.data;
  const writable = o.inManaged && o.writableAttrs.length > 0;
  const tabs = [['resumen', 'Resumen'], ['grupos', `Miembro de (${o.memberOf.length})`]];
  if (o.kind === 'group') tabs.push(['miembros', `Miembros (${o.members.length}${o.membersTruncated ? '+' : ''})`]);
  if (o.kind === 'computer') tabs.push(['laps', 'LAPS'], ['bitlocker', 'BitLocker']);
  if (o.kind === 'user' || o.kind === 'computer') tabs.push(['inicio', 'Último inicio real']);
  if (!tabs.some(t => t[0] === d.tab)) d.tab = 'resumen';
  tabs.push(['atributos', `Atributos (${o.raw.length})`]);

  const head = h('div', { class: 'card' },
    h('div', { class: 'detail-head' },
      h('div', { class: 'big-avatar' }, o.kind === 'user' ? initials(o.name) : icon({ computer: 'computer', group: 'group', ou: 'ou' }[o.kind] || 'cube', 24)),
      h('div', { class: 'grow', style: { minWidth: '240px' } },
        h('div', { class: 'small muted' }, o.kindLabel, ' · ', o.ouPath || 'raíz del dominio'),
        h('h2', { style: { fontSize: '22px' } }, o.name),
        o.subtitle ? h('div', { class: 'muted' }, o.subtitle) : null),
      h('div', { class: 'row' },
        o.status ? chip(o.status.t, o.status.tone) : null,
        o.inManaged
          ? chip(writable ? `En tu OU · ${o.writableAttrs.length} atributos modificables` : 'En tu OU · sin permisos de escritura', writable ? 'ok' : 'neu')
          : h('span', { class: 'chip neu' }, icon('lock', 12), 'Fuera de tu OU: solo lectura'))),
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': d.tab === id ? 'true' : 'false', class: d.tab === id ? 'on' : '', onclick: () => { d.tab = id; changed(); } }, label))));

  let bodyEl;
  if (d.tab === 'resumen') {
    bodyEl = h('div', { class: 'grid' }, o.sections.map(s => h('div', { class: 'card' }, h('h3', null, s.title),
      h('div', { class: 'kv' }, s.items.map(it => h('div', null, h('span', null, it.label), h('span', { class: it.mono ? 'mono' : null }, it.value)))))));
    bodyEl.append(h('div', { class: 'card note', style: { alignSelf: 'start' } },
      h('b', null, 'Administración'), h('div', { class: 'small', style: { marginTop: '4px' } },
        'Desbloquear, restablecer contraseña, habilitar/deshabilitar y editar campos llegan en la siguiente fase. ',
        o.inManaged ? (writable ? 'Tus permisos delegados ya permiten modificar este objeto.' : 'Con tus permisos actuales no podrás modificar este objeto.') : 'Este objeto queda fuera de tu OU.')));
  } else if (d.tab === 'grupos' || d.tab === 'miembros') {
    const list = d.tab === 'grupos' ? o.memberOf : o.members;
    bodyEl = h('div', { class: 'card list' }, list.length
      ? list.map(x => h('a', { tabindex: 0, onclick: () => openDetail(x.dn), onkeydown: e => { if (e.key === 'Enter') openDetail(x.dn); } }, h('span', null, x.name), h('span', { class: 'small muted' }, x.detail)))
      : h('div', { class: 'empty' }, d.tab === 'grupos' ? 'No es miembro de ningún grupo (aparte del grupo principal).' : 'El grupo no tiene miembros.'));
    if (d.tab === 'miembros' && o.membersTruncated) bodyEl.prepend(h('div', { class: 'note' }, 'Se muestran los primeros 5.000 miembros.'));
  } else if (d.tab === 'laps') {
    bodyEl = lapsTab(d);
  } else if (d.tab === 'bitlocker') {
    bodyEl = bitlockerTab(d);
  } else if (d.tab === 'inicio') {
    bodyEl = realLogonTab(d);
  } else {
    bodyEl = rawTab(o);
  }
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } }, top, head, bodyEl);
}

function realLogonTab(d) {
  if (!d.real && !d.realLoading) {
    d.realLoading = true;
    call('real_last_logon', { dn: d.dn })
      .then(r => { d.real = r; })
      .catch(e => { d.real = { error: errText(e) }; })
      .finally(() => { d.realLoading = false; changed(); });
  }
  if (d.realLoading || !d.real) return h('div', { class: 'card empty' }, spinner(), ' Preguntando a cada controlador de dominio…');
  if (d.real.error) return h('div', { class: 'err' }, d.real.error);
  const r = d.real;
  return h('div', { class: 'card' },
    h('div', { style: { padding: '16px' } },
      h('div', { class: 'small muted' }, 'Último inicio de sesión real (el más reciente entre todos los DC)'),
      h('div', { style: { fontSize: '22px', fontWeight: 600 } }, r.best || 'Nunca'),
      r.bestDc ? h('div', { class: 'small muted' }, 'Registrado en ', h('span', { class: 'mono' }, r.bestDc)) : null),
    h('table', { class: 't' },
      h('thead', null, h('tr', null, ['Controlador', 'lastLogon en ese DC'].map(x => h('th', { scope: 'col', style: { cursor: 'default' } }, x)))),
      h('tbody', null, r.perDc.map(x => h('tr', { style: { cursor: 'default' } }, h('td', { class: 'mono' }, x.dc),
        h('td', null, x.error ? chip(x.error, 'bad') : (x.value || 'Nunca')))))));
}

function rawTab(o) {
  const q = h('input', { class: 'input', placeholder: 'Buscar atributo o valor…', 'aria-label': 'Buscar atributo', style: { width: '280px' } });
  const tb = h('tbody');
  const draw = () => {
    const s = q.value.trim().toLowerCase();
    tb.replaceChildren(...o.raw.filter(r => !s || r.label.includes(s) || r.value.toLowerCase().includes(s)).map(r =>
      h('tr', { style: { cursor: 'default' } }, h('td', { class: 'mono', style: { width: '30%' } }, r.label), h('td', { class: 'mono', style: { whiteSpace: 'pre-wrap' } }, r.value))));
  };
  q.addEventListener('input', draw);
  draw();
  return h('div', { class: 'card' }, h('div', { style: { padding: '12px 16px' } }, q),
    h('div', { class: 'tbl-wrap' }, h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Atributo'), h('th', { scope: 'col' }, 'Valor'))), tb)));
}
