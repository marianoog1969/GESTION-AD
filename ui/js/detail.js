// Ficha de un objeto: resumen, grupos, miembros, último inicio real y atributos.
import { call } from './api.js';
import { h, icon, chip, errText, spinner, initials, toast, relDate } from './dom.js';
import { S, changed } from './state.js';
import { shownRows } from './list.js';
import { lapsTab } from './laps.js';
import { bitlockerTab } from './bitlocker.js';
import { computerSessionsTab, userComputersTab } from './sessions.js';
import { pushHistory, isFavorite, toggleFavorite } from './prefs.js';
import { dropTarget } from './dnd.js';
import { groupMembers, unlockObj, resetModal, setEnabledObj, resetComputerModal, editModal, setFieldInline } from './admin.js';
import { askConfirm } from './dom.js';
import { timelineTab } from './timeline.js';
import { lockoutSource, accessTab, handoverSheet } from './insight.js';
import { originBanner } from './lockouts.js';
import { showMenu, moveTo, copyText } from './ctxmenu.js';

/**
 * Abre la ficha de un objeto. Por defecto se abre en el panel lateral, sin salir de la lista;
 * con `{ full: true }` (o si ya hay una ficha a pantalla completa) ocupa toda la vista.
 * `{ nested: true }`: enlace desde la propia ficha (grupos, miembros): «Atrás» vuelve a la anterior.
 */
export async function openDetail(dn, tab = 'resumen', opts = {}) {
  const full = opts.full ?? S.view === 'detail';
  const prev = S.detail;
  let from, stack;
  if (full) {
    from = S.view === 'detail' ? prev?.from : S.view;
    stack = S.view === 'detail' && prev && !opts.full ? [...(prev.stack || []), prev.dn] : [];
  } else {
    from = S.view;
    stack = prev?.panel && opts.nested && prev.dn !== dn ? [...(prev.stack || []), prev.dn] : [];
  }
  // Reabrir el mismo objeto (p. ej. al pasar del panel a pantalla completa) conserva lo ya leído.
  const same = prev && prev.dn === dn && prev.data;
  S.detail = { dn, data: same ? prev.data : null, error: null, tab, from, stack, real: same ? prev.real : null, panel: !full };
  if (full) S.view = 'detail';
  changed();
  if (same && !opts.reload) return;
  const mine = S.detail;
  try {
    const data = await call('get_object', { dn });
    mine.data = data;
    pushHistory({ dn, name: data.name, kind: data.kind });
    if (S.detail === mine && full && ['user', 'computer', 'group', 'ou'].includes(data.kind)) S.kind = data.kind;
  } catch (e) {
    mine.error = errText(e);
  }
  changed();
}

export function closePanel() {
  if (S.detail?.panel) { S.detail = null; changed(); }
}

function back() {
  const d = S.detail;
  if (d?.stack?.length) {
    const stack = [...d.stack];
    const prev = stack.pop();
    openDetail(prev, 'resumen').then(() => { if (S.detail) S.detail.stack = stack; });
    if (S.detail) S.detail.stack = stack;
    return;
  }
  if (d?.panel) { closePanel(); return; }
  S.view = d?.from && d.from !== 'detail' ? d.from : 'list';
  S.detail = null;
  changed();
}

