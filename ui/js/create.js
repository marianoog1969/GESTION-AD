// Alta de usuarios y equipos en las OUs del ámbito.
import { call } from './api.js';
import { h, icon, toast, errText } from './dom.js';
import { S, extraOus } from './state.js';
import { modal, showGenerated } from './admin.js';
import { openDetail } from './detail.js';
import { runQuery } from './list.js';

const under = (dn, base) => { const a = dn.toLowerCase(), b = base.toLowerCase(); return a === b || a.endsWith(',' + b); };

/** OUs del ámbito donde se puede crear `cls` (user | computer). Las que no lo permiten van al final. */
export async function targetOus(cls) {
  if (!S.ous) S.ous = await call('list_ous');
  const scope = [S.cfg.managedOu, ...extraOus().map(o => o.dn)].filter(Boolean);
  const list = S.ous.filter(o => scope.some(b => under(o.dn, b)));
  const can = o => (o.createClasses || []).some(c => c.toLowerCase() === cls.toLowerCase());
  return list.map(o => ({ ...o, can: can(o) })).sort((a, b) => (b.can - a.can) || a.path.localeCompare(b.path));
}

/** Por defecto, la OU donde ya están la mayoría de objetos de ese tipo en el listado. */
function ouSelect(ous, kind) {
  const sel = h('select', { class: 'select', 'aria-label': 'OU donde se crea', style: { width: '100%' } },
    ous.map(o => h('option', { value: o.dn }, `${o.path}${o.can ? '' : ' (sin permiso de creación)'}`)));
  const count = {};
  for (const r of S.lists[kind]?.result?.rows || []) {
    const parent = r.dn.split(/(?<!\\),/).slice(1).join(',').toLowerCase();
    count[parent] = (count[parent] || 0) + 1;
  }
  const best = ous.filter(o => o.can && count[o.dn.toLowerCase()]).sort((a, b) => count[b.dn.toLowerCase()] - count[a.dn.toLowerCase()])[0];
  if (best) sel.value = best.dn;
  return sel;
}

const field = (label, el, hint) => [h('label', { class: 'small muted' }, label), h('div', null, el, hint ? h('div', { class: 'small muted' }, hint) : null)];
const inp = (label, attrs = {}) => h('input', { class: 'input', 'aria-label': label, style: { width: '100%' }, ...attrs });

/** Propuesta de cuenta: inicial del nombre + primer apellido, sin acentos. */
function suggestSam(given, sn) {
  const clean = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const g = clean(given.split(/\s+/)[0] || ''), s = clean(sn.split(/\s+/)[0] || '');
  return (g.slice(0, 1) + s).slice(0, 20);
}

