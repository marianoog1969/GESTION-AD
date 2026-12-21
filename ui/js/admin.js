// Acciones de administración en la ficha: desbloquear, restablecer contraseña, habilitar/deshabilitar y editar campos.
import { call } from './api.js';
import { h, icon, toast, errText, askConfirm, secretBox, spinner, confirmList, progressDialog } from './dom.js';

/** «usuarios», «equipos», «grupos» u «objetos» según lo que haya en la lista. */
function nounOf(items) {
  const kinds = new Set(items.map(o => o.kind));
  if (kinds.size === 1) return { user: 'usuarios', computer: 'equipos', group: 'grupos', ou: 'unidades organizativas' }[[...kinds][0]] || 'objetos';
  return 'objetos';
}
import { S, changed } from './state.js';

/** Vuelve a leer la ficha abierta sin perder la pestaña ni el historial, y marca listados y resumen como desfasados. */
export async function reload() {
  for (const k of Object.keys(S.lists)) if (S.lists[k].result) S.lists[k].stale = true;
  if (S.home) S.home.stale = true;
  if (S.health?.data) S.health.stale = true;
  const d = S.detail;
  if (d) {
    try { const data = await call('get_object', { dn: d.dn }); if (S.detail === d) d.data = data; } catch { /* se queda la anterior */ }
  }
  changed();
}

const ending = o => (o.kind === 'user' ? 'a' : 'o');

/** Desbloquea una cuenta. `o`: { dn, name }. */
export async function unlockObj(o) {
  try { await call('admin_unlock', { dn: o.dn }); toast(`${o.name} desbloqueada`); await reload(); return true; }
  catch (e) { toast(`Desbloquear ${o.name}: ${errText(e)}`, true); return false; }
}

/** Habilita o deshabilita, con confirmación al deshabilitar y botón para deshacer. `o`: { dn, name, kind }. */
export async function setEnabledObj(o, enabled, { confirm = true } = {}) {
  if (!enabled && confirm && !(await askConfirm(`¿Deshabilitar ${o.name}? ${o.kind === 'user' ? 'No podrá iniciar sesión.' : 'El equipo no podrá autenticarse en el dominio.'}`, 'Deshabilitar'))) return false;
  try {
    const ch = await call('admin_set_enabled', { dn: o.dn, enabled });
    toast(`${o.name} ${enabled ? 'habilitad' : 'deshabilitad'}${ending(o)}${ch === false ? ' (ya lo estaba)' : ''}`, {
      undo: ch === false ? null : async () => { await call('admin_set_enabled', { dn: o.dn, enabled: !enabled }); await reload(); },
    });
    await reload();
    return true;
  } catch (e) { toast(`${enabled ? 'Habilitar' : 'Deshabilitar'} ${o.name}: ${errText(e)}`, true); return false; }
}

/** Resume errores de una acción sobre varios objetos. */
function errSummary(errs) {
  if (!errs.length) return '';
  const first = errs.slice(0, 2).map(([o, e]) => `${o.name}: ${e}`).join(' · ');
  return `${errs.length} con error (${first}${errs.length > 2 ? '…' : ''})`;
}

/** Acción sobre varios objetos a la vez (selección múltiple). */
export async function bulkAction(items, action) {
  if (!items.length) return;
  const n = items.length;
  const verbInf = { unlock: 'desbloquear', enable: 'habilitar', disable: 'deshabilitar' }[action];
  if (n === 1 && action === 'disable' && !(await askConfirm(`¿Deshabilitar ${items[0].name}? No podrá iniciar sesión hasta que se vuelva a habilitar.`, 'Deshabilitar'))) return;
  if (n > 1 && !(await confirmList({
    title: `Vas a ${verbInf} ${n} ${nounOf(items)}`,
    items: items.map(o => o.name),
    note: action === 'disable' ? 'No podrán iniciar sesión hasta que se vuelvan a habilitar. Podrás deshacerlo desde el aviso.' : action === 'enable' ? 'Podrás deshacerlo desde el aviso.' : 'El desbloqueo no se puede deshacer.',
    okLabel: `${verbInf[0].toUpperCase()}${verbInf.slice(1)} ${n}`, danger: action === 'disable',
  }))) return;
  const done = [], errs = [];
  const { pool } = await import('./table.js');
  const prog = n > 1 ? progressDialog(`${verbInf[0].toUpperCase()}${verbInf.slice(1)}`, { total: n }) : null;
  await pool(items, 4, async o => {
    if (prog?.cancelled) return;
    try {
      if (action === 'unlock') { await call('admin_unlock', { dn: o.dn }); done.push(o); }
      else { const ch = await call('admin_set_enabled', { dn: o.dn, enabled: action === 'enable' }); if (ch !== false) done.push(o); }
    } catch (e) { errs.push([o, errText(e)]); }
  }, (d, t) => prog?.step(d, t));
  prog?.close();
  const g = items.every(o => o.kind === 'user') ? 'as' : 'os';
  const verb = { unlock: 'desbloqueadas', enable: `habilitad${g}`, disable: `deshabilitad${g}` }[action];
  const msg = `${done.length} de ${n} ${verb}${prog?.cancelled ? ' · cancelado' : ''}${errs.length ? ' · ' + errSummary(errs) : ''}`;
  const undo = action !== 'unlock' && done.length ? async () => {
    const { pool } = await import('./table.js');
    await pool(done, 4, o => call('admin_set_enabled', { dn: o.dn, enabled: action !== 'enable' }));
    await reload();
  } : null;
  toast(msg, { bad: !done.length && errs.length > 0, undo });
  await reload();
}