/** Datos clave de un vistazo y las acciones más usadas como botones grandes. */
function summaryStrip(o, d) {
  const val = label => { for (const sec of o.sections) for (const it of sec.items) if (it.label === label) return it.value; return null; };
  const tiles = [];
  const tile = (label, value, tone = null, hint = null) => value && tiles.push(h('div', { class: 'stile' + (tone ? ' ' + tone : ''), title: hint || null },
    h('div', { class: 'small muted' }, label), h('div', { class: 'sv' }, value)));
  if (o.kind === 'user') {
    tile('Último inicio', val('Último inicio (replicado)') || 'Nunca', null, 'Dato replicado: puede llevar hasta 14 días de retraso. Mira «Último inicio real».');
    const never = val('Contraseña no caduca') === 'Sí';
    tile('Contraseña', never ? 'No caduca' : (val('Caducidad contraseña') ? `Caduca ${val('Caducidad contraseña')}` : `Cambiada ${val('Contraseña cambiada') || '—'}`), never ? 'warn' : null);
    tile('Cuenta caduca', val('Caducidad cuenta') || 'Nunca');
    tile('Grupos', String(o.memberOf.length));
  } else if (o.kind === 'computer') {
    tile('Estado', o.status?.t, o.status?.tone);
    tile('Último inicio', val('Último inicio (replicado)') || 'Nunca');
    tile('Sistema', val('Sistema operativo'));
    tile('Contraseña de equipo', val('Contraseña de equipo cambiada'));
  } else if (o.kind === 'group') {
    tile('Tipo', val('Tipo'));
    tile('Miembros', `${o.members.length}${o.membersTruncated ? '+' : ''}`);
    tile('Miembro de', String(o.memberOf.length));
    tile('Responsable', val('Administrado por') || 'Sin responsable', val('Administrado por') ? null : 'warn');
  }
  const a = o.admin;
  const me = { dn: o.dn, name: o.name, kind: o.kind, inManaged: o.inManaged };
  const big = (ic, label, onclick, opts = {}) => ({ ic, label, onclick, opts, el: h('button', { class: 'bigbtn' + (opts.pri ? ' pri' : '') + (opts.danger ? ' danger' : ''), disabled: !!opts.disabled, title: opts.title || null, onclick }, icon(ic, 15), h('span', null, label)) });
  // Las tres acciones más usadas a la vista; el resto, en «Más».
  const moreBtn = rest => h('button', { class: 'bigbtn', 'aria-haspopup': 'menu', onclick: e => {
    const r = e.currentTarget.getBoundingClientRect();
    showMenu(r.left, r.bottom + 4, rest.map(x => ({ label: x.label, icon: x.ic, danger: x.opts.danger, disabled: x.opts.disabled, title: x.opts.title, onclick: x.onclick })));
  } }, 'Más', icon('chevd', 13));
  const acts = [];
  if (a && o.inManaged) {
    if (o.kind === 'user') {
      if (a.locked) acts.push(big('unlock', 'Desbloquear', () => unlockObj(o), { pri: true, disabled: !a.canUnlock, title: a.canUnlock ? null : 'Tus permisos no permiten desbloquear esta cuenta' }));
      acts.push(big('key', 'Contraseña…', () => resetModal(o), { disabled: !a.canReset, title: a.canReset ? 'Restablecer la contraseña' : 'Tus permisos no permiten restablecer la contraseña' }));
      acts.push(big('alert', a.locked ? '¿Desde dónde se bloquea?' : 'Inicios erróneos', () => lockoutSource(o), { title: 'Intentos con contraseña incorrecta en todos los controladores y equipo desde el que se hicieron' }));
      acts.push(big('download', 'Entrega', () => handoverSheet(o), { title: 'Hoja de entrega de la cuenta, en PDF' }));
    }
    if (o.kind === 'user' || o.kind === 'computer')
      acts.push(big('power', a.disabled ? 'Habilitar' : 'Deshabilitar', () => setEnabledObj(o, a.disabled), { disabled: !a.canEnable, title: a.canEnable ? null : 'Tus permisos no permiten cambiar el estado' }));
  }
  if (o.kind === 'computer') {
    acts.push(big('laps', 'Ver LAPS', () => { d.tab = 'laps'; changed(); }));
    acts.push(big('lock', 'BitLocker', () => { d.tab = 'bitlocker'; changed(); }));
    if (a && o.inManaged) acts.push(big('key', 'Restablecer cuenta', () => resetComputerModal(o), { disabled: !a.canReset, title: a.canReset ? 'Para cuando falla la relación de confianza con el dominio' : 'Tus permisos no permiten restablecer la cuenta' }));
  }
  if (o.kind === 'user' || o.kind === 'computer') acts.push(big('group', 'Añadir a un grupo…', () => import('./ctxmenu.js').then(m => m.addToGroup([me]))));
  if (o.kind === 'user') {
    acts.push(big('plus', 'Nuevo usuario como este…', () => import('./create.js').then(m => m.newUserLike(o))));
    acts.push(big('copy', 'Crear plantilla…', () => import('./create.js').then(m => m.templateFromUser(o)), { title: 'Guarda su OU, campos y grupos como plantilla de alta' }));
  }
  if (o.kind === 'group' && o.inManaged) acts.push(big('plus', 'Añadir miembros…', () => import('./ctxmenu.js').then(m => m.addMembers({ dn: o.dn, name: o.name }))));
  if (a && o.inManaged) {
    const editable = a.fields.some(f => f.writable);
    acts.push(big('edit', 'Editar campos…', () => editModal(o), { disabled: !editable, title: editable ? null : 'No tienes permiso para editar campos de este objeto' }));
    acts.push(big('move', 'Mover a otra OU…', () => moveTo([me])));
  }
  if (a?.canDelete) acts.push(big('trash', 'Borrar…', () => import('./admin.js').then(m => m.deleteObjects([me])), { danger: true }));
  const locked = o.kind === 'user' && a?.locked ? originBanner(o, val('Cuenta') || '') : null;
  if (!tiles.length && !acts.length) return null;
  return h('div', { class: 'summary' },
    locked,
    tiles.length ? h('div', { class: 'stiles' }, tiles) : null,
    acts.length ? h('div', { class: 'bigacts' }, acts.slice(0, 3).map(x => x.el), acts.length > 3 ? moreBtn(acts.slice(3)) : null) : null);
}