export async function newUser() {
  let ous;
  try { ous = await targetOus('user'); } catch (e) { return toast(errText(e), true); }
  if (!ous.length) return toast('No hay OUs en tu ámbito donde crear usuarios', true);
  const ou = ouSelect(ous, 'user');
  const given = inp('Nombre'), sn = inp('Apellidos'), disp = inp('Nombre para mostrar', { placeholder: 'Se rellena solo' });
  const sam = inp('Cuenta', { maxlength: 20, class: 'input mono' });
  const upn = h('span', { class: 'small muted mono' });
  const desc = inp('Descripción'), mail = inp('Correo'), dept = inp('Departamento'), title = inp('Cargo');
  const gen = h('input', { type: 'radio', name: 'nupw', checked: true }), man = h('input', { type: 'radio', name: 'nupw' });
  const pw = inp('Contraseña', { type: 'password', autocomplete: 'new-password', disabled: true, placeholder: 'Contraseña' });
  const must = h('input', { type: 'checkbox', checked: true }), en = h('input', { type: 'checkbox', checked: true });
  let samTouched = false;
  const sync = () => {
    disp.placeholder = `${given.value} ${sn.value}`.trim() || 'Se rellena solo';
    if (!samTouched) sam.value = suggestSam(given.value, sn.value);
    upn.textContent = sam.value ? `Inicio de sesión: ${sam.value}@${S.domain?.locator?.dnsDomain || ''}` : '';
  };
  given.addEventListener('input', sync); sn.addEventListener('input', sync);
  sam.addEventListener('input', () => { samTouched = true; sync(); });
  gen.addEventListener('change', () => { pw.disabled = true; }); man.addEventListener('change', () => { pw.disabled = false; pw.focus(); });
  const body = h('div', { style: { display: 'grid', gridTemplateColumns: '150px 1fr', gap: '8px 12px', alignItems: 'center', maxHeight: '64vh', overflow: 'auto' } },
    field('Crear en', ou), field('Nombre', given), field('Apellidos', sn), field('Nombre para mostrar', disp),
    field('Cuenta', sam, upn), field('Descripción', desc), field('Correo', mail), field('Departamento', dept), field('Cargo', title),
    field('Contraseña', h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
      h('label', { class: 'check' }, gen, 'Generar una segura'), h('label', { class: 'check' }, man, 'Escribirla'), pw)),
    h('span'), h('div', null, h('label', { class: 'check' }, must, 'Debe cambiarla al iniciar sesión'), h('label', { class: 'check' }, en, 'Cuenta habilitada')));
  modal('Nuevo usuario', body, 'Crear usuario', async msg => {
    if (!sam.value.trim()) { msg.textContent = 'Falta la cuenta.'; return false; }
    if (man.checked && !pw.value) { msg.textContent = 'Escribe la contraseña o elige generarla.'; return false; }
    const user = {
      parent: ou.value, givenName: given.value.trim(), surname: sn.value.trim(), displayName: disp.value.trim(), sam: sam.value.trim(),
      description: desc.value, mail: mail.value, department: dept.value, title: title.value,
      password: man.checked ? pw.value : null, mustChange: must.checked, enabled: en.checked,
    };
    const r = await call('admin_create_user', { user });
    toast(`Usuario ${user.sam} creado`);
    if (r.warning) toast(r.warning, true);
    refresh('user');
    await openDetail(r.dn);
    if (r.generated) showGenerated({ name: user.displayName || `${user.givenName} ${user.surname}`.trim() }, r.generated);
  });
}

export async function newComputer() {
  let ous;
  try { ous = await targetOus('computer'); } catch (e) { return toast(errText(e), true); }
  if (!ous.length) return toast('No hay OUs en tu ámbito donde crear equipos', true);
  const ou = ouSelect(ous, 'computer');
  const name = inp('Nombre del equipo', { maxlength: 15, class: 'input mono', placeholder: 'PC-MUR-001' });
  name.addEventListener('input', () => { const p = name.selectionStart; name.value = name.value.toUpperCase(); name.setSelectionRange(p, p); });
  const desc = inp('Descripción'), loc = inp('Ubicación');
  const body = h('div', { style: { display: 'grid', gridTemplateColumns: '150px 1fr', gap: '8px 12px', alignItems: 'center' } },
    field('Crear en', ou), field('Nombre', name, 'Hasta 15 caracteres: letras, cifras y guiones.'), field('Descripción', desc), field('Ubicación', loc),
    h('span'), h('div', { class: 'small muted' }, 'Se crea la cuenta del equipo. Al unir el equipo al dominio con este mismo nombre, ocupará esta cuenta y quedará en esta OU.'));
  modal('Nuevo equipo', body, 'Crear equipo', async () => {
    const computer = { parent: ou.value, name: name.value.trim(), description: desc.value, location: loc.value };
    const r = await call('admin_create_computer', { computer });
    toast(`Equipo ${computer.name.toUpperCase()} creado`);
    refresh('computer');
    await openDetail(r.dn);
  });
}

function refresh(kind) {
  const ls = S.lists[kind];
  if (ls?.result) runQuery(kind);
}

export function createButton(kind) {
  if (kind === 'user') return h('button', { class: 'btn pri', onclick: newUser }, icon('user', 14), 'Nuevo usuario');
  if (kind === 'computer') return h('button', { class: 'btn pri', onclick: newComputer }, icon('computer', 14), 'Nuevo equipo');
  return null;
}
