// Alta de usuarios y equipos en las OUs del ámbito.
import { call } from './api.js';
import { h, icon, toast, errText, spinner } from './dom.js';
import { templates, saveTemplate, deleteTemplate } from './prefs.js';
import { pickObject } from './ctxmenu.js';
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

/** Campos extra que se escriben después de crear la cuenta (no van en la creación). */
const EXTRA = [['company', 'Empresa'], ['physicalDeliveryOfficeName', 'Oficina'], ['telephoneNumber', 'Teléfono']];
const STEPS = ['Plantilla', 'Persona', 'Organización', 'Grupos', 'Contraseña y resumen'];

/**
 * Asistente de alta en pasos. Una plantilla (por departamento, por ejemplo) rellena la OU, los campos
 * y los grupos. Al final se puede guardar lo elegido como plantilla nueva.
 */
export async function newUser(preset = null) {
  let ous;
  try { ous = await targetOus('user'); } catch (e) { return toast(errText(e), true); }
  if (!ous.length) return toast('No hay OUs en tu ámbito donde crear usuarios', true);
  const okOus = ous.filter(o => o.can);
  const ouSel = ouSelect(ous, 'user');
  const st = {
    step: 0, tpl: null, given: '', sn: '', disp: '', sam: '', samTouched: false, mail: '',
    parent: ouSel.value, department: '', title: '', description: '', extra: {}, groups: [],
    genPw: true, pw: '', mustChange: true, enabled: true, saveTpl: false, tplName: '', busy: false, error: '',
  };
  const useTemplate = t => {
    st.tpl = t;
    if (!t) return;
    if (t.parent && ous.some(o => o.dn.toLowerCase() === t.parent.toLowerCase())) st.parent = t.parent;
    Object.assign(st, { department: t.department || '', title: t.title || '', description: t.description || '', extra: { ...(t.extra || {}) },
      groups: [...(t.groups || [])], mustChange: t.mustChange ?? true, enabled: t.enabled ?? true });
  };
  if (preset) { useTemplate(preset); st.step = 1; }
  const box = h('div', { class: 'wz-body' });
  const msg = h('div', { class: 'small', style: { color: 'var(--bad)', minHeight: '16px' } });
  const stepsBar = h('ol', { class: 'wz-steps' });
  const back = h('button', { class: 'btn ghost' }, 'Atrás');
  const next = h('button', { class: 'btn pri' }, 'Siguiente');
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.palette')) { e.preventDefault(); close(); } };
  const ouPath = dn => ous.find(o => o.dn.toLowerCase() === (dn || '').toLowerCase())?.path || dn;

  const validate = () => {
    if (st.step === 1) {
      if (!st.given.trim() && !st.sn.trim()) return 'Escribe al menos el nombre o los apellidos.';
      if (!st.sam.trim()) return 'Falta la cuenta.';
      if (!/^[A-Za-z0-9._-]{1,20}$/.test(st.sam.trim())) return 'La cuenta admite hasta 20 letras, cifras, punto, guion o guion bajo.';
    }
    if (st.step === 2 && !okOus.some(o => o.dn === st.parent)) return 'En esa OU no tienes permiso para crear usuarios. Elige otra.';
    if (st.step === 4 && !st.genPw && !st.pw) return 'Escribe la contraseña o elige generarla.';
    if (st.step === 4 && st.saveTpl && !st.tplName.trim()) return 'Pon nombre a la plantilla.';
    return '';
  };

  const draw = () => {
    stepsBar.replaceChildren(...STEPS.map((t, i) => h('li', { class: i === st.step ? 'on' : i < st.step ? 'done' : '' }, h('span', null, String(i + 1)), t)));
    back.disabled = st.step === 0 || st.busy;
    next.disabled = st.busy;
    next.replaceChildren(st.busy ? spinner() : '', st.step === STEPS.length - 1 ? 'Crear usuario' : 'Siguiente');
    msg.textContent = st.error;
    box.replaceChildren(...[stepTemplate, stepPerson, stepOrg, stepGroups, stepFinish][st.step]());
    box.querySelector('input:not([type=radio]):not([type=checkbox]),select')?.focus();
  };
  const input = (label, key, attrs = {}) => {
    const el = inp(label, { value: st[key] ?? '', ...attrs });
    el.addEventListener('input', () => { st[key] = el.value; attrs.onchange?.(); });
    return el;
  };
  const grid = (...kids) => h('div', { class: 'wz-grid' }, kids);

  function stepTemplate() {
    const tpls = templates();
    const card = (t, title, sub) => h('button', { class: 'wz-tpl' + (st.tpl?.id === t?.id || (!t && !st.tpl) ? ' on' : ''), onclick: () => { useTemplate(t); if (!t) st.groups = []; st.step = 1; st.error = ''; draw(); } },
      h('b', null, title), h('span', { class: 'small muted' }, sub),
      t ? h('span', { class: 'wz-del', role: 'button', title: `Borrar la plantilla «${t.name}»`, onclick: e => { e.stopPropagation(); deleteTemplate(t.id); if (st.tpl?.id === t.id) st.tpl = null; draw(); } }, icon('x', 13)) : null);
    return [h('div', { class: 'small muted' }, tpls.length ? 'Elige una plantilla para rellenar la OU, los campos y los grupos. Podrás cambiar todo en los pasos siguientes.' : 'Aún no tienes plantillas. Al final del asistente puedes guardar este alta como plantilla (por ejemplo, una por departamento).'),
      h('div', { class: 'wz-tpls' }, card(null, 'Sin plantilla', 'Rellenar todo a mano'),
        tpls.map(t => card(t, t.name, [t.department, ouPath(t.parent).split(' › ').pop(), t.groups?.length ? `${t.groups.length} grupo${t.groups.length === 1 ? '' : 's'}` : null].filter(Boolean).join(' · '))))];
  }
  function stepPerson() {
    const sam = input('Cuenta', 'sam', { maxlength: 20, class: 'input mono' });
    const upn = h('div', { class: 'small muted mono' });
    const disp = input('Nombre para mostrar', 'disp');
    const sync = () => {
      disp.placeholder = `${st.given} ${st.sn}`.trim() || 'Se rellena solo';
      if (!st.samTouched) { st.sam = suggestSam(st.given, st.sn); sam.value = st.sam; }
      upn.textContent = st.sam ? `Inicio de sesión: ${st.sam}@${S.domain?.locator?.dnsDomain || ''}` : '';
    };
    sam.addEventListener('input', () => { st.samTouched = true; sync(); });
    const g = input('Nombre', 'given', { onchange: sync }), n = input('Apellidos', 'sn', { onchange: sync });
    sync();
    return [grid(...field('Nombre', g), ...field('Apellidos', n), ...field('Nombre para mostrar', disp), ...field('Cuenta', sam, ''), h('span'), upn,
      ...field('Correo', input('Correo', 'mail', { placeholder: 'Opcional' })))];
  }
  function stepOrg() {
    const sel = ouSelect(ous, 'user'); sel.value = st.parent;
    sel.addEventListener('change', () => { st.parent = sel.value; });
    const ex = EXTRA.map(([attr, label]) => {
      const el = inp(label, { value: st.extra[attr] || '' });
      el.addEventListener('input', () => { st.extra[attr] = el.value; });
      return field(label, el);
    }).flat();
    return [grid(...field('Crear en', sel), ...field('Departamento', input('Departamento', 'department')), ...field('Cargo', input('Cargo', 'title')),
      ...field('Descripción', input('Descripción', 'description')), ...ex)];
  }
  function stepGroups() {
    const add = h('button', { class: 'btn', onclick: async () => {
      const g = await pickObject('Añadir grupo al alta: escribe parte del nombre del grupo', ['group']);
      if (g && !st.groups.some(x => x.dn.toLowerCase() === g.dn.toLowerCase())) st.groups.push({ dn: g.dn, name: g.name });
      draw();
    } }, icon('plus', 14), 'Añadir grupo…');
    return [h('div', { class: 'small muted' }, 'Grupos a los que se añadirá la cuenta nada más crearla (además de Domain Users).'),
      st.groups.length ? h('div', { class: 'clist' }, st.groups.map((g, i) => h('div', null, icon('group', 14), h('span', { class: 'grow' }, g.name),
        h('button', { class: 'btn sm ghost', onclick: () => { st.groups.splice(i, 1); draw(); } }, icon('x', 12), 'Quitar'))))
        : h('div', { class: 'small muted' }, 'Ningún grupo.'),
      h('div', null, add)];
  }
  function stepFinish() {
    const gen = h('input', { type: 'radio', name: 'wzpw', checked: st.genPw }), man = h('input', { type: 'radio', name: 'wzpw', checked: !st.genPw });
    const pw = inp('Contraseña', { type: 'password', autocomplete: 'new-password', disabled: st.genPw, value: st.pw, placeholder: 'Contraseña' });
    pw.addEventListener('input', () => { st.pw = pw.value; });
    gen.addEventListener('change', () => { st.genPw = true; pw.disabled = true; });
    man.addEventListener('change', () => { st.genPw = false; pw.disabled = false; pw.focus(); });
    const chk = (label, key) => { const c = h('input', { type: 'checkbox', checked: !!st[key] }); c.addEventListener('change', () => { st[key] = c.checked; if (key === 'saveTpl') draw(); }); return h('label', { class: 'check' }, c, label); };
    if (st.saveTpl && !st.tplName) st.tplName = st.department || '';
    const name = `${st.disp || `${st.given} ${st.sn}`.trim()}`;
    const sum = [['Nombre', name], ['Cuenta', st.sam], ['Correo', st.mail], ['OU', ouPath(st.parent)], ['Departamento', st.department], ['Cargo', st.title], ['Descripción', st.description],
      ...EXTRA.map(([a, l]) => [l, st.extra[a]]), ['Grupos', st.groups.map(g => g.name).join(', ')], ['Plantilla', st.tpl?.name]].filter(x => x[1]);
    return [grid(...field('Contraseña', h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        h('label', { class: 'check' }, gen, 'Generar una segura'), h('label', { class: 'check' }, man, 'Escribirla'), pw)),
      h('span'), h('div', null, chk('Debe cambiarla al iniciar sesión', 'mustChange'), chk('Cuenta habilitada', 'enabled'))),
      h('div', { class: 'card', style: { padding: '10px 14px' } }, h('div', { class: 'small muted', style: { marginBottom: '6px' } }, 'Se va a crear:'),
        h('div', { class: 'kv' }, sum.map(([k, v]) => h('div', null, h('span', null, k), h('span', null, v))))),
      h('div', { class: 'row' }, chk('Guardar como plantilla', 'saveTpl'), st.saveTpl ? (() => { const t = inp('Nombre de la plantilla', { value: st.tplName, placeholder: 'Contabilidad', style: { width: '220px' } }); t.addEventListener('input', () => { st.tplName = t.value; }); return t; })() : null)];
  }

  async function create() {
    st.busy = true; st.error = ''; draw();
    const user = {
      parent: st.parent, givenName: st.given.trim(), surname: st.sn.trim(), displayName: st.disp.trim(), sam: st.sam.trim(),
      description: st.description, mail: st.mail, department: st.department, title: st.title,
      password: st.genPw ? null : st.pw, mustChange: st.mustChange, enabled: st.enabled,
    };
    let r;
    try { r = await call('admin_create_user', { user }); }
    catch (e) { st.busy = false; st.error = errText(e); draw(); return; }
    const issues = [];
    for (const [attr, label] of EXTRA) {
      const v = (st.extra[attr] || '').trim();
      if (v) try { await call('admin_set_field', { dn: r.dn, attr, value: v }); } catch (e) { issues.push(`${label}: ${errText(e)}`); }
    }
    for (const g of st.groups) {
      try { await call('admin_group_member', { group: g.dn, member: r.dn, add: true }); } catch (e) { issues.push(`${g.name}: ${errText(e)}`); }
    }
    if (st.saveTpl && st.tplName.trim()) {
      saveTemplate({ id: st.tpl && st.tpl.name.toLowerCase() === st.tplName.trim().toLowerCase() ? st.tpl.id : null, name: st.tplName.trim(), parent: st.parent,
        department: st.department, title: st.title, description: st.description, extra: { ...st.extra }, groups: st.groups, mustChange: st.mustChange, enabled: st.enabled });
    }
    close();
    const nG = st.groups.length - issues.filter(i => st.groups.some(g => i.startsWith(g.name + ':'))).length;
    toast(`Usuario ${user.sam} creado${nG ? ` y añadido a ${nG} grupo${nG === 1 ? '' : 's'}` : ''}`);
    if (r.warning) toast(r.warning, true);
    if (issues.length) toast(`Creado, pero con avisos: ${issues.join(' · ')}`, true);
    refresh('user');
    await openDetail(r.dn);
    if (r.generated) showGenerated({ dn: r.dn, name: user.displayName || `${user.givenName} ${user.surname}`.trim() }, r.generated);
  }

  back.addEventListener('click', () => { st.step = Math.max(0, st.step - 1); st.error = ''; draw(); });
  next.addEventListener('click', () => {
    st.error = validate();
    if (st.error) { draw(); return; }
    if (st.step === STEPS.length - 1) create(); else { st.step++; draw(); }
  });
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); next.click(); } });
  const ov = h('div', { class: 'overlay' },
    h('div', { class: 'card modal wz', role: 'dialog', 'aria-label': 'Nuevo usuario' },
      h('div', { class: 'row' }, h('h2', { class: 'grow', style: { fontSize: '17px' } }, 'Nuevo usuario'), h('button', { class: 'iconbtn', 'aria-label': 'Cerrar', onclick: close }, icon('x', 16))),
      stepsBar, box, msg,
      h('div', { class: 'row', style: { justifyContent: 'space-between' } }, back, h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: close }, 'Cancelar'), next))));
  document.addEventListener('keydown', onKey, true);
  document.getElementById('app').append(ov);
  draw();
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