/**
 * Borra usuarios o equipos. Pide escribir BORRAR, porque no se puede deshacer desde aquí
 * (si el dominio tiene la papelera de reciclaje de AD activada, se puede recuperar desde allí).
 */
export async function deleteObjects(items) {
  items = items.filter(o => o.kind === 'user' || o.kind === 'computer');
  if (!items.length) return;
  const n = items.length;
  const noun = nounOf(items);
  const ok = await confirmList({
    title: n === 1 ? `¿Borrar ${items[0].kind === 'user' ? 'el usuario' : 'el equipo'} «${items[0].name}»?` : `Vas a borrar ${n} ${noun}`,
    items: items.map(o => ({ name: o.name, detail: (o.dn.split(/(?<!\\),/)[1] || '').replace(/^OU=/i, '') })),
    note: (items.some(o => o.kind === 'computer') ? 'Un equipo borrado deja de poder iniciar sesión en el dominio y hay que volver a unirlo. Se borran también sus claves de BitLocker guardadas en AD. ' : '')
      + 'No se puede deshacer desde la consola; solo se recupera si el dominio tiene activada la papelera de reciclaje de AD. Si dudas, deshabilítalo en su lugar.',
    okLabel: n === 1 ? 'Borrar' : `Borrar ${n}`, danger: true, typeToConfirm: 'BORRAR',
  });
  if (!ok) return;
  const done = [], errs = [];
  const { pool } = await import('./table.js');
  const prog = n > 1 ? progressDialog(`Borrando ${noun}`, { total: n }) : null;
  await pool(items, 3, async o => {
    if (prog?.cancelled) return;
    try { await call('admin_delete', { dn: o.dn }); done.push(o); } catch (e) { errs.push([o, errText(e)]); }
  }, (d, t) => prog?.step(d, t));
  prog?.close();
  // Lo borrado sale de favoritos, recientes, selección y ficha abierta.
  const gone = new Set(done.map(o => o.dn.toLowerCase()));
  if (gone.size) {
    const { prefs, setPref } = await import('./prefs.js');
    const P = prefs();
    setPref('favorites', P.favorites.filter(f => !gone.has(f.dn.toLowerCase())));
    setPref('history', P.history.filter(f => !gone.has(f.dn.toLowerCase())));
    for (const ls of Object.values(S.lists)) if (ls.multi instanceof Set) for (const dn of [...ls.multi]) if (gone.has(dn.toLowerCase())) ls.multi.delete(dn);
    if (S.detail && gone.has(S.detail.dn.toLowerCase())) { const back = S.detail.from; S.detail = null; if (S.view === 'detail') S.view = back || 'list'; }
  }
  const g = items.every(o => o.kind === 'user') ? 'as' : 'os';
  toast(n === 1 && done.length ? `${items[0].name} borrad${ending(items[0])}` : `${done.length} de ${n} borrad${g}${prog?.cancelled ? ' · cancelado' : ''}${errs.length ? ' · ' + errSummary(errs) : ''}`,
    { bad: !done.length && errs.length > 0, ...(done.length ? { action: { label: 'Ver en la Papelera', icon: 'undo', fn: () => document.querySelector('[data-nav="papelera"]')?.click() } } : {}) });
  if (S.recycle) S.recycle.data = null;
  await reload();
}