/** Anterior y siguiente de la lista abierta, sin cerrar la ficha. */
function siblings(d) {
  if (S.view !== 'list' || d.stack?.length) return null;
  const rows = shownRows(S.kind);
  const i = rows.findIndex(r => r.dn === d.dn);
  if (i < 0) return null;
  const go = k => { const ls = S.lists[S.kind]; ls.selected = rows[i + k].dn; openDetail(rows[i + k].dn, d.tab); };
  const b = (k, label) => h('button', { class: 'iconbtn sib' + (k < 0 ? ' up' : ''), title: label, 'aria-label': label, disabled: !rows[i + k], onclick: () => go(k) }, icon('chevd', 15));
  return [b(-1, 'Anterior de la lista'), b(1, 'Siguiente de la lista'), h('span', { class: 'small muted' }, `${i + 1} de ${rows.length}`)];
}

/** Un dato de la ficha: se copia con un botón y, si hay permiso, se edita ahí mismo. */
function fieldRow(it, o) {
  const f = o.inManaged ? o.admin?.fields.find(x => x.writable && x.label === it.label) : null;
  const box = h('span', { class: 'fv' + (f ? ' ed' : '') });
  const show = () => {
    const rel = relDate(it.value);
    box.classList.remove('editing');
    box.replaceChildren(...[h('span', { class: 'fx' + (it.mono ? ' mono' : ''), ondblclick: f ? edit : null }, rel ? `${it.value} · ${rel.replace(/, .*/, '')}` : it.value),
      f ? h('button', { class: 'fb2', title: `Editar ${it.label}`, 'aria-label': `Editar ${it.label}`, onclick: edit }, icon('edit', 13)) : null,
      h('button', { class: 'fb2', title: `Copiar ${it.label}`, 'aria-label': `Copiar ${it.label}`, onclick: () => copyText(it.value, `${it.label}: copiado`) }, icon('copy', 13))].filter(Boolean));
  };
  const edit = () => {
    if (/\n/.test(f.value)) { editModal(o); return; } // varias líneas: en la ventana de campos
    const input = h('input', { value: f.value, 'aria-label': `${it.label} de ${o.name}` });
    let done = false;
    const finish = async save => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (!save || v === f.value.trim()) { show(); return; }
      input.disabled = true;
      try { await setFieldInline(o, f.attr, it.label, v, f.value); } catch (e) { toast(`${it.label}: ${errText(e)}`, true); show(); }
    };
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); box.querySelector('.fb2')?.focus(); }
    });
    input.addEventListener('blur', () => finish(true));
    box.classList.add('editing');
    box.replaceChildren(input);
    input.focus(); input.select();
  };
  show();
  return h('div', { class: 'fr' }, h('span', null, it.label), box);
}