/** Valor de un atributo en la ficha: primero los campos editables, luego los atributos en bruto. */
function attrOf(o, attr) {
  const a = attr.toLowerCase();
  const f = o.admin?.fields?.find(x => x.attr.toLowerCase() === a);
  if (f) return f.value || '';
  return o.raw?.find(x => x.label.toLowerCase() === a)?.value?.split('\n')[0] || '';
}

/**
 * Plantilla con lo que comparten los compañeros de puesto: OU, departamento, cargo, descripción, empresa,
 * oficina y grupos directos. No copia nada personal (nombre, cuenta, correo, teléfono, contraseña).
 */
export function templateFromObject(o, name = '') {
  const parent = o.dn.split(/(?<!\\),/).slice(1).join(',');
  return {
    id: null, name, parent, department: attrOf(o, 'department'), title: attrOf(o, 'title'), description: attrOf(o, 'description'),
    extra: { company: attrOf(o, 'company'), physicalDeliveryOfficeName: attrOf(o, 'physicalDeliveryOfficeName') },
    groups: (o.memberOf || []).map(g => ({ dn: g.dn, name: g.name })), mustChange: true, enabled: true,
  };
}

const userObj = async x => x.memberOf ? x : call('get_object', { dn: x.dn });

/** «Nuevo usuario como este»: abre el asistente con la OU, los campos y los grupos de ese usuario. */
export async function newUserLike(x) {
  let o;
  try { o = await userObj(x); } catch (e) { return toast(errText(e), true); }
  newUser(templateFromObject(o, `Como ${o.name}`));
}