export function adminCard(o) {
  const a = o.admin;
  const card = h('div', { class: 'card', style: { alignSelf: 'start' } }, h('h3', null, 'Administración'));
  if (!a) return null;
  if (!o.inManaged) {
    card.append(h('div', { class: 'small muted', style: { padding: '12px 16px' } }, 'Este objeto está fuera de tu ámbito: solo lectura.'));
    return card;
  }
  // Desbloquear, contraseña, habilitar y grupos están arriba, en el resumen de la ficha.
  const btns = [];
  const editable = a.fields.filter(f => f.writable);
  btns.push(h('button', { class: 'btn', disabled: !editable.length, title: editable.length ? null : 'No tienes permiso para editar campos de este objeto', onclick: () => editModal(o) }, icon('edit', 14), 'Editar campos'));
  btns.push(h('button', { class: 'btn', onclick: () => import('./ctxmenu.js').then(m => m.moveTo([{ dn: o.dn, name: o.name, kind: o.kind, inManaged: o.inManaged }])) }, icon('move', 14), 'Mover a otra OU…'));
  card.append(h('div', { class: 'actions' }, btns),
    h('div', { class: 'small muted', style: { padding: '0 16px 12px' } }, 'Cada cambio queda en el Registro. Si AD lo rechaza verás el motivo.'));
  return card;
}

export function modal(title, body, okLabel, onOk) {
  const msg = h('div', { class: 'small', style: { color: 'var(--bad)', minHeight: '16px' } });
  const ok = h('button', { class: 'btn pri' }, okLabel);
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  ok.addEventListener('click', async () => {
    ok.disabled = true; msg.textContent = ''; ok.prepend(spinner());
    try { if (await onOk(msg) !== false) close(); }
    catch (e) { msg.textContent = errText(e); }
    ok.disabled = false; ok.querySelector('.spinner')?.remove();
  });
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) close(); } },
    h('div', { class: 'card modal', role: 'dialog', 'aria-label': title, style: { width: '560px' } },
      h('h2', { style: { fontSize: '17px' } }, title), body, msg,
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn ghost', onclick: close }, 'Cancelar'), ok)));
  document.addEventListener('keydown', onKey, true);
  document.getElementById('app').append(ov);
  ov.querySelector('input,textarea,select')?.focus();
  return { close, ov };
}

export function resetModal(o) {
  const gen = h('input', { type: 'radio', name: 'pwmode', checked: true });
  const man = h('input', { type: 'radio', name: 'pwmode' });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: 'Nueva contraseña', 'aria-label': 'Nueva contraseña', disabled: true, style: { width: '100%' } });
  const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: 'Repítela', 'aria-label': 'Repite la contraseña', disabled: true, style: { width: '100%' } });
  const must = h('input', { type: 'checkbox', checked: true });
  const unl = h('input', { type: 'checkbox', checked: o.admin.locked });
  const sync = () => { pw.disabled = pw2.disabled = gen.checked; };
  gen.addEventListener('change', sync); man.addEventListener('change', sync);
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
    h('div', { class: 'small muted' }, `Cuenta: ${o.name}`),
    h('label', { class: 'check' }, gen, 'Generar una contraseña segura (16 caracteres)'),
    h('label', { class: 'check' }, man, 'Escribirla yo'), pw, pw2,
    h('label', { class: 'check' }, must, 'El usuario debe cambiarla al iniciar sesión'),
    h('label', { class: 'check' }, unl, 'Desbloquear la cuenta si está bloqueada'));
  const m = modal('Restablecer contraseña', body, 'Restablecer', async msg => {
    let password = null;
    if (man.checked) {
      if (!pw.value) { msg.textContent = 'Escribe la contraseña.'; return false; }
      if (pw.value !== pw2.value) { msg.textContent = 'Las dos contraseñas no coinciden.'; return false; }
      password = pw.value;
    }
    const r = await call('admin_reset_password', { dn: o.dn, password, mustChange: must.checked, unlock: unl.checked });
    toast(`Contraseña de ${o.name} restablecida`);
    await reload();
    if (r.generated) showGenerated(o, r.generated);
  });
  return m;
}

