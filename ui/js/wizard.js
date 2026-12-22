// Primer arranque: dominio detectado → OU que administras → prueba de conexión.
import { call } from './api.js';
import { h, icon, chip, toast, errText, spinner } from './dom.js';
import { S } from './state.js';

export function renderWizard({ onDone, onCancel, toggleTheme }) {
  const changing = !!S.cfg.managedOu;
  // Al cambiar de OU se muestran todas: puede que quieras una de solo lectura.
  const W = { domain: S.domain, domErr: null, ous: null, ouErr: null, sel: null, check: null, checkErr: null, onlyRw: !changing, q: '' };
  const step1 = h('section', { class: 'card step' });
  const step2 = h('section', { class: 'card step' });
  const step3 = h('section', { class: 'card step' });

  const num = (n, state) => h('span', { class: 'num ' + state }, state === 'done' ? '✓' : String(n));
  const title = (n, state, text) => h('div', { class: 'row', style: { gap: '10px' } }, num(n, state), h('h2', { style: { fontSize: '17px' } }, text));
  const kv = rows => h('div', { class: 'checks' }, rows.filter(r => r[1]).map(([k, v, mono]) =>
    h('div', { style: { justifyContent: 'space-between' } }, h('span', { class: 'muted' }, k), h('span', { class: mono ? 'mono' : null }, v))));

  // ---------------------------------------------------------- paso 1
  function draw1() {
    const d = W.domain;
    step1.replaceChildren(title(1, d ? 'done' : 'cur', '1. Dominio detectado'));
    if (d) {
      step1.append(
        h('p', { class: 'small muted', style: { margin: 0 } }, 'Tomado de tu sesión de Windows. No hace falta escribir servidor ni contraseña: se usa tu credencial Kerberos.'),
        kv([['Dominio', d.locator.dnsDomain, true], ['Nombre NetBIOS', d.netbios, true], ['Controlador', d.server, true],
          ['Sitio de AD', d.locator.dcSite], ['Tu cuenta', d.identity, true], ['Ubicación de tu cuenta', d.userDn ? d.userDn.split(',').slice(1).filter(x => !/^DC=/i.test(x)).map(x => x.split('=')[1]).reverse().join(' › ') : null],
          ['Canal', d.channel]]),
        h('div', { class: 'row small muted' }, icon('lock', 14), 'Si cambias de dominio, cierra sesión en Windows.'));
    } else if (W.domErr) {
      const srv = h('input', { class: 'input', placeholder: 'dc01.corp.local', value: S.cfg.serverOverride || '', style: { width: '220px' }, 'aria-label': 'Controlador de dominio' });
      const ldaps = h('input', { type: 'checkbox', checked: S.cfg.useLdaps });
      step1.append(h('div', { class: 'err' }, W.domErr),
        h('div', { class: 'small muted' }, 'Puedes indicar un controlador a mano:'),
        h('div', { class: 'row' }, srv, h('label', { class: 'check' }, ldaps, 'LDAPS (636)')),
        h('div', null, h('button', { class: 'btn pri', onclick: async () => {
          S.cfg = await call('update_settings', { s: { serverOverride: srv.value, useLdaps: ldaps.checked } });
          connect(true);
        } }, 'Reintentar')));
    } else {
      step1.append(h('div', { class: 'empty' }, spinner(), ' Localizando el dominio y autenticando con Kerberos…'));
    }
  }

  async function connect(force) {
    W.domErr = null; W.domain = null; draw1();
    try {
      W.domain = await call('connect', { force: !!force });
      S.domain = W.domain;
      draw1(); loadOus();
    } catch (e) { W.domErr = errText(e); draw1(); }
  }

  // ---------------------------------------------------------- paso 2
  async function loadOus() {
    W.ous = null; W.ouErr = null; draw2();
    try {
      W.ous = await call('list_ous');
      if (!W.ous.some(o => o.writable)) W.onlyRw = false;
      const cur = S.cfg.managedOu && W.ous.find(o => o.dn.toLowerCase() === S.cfg.managedOu.toLowerCase());
      if (cur) pick(cur);
    } catch (e) { W.ouErr = errText(e); }
    draw2();
  }

  function pick(ou) {
    W.sel = ou; draw2(); runCheck();
  }

  function draw2() {
    step2.replaceChildren(title(2, W.sel ? 'done' : (W.domain ? 'cur' : ''), '2. ¿Qué OU administras?'));
    if (!W.domain) { step2.append(h('div', { class: 'small muted' }, 'Primero hay que conectar con el dominio.')); return; }
    if (W.ouErr) { step2.append(h('div', { class: 'err' }, W.ouErr), h('button', { class: 'btn', onclick: loadOus }, 'Reintentar')); return; }
    if (!W.ous) { step2.append(h('div', { class: 'empty' }, spinner(), ' Leyendo las OUs y tus permisos…')); return; }
    const rw = W.ous.filter(o => o.writable).length;
    step2.append(h('p', { class: 'small muted', style: { margin: 0 } },
      rw ? `Tu cuenta tiene permisos delegados en ${rw} OU${rw === 1 ? '' : 's'}. Elige la que administras; el resto del dominio se podrá consultar en solo lectura.`
         : 'No se han detectado permisos de escritura en ninguna OU. Puedes elegir una igualmente: la consola funcionará en solo lectura.'));
    const q = h('input', { class: 'input grow', placeholder: 'Filtrar OUs…', value: W.q, 'aria-label': 'Filtrar OUs' });
    const only = h('input', { type: 'checkbox', checked: W.onlyRw });
    const tree = h('div', { class: 'tree' });
    const drawTree = () => {
      const s = W.q.toLowerCase();
      const list = W.ous.filter(o => (!W.onlyRw || o.writable) && (!s || o.path.toLowerCase().includes(s)));
      const minDepth = Math.min(...list.map(o => o.depth), 99);
      tree.replaceChildren(...(list.length ? list.slice(0, 600).map(o => h('button', {
        class: W.sel?.dn === o.dn ? 'on' : '', title: o.dn, onclick: () => pick(o),
        style: { paddingLeft: `${10 + (W.onlyRw || s ? 0 : (o.depth - minDepth) * 18)}px` },
      }, icon('ou', 15, 1.8), h('span', { class: 'grow' }, W.onlyRw || s ? o.path : o.name),
        o.hasMe ? chip('tu cuenta', 'neu') : null,
        chip(o.writable ? 'Escritura' : 'Lectura', o.writable ? 'ok' : 'neu'))) : [h('div', { class: 'empty small' }, 'Ninguna OU coincide.')]));
    };
    q.addEventListener('input', () => { W.q = q.value; drawTree(); });
    only.addEventListener('change', () => { W.onlyRw = only.checked; drawTree(); });
    drawTree();
    const manual = h('input', { class: 'input grow mono', placeholder: 'OU=Sede Norte,DC=corp,DC=local', 'aria-label': 'DN de la OU' });
    step2.append(h('div', { class: 'row' }, q, h('label', { class: 'check small' }, only, 'Solo con escritura')), tree,
      h('details', null, h('summary', { class: 'small muted', style: { cursor: 'pointer' } }, 'O escribe el DN de la OU'),
        h('div', { class: 'row', style: { marginTop: '8px' } }, manual, h('button', { class: 'btn sm', onclick: () => {
          const dn = manual.value.trim();
          if (!dn) return;
          const known = W.ous.find(o => o.dn.toLowerCase() === dn.toLowerCase());
          pick(known || { dn, name: dn.split(',')[0].split('=')[1] || dn, path: dn, writable: false });
        } }, 'Usar'))),
      W.sel ? h('div', { class: 'note' }, 'Seleccionada: ', h('b', null, W.sel.path), h('br'), h('span', { class: 'small muted' }, 'El resto del dominio se podrá consultar en solo lectura.')) : '');
  }

  // ---------------------------------------------------------- paso 3
  async function runCheck() {
    W.check = null; W.checkErr = null; draw3();
    try { W.check = await call('check_ou', { dn: W.sel.dn }); } catch (e) { W.checkErr = errText(e); }
    draw3();
  }

  function draw3() {
    step3.replaceChildren(title(3, W.check ? 'done' : (W.sel ? 'cur' : ''), '3. Prueba de conexión'));
    if (!W.sel) { step3.append(h('div', { class: 'small muted' }, 'Elige una OU para comprobar qué puedes hacer en ella.')); return; }
    if (W.checkErr) {
      step3.append(h('div', { class: 'err' }, W.checkErr),
        h('div', { class: 'small muted' }, 'La prueba no es obligatoria: puedes usar la OU igualmente y la consola mostrará lo que tu cuenta pueda leer.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: runCheck }, 'Probar de nuevo'), useBtn('Usar esta OU igualmente')));
      return;
    }
    if (!W.check) { step3.append(h('div', { class: 'empty' }, spinner(), ' Comprobando la OU…')); return; }
    const c = W.check, d = W.domain;
    const line = (tone, label, text, detail) => h('div', null, chip(label, tone), h('span', { class: 'grow' }, text), h('span', { class: 'muted small' }, detail));
    const can = (b, t) => line(b ? 'ok' : 'neu', b ? 'Sí' : 'No', t, '');
    const creates = c.createClasses.filter(x => ['user', 'computer', 'group', 'organizationalUnit', 'contact'].includes(x));
    step3.append(h('div', { class: 'checks' },
      line('ok', 'OK', d.channel.includes('sellado') ? 'LDAP sellado con Kerberos' : d.channel, `${(d.server || '').split('.')[0].toUpperCase()} · ${d.connectMs} ms`),
      line('ok', 'OK', 'Lectura de la OU elegida', `${c.users} usuarios · ${c.computers} equipos · ${c.groups} grupos`),
      line(c.userWritable.length ? 'ok' : 'warn', c.userWritable.length ? 'OK' : 'Aviso', 'Permisos de escritura en usuarios', c.userWritable.length ? `${c.userWritable.length} atributos` : (c.users ? 'solo lectura' : 'sin usuarios para probar')),
      line(c.computerWritable.length ? 'ok' : 'neu', c.computerWritable.length ? 'OK' : '—', 'Permisos de escritura en equipos', c.computerWritable.length ? `${c.computerWritable.length} atributos` : (c.computers ? 'solo lectura' : 'sin equipos para probar')),
      can(c.canUnlock, 'Desbloquear cuentas'),
      can(c.canResetPassword, 'Forzar cambio de contraseña'),
      can(c.canEnableDisable, 'Habilitar / deshabilitar'),
      line(creates.length ? 'ok' : 'neu', creates.length ? 'Sí' : 'No', 'Crear objetos', creates.join(', ')),
      line(c.domainControllers.length ? 'ok' : 'warn', c.domainControllers.length ? 'OK' : 'Aviso', 'Controladores para último inicio real', `${c.domainControllers.length} encontrados`)),
      h('div', { class: 'small muted' }, 'LAPS y BitLocker se comprobarán aquí cuando lleguen en la siguiente fase.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: runCheck }, 'Probar de nuevo'),
        useBtn(changing ? 'Cambiar a esta OU' : 'Abrir la consola')));
  }

  function useBtn(text) {
    return h('button', { class: 'btn pri grow', style: { justifyContent: 'center' }, onclick: async () => {
      try {
        S.cfg = await call('set_managed_ou', { dn: W.sel.dn, label: W.sel.name });
        onDone(W.check);
      } catch (e) { toast(errText(e), true); }
    } }, text);
  }

  draw1(); draw2(); draw3();
  if (W.domain) loadOus(); else connect(false);

  return h('div', { class: 'wizard' },
    h('div', { class: 'row', style: { gap: '16px' } },
      h('div', { class: 'logo', style: { width: '44px', height: '44px', borderRadius: '12px' } }, (() => { const s = icon('cube', 22); s.setAttribute('stroke', '#fff'); return s; })()),
      h('div', { class: 'grow' },
        h('h1', { style: { fontSize: '26px' } }, changing ? 'Cambiar de OU' : 'Bienvenido a Consola AD'),
        h('div', { class: 'muted' }, changing ? `Ahora administras ${S.cfg.managedOuLabel || S.cfg.managedOu}. Elige otra; las que uses quedan en el menú «Administras» de la barra lateral para volver con un clic.` : 'Configuración inicial: solo se hace una vez. Puedes cambiar de OU cuando quieras desde la barra lateral.')),
      changing ? h('button', { class: 'btn', onclick: () => (onCancel || onDone)() }, 'Cancelar') : null,
      h('button', { class: 'btn', onclick: () => { toggleTheme(); } }, 'Tema')),
    h('div', { class: 'steps' }, step1, step2, step3));
}