export function renderDetail() {
  const d = S.detail;
  const top = d?.panel
    ? h('div', { class: 'phead' },
      d.stack?.length ? h('button', { class: 'btn sm', onclick: back }, icon('back', 14), 'Atrás') : null,
      siblings(d), h('span', { class: 'grow' }),
      h('button', { class: 'iconbtn', title: 'Abrir a pantalla completa', 'aria-label': 'Abrir a pantalla completa', onclick: () => openDetail(d.dn, d.tab, { full: true }) }, icon('expand', 16)),
      h('button', { class: 'iconbtn', title: 'Cerrar panel (Esc)', 'aria-label': 'Cerrar panel', onclick: closePanel }, icon('x', 16)))
    : h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: back }, icon('back', 14), d?.stack?.length ? 'Atrás' : 'Volver'));
  if (!d) return top;
  if (d.error) return h('div', null, top, h('div', { class: 'err', style: { marginTop: '12px' } }, d.error));
  if (!d.data) return h('div', null, top, h('div', { class: 'card empty', style: { marginTop: '12px' } }, spinner(), ' Leyendo el objeto…'));
  const o = d.data;
  const writable = o.inManaged && o.writableAttrs.length > 0;
  const tabs = [['resumen', 'Resumen']];
  if (o.kind === 'group') tabs.push(['miembros', `Miembros (${o.members.length}${o.membersTruncated ? '+' : ''})`]);
  if (o.kind === 'computer') tabs.push(['laps', 'LAPS'], ['bitlocker', 'BitLocker']);
  tabs.push(['grupos', `${o.kind === 'group' ? 'Miembro de' : 'Grupos'}${o.memberOf.length ? ` (${o.memberOf.length})` : ''}`]);
  if (o.kind === 'user') tabs.push(['acceso', 'Acceso']);
  // «Actividad» reúne lo que ha pasado con la cuenta: cambios, equipos o sesiones y el último inicio real.
  const act = o.kind === 'user' ? [['historia', 'Cambios'], ['equipos', 'Equipos con sesión'], ['inicio', 'Último inicio real']]
    : o.kind === 'computer' ? [['historia', 'Cambios'], ['sesiones', 'Sesiones'], ['inicio', 'Último inicio real']] : [];
  const inAct = act.some(x => x[0] === d.tab);
  if (act.length) tabs.push([inAct ? d.tab : 'historia', 'Actividad']);
  tabs.push(['atributos', 'Atributos']);
  if (!tabs.some(t => t[0] === d.tab)) d.tab = 'resumen';

  const head = h('div', { class: 'card' + (d.panel ? '' : ' dhero') },
    h('div', { class: 'detail-head' },
      h('div', { class: 'big-avatar' + (o.kind === 'user' ? ' person' : '') + (o.status?.tone ? ` ring-${o.status.tone}` : ''), style: o.kind === 'user' ? { '--hue': String([...(o.name || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0) % 360) } : null }, o.kind === 'user' ? initials(o.name) : icon({ computer: 'computer', group: 'group', ou: 'ou' }[o.kind] || 'cube', 24)),
      h('div', { class: 'grow', style: { minWidth: '240px' } },
        h('div', { class: 'small muted' }, o.kindLabel, ' · ', o.ouPath || 'raíz del dominio'),
        h('h2', { style: { fontSize: '22px', display: 'flex', alignItems: 'center', gap: '6px' } }, o.name,
          h('button', { class: 'star' + (isFavorite(o.dn) ? ' on' : ''), title: isFavorite(o.dn) ? 'Quitar de favoritos' : 'Añadir a favoritos', 'aria-label': 'Favorito', 'aria-pressed': isFavorite(o.dn) ? 'true' : 'false',
            onclick: () => { toggleFavorite({ dn: o.dn, name: o.name, kind: o.kind }); changed(); } }, isFavorite(o.dn) ? '★' : '☆')),
        o.subtitle ? h('div', { class: 'muted' }, o.subtitle) : null),
      h('div', { class: 'row' },
        o.status ? chip(o.status.t, o.status.tone) : null,
        o.inManaged
          ? (writable ? null : chip('Sin permiso de escritura', 'neu'))
          : h('span', { class: 'chip neu' }, icon('lock', 12), 'Fuera de tu OU: solo lectura'))),
    summaryStrip(o, d),
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': d.tab === id ? 'true' : 'false', class: d.tab === id ? 'on' : '', onclick: () => { d.tab = id; changed(); } }, label))));

  let bodyEl;
  if (d.tab === 'resumen') {
    bodyEl = h('div', { class: 'grid' }, o.sections.map(s => h('div', { class: 'card' }, h('h3', null, s.title),
      h('div', { class: 'kv' }, s.items.map(it => fieldRow(it, o))))));
  } else if (d.tab === 'grupos' || d.tab === 'miembros') {
    const isGroups = d.tab === 'grupos';
    const list = isGroups ? o.memberOf : o.members;
    const me = { dn: o.dn, name: o.name, kind: o.kind, inManaged: o.inManaged };
    // Quitar: en «Miembro de» se modifica cada grupo; en «Miembros», este grupo (tiene que estar en tu ámbito).
    const removeBtn = x => (isGroups || o.inManaged) ? h('button', { class: 'btn sm ghost', title: isGroups ? `Quitar a ${o.name} de ${x.name}` : `Quitar a ${x.name} de ${o.name}`,
      onclick: async e => {
        e.stopPropagation();
        const [obj, grp] = isGroups ? [me, x] : [x, me];
        if (!(await askConfirm(`¿Quitar a «${obj.name}» del grupo «${grp.name}»?`, 'Quitar'))) return;
        groupMembers([obj], { dn: grp.dn, name: grp.name }, false);
      } }, icon('x', 13), 'Quitar') : null;
    const addBtn = isGroups
      ? h('button', { class: 'btn sm pri', onclick: () => import('./ctxmenu.js').then(m => m.addToGroup([me])) }, icon('plus', 14), 'Añadir a un grupo…')
      : o.inManaged ? h('button', { class: 'btn sm pri', onclick: () => import('./ctxmenu.js').then(m => m.addMembers(me)) }, icon('plus', 14), 'Añadir miembros…') : null;
    bodyEl = h('div', { class: 'card' },
      h('div', { class: 'row', style: { padding: '10px 16px', borderBottom: '1px solid var(--line)' } },
        h('span', { class: 'small muted grow' }, isGroups ? 'Grupos de los que es miembro directo. «Quitar» lo saca de ese grupo; «Añadir a un grupo…» abre un buscador de grupos.' : 'Miembros directos del grupo.'),
        addBtn),
      h('div', { class: 'list' }, list.length
        ? list.map(x => h('a', { tabindex: 0, onclick: () => openDetail(x.dn, 'resumen', { nested: true }), onkeydown: e => { if (e.key === 'Enter') openDetail(x.dn, 'resumen', { nested: true }); } },
          h('span', { class: 'grow' }, x.name), h('span', { class: 'small muted' }, x.detail), removeBtn(x)))
        : h('div', { class: 'empty' }, isGroups ? 'No es miembro de ningún grupo (aparte del grupo principal).' : 'El grupo no tiene miembros.')));
    if (d.tab === 'miembros' && o.membersTruncated) bodyEl.prepend(h('div', { class: 'note' }, 'Se muestran los primeros 5.000 miembros.'));
  } else if (d.tab === 'laps') {
    bodyEl = lapsTab(d);
  } else if (d.tab === 'bitlocker') {
    bodyEl = bitlockerTab(d);
  } else if (d.tab === 'sesiones') {
    bodyEl = computerSessionsTab(d);
  } else if (d.tab === 'equipos') {
    bodyEl = userComputersTab(d);
  } else if (d.tab === 'inicio') {
    bodyEl = realLogonTab(d);
  } else if (d.tab === 'acceso') {
    bodyEl = accessTab(o);
  } else if (d.tab === 'historia') {
    bodyEl = timelineTab(o);
  } else {
    bodyEl = rawTab(o);
  }
  if (inAct) {
    bodyEl = h('div', { class: 'actbox' }, h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Actividad' }, act.map(([id, l]) =>
      h('button', { role: 'tab', 'aria-selected': String(d.tab === id), class: d.tab === id ? 'on' : '', onclick: () => { d.tab = id; changed(); } }, l))), bodyEl);
  }
  const out = h('div', { style: { display: 'flex', flexDirection: 'column', gap: d.panel ? '12px' : '16px' } }, top, head, bodyEl);
  if (o.kind === 'group') {
    // Soltar filas sobre la ficha de un grupo las añade como miembros.
    dropTarget(out, {
      title: `Soltar para añadir a ${o.name}`,
      accept: items => !o.inManaged ? 'Este grupo está fuera de tu ámbito' : items.every(x => x.dn.toLowerCase() === o.dn.toLowerCase()) ? 'Un grupo no puede ser miembro de sí mismo' : true,
      onDrop: items => groupMembers(items, { dn: o.dn, name: o.name }, true),
    });
    if (o.inManaged) head.insertBefore(h('div', { class: 'small muted', style: { padding: '0 20px 10px' } }, 'Arrastra usuarios, equipos o grupos sobre esta ficha para añadirlos al grupo.'), head.querySelector('.tabs'));
  }
  return out;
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
    h('div', { class: 'tbl-wrap' }, h('table', { class: 't raw' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Atributo'), h('th', { scope: 'col' }, 'Valor'))), tb)));
}