/** Restablecer la cuenta de un equipo cuya relación de confianza con el dominio se ha roto. */
export function resetComputerModal(o) {
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
    h('div', null, `La contraseña de máquina de «${o.name}» vuelve a la inicial, como en «Restablecer cuenta» de la consola clásica. El equipo conserva su cuenta, su OU y sus grupos.`),
    h('div', { class: 'note' }, h('b', null, 'Después: '), 'en el equipo, con un administrador local, sácalo del dominio a un grupo de trabajo y vuelve a unirlo con el mismo nombre. Hasta entonces nadie podrá iniciar sesión con cuentas del dominio en ese equipo.'),
    h('div', { class: 'small muted' }, 'Si aún puedes entrar en el equipo como administrador local, suele bastar con ejecutar en PowerShell: ',
      h('code', { class: 'mono' }, 'Test-ComputerSecureChannel -Repair -Credential DOMINIO\\tu_cuenta'), ', sin restablecer nada aquí.'));
  modal(`Restablecer la cuenta de ${o.name}`, body, 'Restablecer cuenta', async () => {
    await call('admin_reset_computer', { dn: o.dn });
    toast(`Cuenta de ${o.name} restablecida. Vuelve a unir el equipo al dominio.`, { ms: 8000 });
    await reload();
  });
}

export function showGenerated(o, pw) {
  const ov = h('div', { class: 'overlay' },
    h('div', { class: 'card modal', role: 'dialog', 'aria-label': 'Contraseña generada' },
      h('h2', { style: { fontSize: '17px' } }, 'Contraseña generada'),
      h('div', { class: 'small muted' }, `Nueva contraseña de ${o.name}. Cópiala ahora: no se guarda en ningún sitio y no se volverá a mostrar.`),
      secretBox(pw, { big: true, shown: true }),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
        h('button', { class: 'btn', title: 'PDF para imprimir y firmar, con la contraseña provisional', onclick: () => import('./insight.js').then(m => m.handoverSheet(S.detail?.data?.dn === o.dn ? S.detail.data : o, pw)) }, icon('download', 14), 'Hoja de entrega'),
        h('button', { class: 'btn pri', onclick: () => ov.remove() }, 'Hecho'))));
  document.getElementById('app').append(ov);
}

export function editModal(o) {
  const fields = o.admin.fields.filter(f => f.writable);
  const inputs = fields.map(f => ({ f, el: f.attr === 'info' ? h('textarea', { class: 'input', rows: 3, 'aria-label': f.label, style: { width: '100%' } }, f.value) : h('input', { class: 'input', value: f.value, 'aria-label': f.label, style: { width: '100%' } }) }));
  const body = h('div', { style: { display: 'grid', gridTemplateColumns: '170px 1fr', gap: '8px 12px', alignItems: 'center', maxHeight: '60vh', overflow: 'auto' } },
    inputs.map(({ f, el }) => [h('label', { class: 'small muted' }, f.label), el]));
  modal(`Editar ${o.name}`, body, 'Guardar cambios', async msg => {
    const changes = inputs.filter(({ f, el }) => el.value.trim() !== f.value.trim());
    if (!changes.length) return;
    const errs = [], undoList = [];
    for (const { f, el } of changes) {
      const before = f.value;
      try { await call('admin_set_field', { dn: o.dn, attr: f.attr, value: el.value }); f.value = el.value.trim(); undoList.push([f.attr, before]); }
      catch (e) { errs.push(`${f.label}: ${errText(e)}`); }
    }
    if (errs.length) { msg.textContent = errs.join(' · '); reload(); return false; }
    toast(`${o.name}: ${changes.length} campo${changes.length === 1 ? '' : 's'} actualizado${changes.length === 1 ? '' : 's'}`, {
      undo: async () => { for (const [attr, value] of undoList) await call('admin_set_field', { dn: o.dn, attr, value }); await reload(); },
    });
    reload();
  });
}


/**
 * Mueve objetos a una OU, con confirmación y botón para deshacer (vuelven a su OU de origen).
 * `items`: [{ dn, name }], `ou`: { dn, name }.
 */
