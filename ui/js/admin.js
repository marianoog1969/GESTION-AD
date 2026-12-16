// Acciones de administración en la ficha: desbloquear, restablecer contraseña, habilitar/deshabilitar y editar campos.
import { call } from './api.js';
import { h, icon, toast, errText, askConfirm, secretBox, spinner } from './dom.js';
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
  if (action === 'disable' && !(await askConfirm(`¿Deshabilitar ${n} cuenta${n === 1 ? '' : 's'}? No podrán iniciar sesión hasta que se vuelvan a habilitar.`, `Deshabilitar ${n}`))) return;
  const done = [], errs = [];
  const { pool } = await import('./table.js');
  await pool(items, 4, async o => {
    try {
      if (action === 'unlock') { await call('admin_unlock', { dn: o.dn }); done.push(o); }
      else { const ch = await call('admin_set_enabled', { dn: o.dn, enabled: action === 'enable' }); if (ch !== false) done.push(o); }
    } catch (e) { errs.push([o, errText(e)]); }
  });
  const verb = { unlock: 'desbloqueadas', enable: 'habilitadas', disable: 'deshabilitadas' }[action];
  const msg = `${done.length} de ${n} ${verb}${errs.length ? ' · ' + errSummary(errs) : ''}`;
  const undo = action !== 'unlock' && done.length ? async () => {
    const { pool } = await import('./table.js');
    await pool(done, 4, o => call('admin_set_enabled', { dn: o.dn, enabled: action !== 'enable' }));
    await reload();
  } : null;
  toast(msg, { bad: !done.length && errs.length > 0, undo });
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
  const btns = [];
  const isUser = o.kind === 'user';
  if (isUser) btns.push(h('button', { class: 'btn' + (a.locked ? ' pri' : ''), disabled: !a.locked || !a.canUnlock,
    title: !a.locked ? 'La cuenta no está bloqueada' : a.canUnlock ? null : 'Tus permisos no permiten desbloquear esta cuenta',
    onclick: () => unlockObj(o) }, icon('unlock', 14), 'Desbloquear'));
  if (isUser) btns.push(h('button', { class: 'btn', disabled: !a.canReset, title: a.canReset ? null : 'Tus permisos no permiten restablecer la contraseña', onclick: () => resetModal(o) }, icon('key', 14), 'Restablecer contraseña'));
  if (o.kind === 'user' || o.kind === 'computer') {
    btns.push(h('button', { class: 'btn', disabled: !a.canEnable, title: a.canEnable ? null : 'Tus permisos no permiten cambiar el estado de la cuenta',
      onclick: () => setEnabledObj(o, a.disabled) }, icon('power', 14), a.disabled ? 'Habilitar' : 'Deshabilitar'));
  }
  const editable = a.fields.filter(f => f.writable);
  btns.push(h('button', { class: 'btn', disabled: !editable.length, title: editable.length ? null : 'No tienes permiso para editar campos de este objeto', onclick: () => editModal(o) }, icon('edit', 14), 'Editar campos'));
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

export function showGenerated(o, pw) {
  const ov = h('div', { class: 'overlay' },
    h('div', { class: 'card modal', role: 'dialog', 'aria-label': 'Contraseña generada' },
      h('h2', { style: { fontSize: '17px' } }, 'Contraseña generada'),
      h('div', { class: 'small muted' }, `Nueva contraseña de ${o.name}. Cópiala ahora: no se guarda en ningún sitio y no se volverá a mostrar.`),
      secretBox(pw, { big: true, shown: true }),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn pri', onclick: () => ov.remove() }, 'Hecho'))));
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