/** «Crear plantilla desde este usuario»: guarda la plantilla para el asistente de alta. */
export async function templateFromUser(x) {
  let o;
  try { o = await userObj(x); } catch (e) { return toast(errText(e), true); }
  const t = templateFromObject(o);
  const name = inp('Nombre de la plantilla', { value: t.department || o.name, placeholder: 'Contabilidad' });
  const ouName = t.parent.split(/(?<!\\),/).filter(p => /^ou=/i.test(p)).map(p => p.slice(3)).reverse().join(' › ') || t.parent;
  const rows = [['OU', ouName], ['Departamento', t.department], ['Cargo', t.title], ['Descripción', t.description],
    ['Empresa', t.extra.company], ['Oficina', t.extra.physicalDeliveryOfficeName],
    ['Grupos', t.groups.length ? t.groups.map(g => g.name).join(', ') : 'Ninguno']].filter(r => r[1]);
  const exists = h('div', { class: 'small muted', style: { minHeight: '16px' } });
  const check = () => { exists.textContent = templates().some(p => p.name.toLowerCase() === name.value.trim().toLowerCase()) ? 'Ya hay una plantilla con ese nombre: se sustituirá.' : ''; };
  name.addEventListener('input', check); check();
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
    h('div', { class: 'small muted' }, `Se copia lo que comparten los compañeros de puesto de ${o.name}. No se copian el nombre, la cuenta, el correo, el teléfono ni la contraseña.`),
    h('div', { class: 'card', style: { padding: '10px 14px' } }, h('div', { class: 'kv' }, rows.map(([k, v]) => h('div', null, h('span', null, k), h('span', null, v))))),
    h('div', { style: { display: 'grid', gridTemplateColumns: '150px 1fr', gap: '8px 12px', alignItems: 'center' } }, field('Nombre de la plantilla', name, '')), exists);
  modal(`Plantilla desde ${o.name}`, body, 'Guardar plantilla', async msg => {
    const n = name.value.trim();
    if (!n) { msg.textContent = 'Pon nombre a la plantilla.'; return false; }
    const old = templates().find(p => p.name.toLowerCase() === n.toLowerCase());
    saveTemplate({ ...t, id: old?.id || null, name: n });
    toast(`Plantilla «${n}» guardada. La verás en Nuevo usuario.`, { action: { label: 'Usarla ahora', fn: () => newUser({ ...t, name: n }) } });
  });
}

function refresh(kind) {
  const ls = S.lists[kind];
  if (ls?.result) runQuery(kind);
}

export function createButton(kind) {
  if (kind === 'user') return h('button', { class: 'btn pri', onclick: () => newUser() }, icon('user', 14), 'Nuevo usuario');
  if (kind === 'computer') return h('button', { class: 'btn pri', onclick: newComputer }, icon('computer', 14), 'Nuevo equipo');
  return null;
}