export async function moveObjects(items, ou) {
  if (!items.length) return;
  const n = items.length;
  const ok = n === 1
    ? await askConfirm(`¿Mover «${items[0].name}» a la OU «${ou.name}»? Puede cambiar qué directivas de grupo se le aplican.`, 'Mover')
    : await confirmList({ title: `Vas a mover ${n} ${nounOf(items)} a «${ou.name}»`, items: items.map(o => o.name), note: 'Puede cambiar qué directivas de grupo se les aplican. Podrás deshacerlo desde el aviso.', okLabel: `Mover ${n}` });
  if (!ok) return;
  const { pool } = await import('./table.js');
  const { renameDn } = await import('./prefs.js');
  const moved = [], errs = [];
  const prog = n > 1 ? progressDialog(`Moviendo a ${ou.name}`, { total: n }) : null;
  await pool(items, 3, async o => {
    if (prog?.cancelled) return;
    try {
      const r = await call('admin_move', { dn: o.dn, target: ou.dn });
      if (r.dn.toLowerCase() !== o.dn.toLowerCase()) { moved.push({ ...o, newDn: r.dn, from: r.from }); renameDn(o.dn, r.dn); }
    } catch (e) { errs.push([o, errText(e)]); }
  }, (d, t) => prog?.step(d, t));
  prog?.close();
  if (S.detail) { const m = moved.find(x => x.dn === S.detail.dn); if (m) S.detail.dn = m.newDn; }
  for (const ls of Object.values(S.lists)) ls.multi?.clear?.();
  const undo = moved.length ? async () => {
    const { pool } = await import('./table.js');
    await pool(moved, 3, async o => { await call('admin_move', { dn: o.newDn, target: o.from }); renameDn(o.newDn, o.dn); });
    if (S.detail) { const m = moved.find(x => x.newDn === S.detail.dn); if (m) S.detail.dn = m.dn; }
    await reload();
  } : null;
  toast(`${moved.length === 1 && n === 1 ? `${items[0].name} movido` : `${moved.length} de ${n} movidos`} a ${ou.name}${prog?.cancelled ? ' · cancelado' : ''}${errs.length ? ' · ' + errSummary(errs) : ''}`, { bad: !moved.length && errs.length > 0, undo });
  await reload();
}

/** Añade (o quita) objetos de un grupo, con botón para deshacer. `group`: { dn, name }. */
export async function groupMembers(items, group, add = true) {
  if (!items.length) return;
  const n = items.length;
  if (n > 1 && !(await confirmList({
    title: add ? `Vas a añadir ${n} ${nounOf(items)} al grupo «${group.name}»` : `Vas a quitar ${n} ${nounOf(items)} del grupo «${group.name}»`,
    items: items.map(o => o.name), note: 'Podrás deshacerlo desde el aviso.', okLabel: add ? `Añadir ${n}` : `Quitar ${n}`, danger: !add,
  }))) return;
  const { pool } = await import('./table.js');
  const changedList = [], errs = [];
  const prog = n > 1 ? progressDialog(add ? `Añadiendo a ${group.name}` : `Quitando de ${group.name}`, { total: n }) : null;
  await pool(items.filter(o => o.dn.toLowerCase() !== group.dn.toLowerCase()), 4, async o => {
    if (prog?.cancelled) return;
    try { if (await call('admin_group_member', { group: group.dn, member: o.dn, add })) changedList.push(o); }
    catch (e) { errs.push([o, errText(e)]); }
  }, (d, t) => prog?.step(d, t));
  prog?.close();
  const same = prog?.cancelled ? 0 : items.length - changedList.length - errs.length;
  const undo = changedList.length ? async () => {
    const { pool } = await import('./table.js');
    await pool(changedList, 4, o => call('admin_group_member', { group: group.dn, member: o.dn, add: !add }));
    await reload();
  } : null;
  const verb = add ? 'añadido' : 'quitado';
  const msg = items.length === 1
    ? (changedList.length ? `${items[0].name} ${verb} ${add ? 'a' : 'de'} ${group.name}` : errs.length ? `${items[0].name}: ${errs[0][1]}` : `${items[0].name} ${add ? 'ya era' : 'no era'} miembro de ${group.name}`)
    : `${changedList.length} de ${items.length} ${verb}s ${add ? 'a' : 'de'} ${group.name}${prog?.cancelled ? ' · cancelado' : ''}${same > 0 ? ` · ${same} ${add ? 'ya eran' : 'no eran'} miembros` : ''}${errs.length ? ' · ' + errSummary(errs) : ''}`;
  toast(msg, { bad: !changedList.length && errs.length > 0, undo });
  await reload();
}

/** Guarda un campo desde la tabla, con deshacer. `before`: valor anterior. */
export async function setFieldInline(o, attr, label, value, before) {
  await call('admin_set_field', { dn: o.dn, attr, value });
  toast(`${o.name}: ${label} actualizado`, { undo: async () => { await call('admin_set_field', { dn: o.dn, attr, value: before }); await reload(); } });
  await reload();
}
