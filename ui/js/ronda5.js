// Ronda 5 de propuestas (prototipos en modo demostración).
import { call } from './api.js';
import { h, icon, spinner, fmtDate, toast, errText, chip, initials } from './dom.js';
import { S, changed } from './state.js';
import { openDetail } from './detail.js';
import { prefs } from './prefs.js';

const ago = d => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`;
};
const KIND_IC = { user: 'user', computer: 'computer', group: 'group', ou: 'ou' };
const ATTR = {
  lockoutTime: 'bloqueo', badPwdCount: 'intentos fallidos', department: 'departamento', userAccountControl: 'estado (habilitada/deshabilitada)',
  pwdLastSet: 'contraseña', 'msLAPS-PasswordExpirationTime': 'caducidad LAPS', 'msLAPS-EncryptedPassword': 'contraseña LAPS',
  operatingSystemVersion: 'versión de Windows', telephoneNumber: 'teléfono', mobile: 'móvil',
};
const attrText = a => ATTR[a] || a;

/** Pide los datos una vez por minuto: Inicio se redibuja a menudo y no debe repetir la consulta cada vez. */
const memo = {};
function cached(cmd, args = {}) {
  const k = cmd + JSON.stringify(args);
  const m = memo[k];
  if (m && Date.now() - m.at < 60000) return m.p;
  const p = call(cmd, args).then(v => { memo[k].val = v; changed(); return v; });
  memo[k] = { at: Date.now(), p };
  return p;
}
/** Valor ya recibido (para dibujarlo sin esperar). */
const ready = (cmd, args = {}) => { const m = memo[cmd + JSON.stringify(args)]; return m && 'val' in m ? m.val : undefined; };

// ---------------------------------------------------------------- 1. Qué ha cambiado hoy
export function changesCard() {
  const box = h('div', { class: 'card' },
    h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', null, 'Cambios en AD · últimas 24 h'),
      h('span', { class: 'small muted', style: { fontWeight: 400 } }, 'en tu ámbito, hechos por cualquiera')),
    h('div', { class: 'empty small' }, spinner()));
  const fill = list => {
    box.lastChild.replaceWith(h('div', { class: 'chg' }, list.map(c => h('div', { class: 'chg-i', onclick: () => openDetail(c.dn) },
      h('span', { class: 'chg-ic' }, icon(KIND_IC[c.kind] || 'cube', 14)),
      h('div', { class: 'grow', style: { minWidth: 0 } },
        h('div', { class: 'row', style: { gap: '8px' } }, h('b', null, c.name), h('span', { class: 'small muted' }, c.attrs.map(attrText).join(' · '))),
        h('div', { class: 'small muted' }, `${c.by} · en ${c.dc}`)),
      h('span', { class: 'small muted', style: { whiteSpace: 'nowrap' } }, ago(c.at))))));
  };
  const v = ready('recent_changes');
  if (v) fill(v); else cached('recent_changes').catch(e => box.lastChild.replaceWith(h('div', { class: 'err' }, errText(e))));
  return box;
}

// ---------------------------------------------------------------- 4. Contraseñas que caducan pronto
export function expiringCard() {
  const box = h('div', { class: 'card' }, h('h3', null, 'Contraseñas que caducan en 14 días'), h('div', { class: 'empty small' }, spinner()));
  const fill = list => {
    const days = Array.from({ length: 15 }, (_, i) => list.filter(x => Math.min(x.days, 14) === i).length);
    const max = Math.max(1, ...days);
    const bars = h('div', { class: 'exp-bars', title: 'Cuántas caducan cada día' }, days.map((n, i) => h('div', { class: 'exp-b' + (i < 3 ? ' hot' : '') },
      h('span', { style: { height: `${Math.max(n ? 12 : 3, n * 100 / max)}%` } }), h('i', null, i === 0 ? 'hoy' : i % 7 === 0 ? `+${i}` : ''))));
    const copy = () => {
      const txt = list.map(x => `${x.name} <${x.mail}> · ${x.days ? `caduca el ${fmtDate(new Date(x.expires)).split(',')[0]}` : 'caducada'}`).join('\n');
      navigator.clipboard?.writeText(txt).catch(() => {});
      toast(`Copiada la lista de ${list.length} usuarios con su correo, para avisarles`);
    };
    box.replaceChildren(
      h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, `Contraseñas que caducan en 14 días (${list.length})`,
        h('button', { class: 'btn sm', onclick: copy }, icon('copy', 13), 'Copiar lista para avisar')),
      bars,
      h('div', { class: 'mini' }, list.slice(0, 6).map(x => h('div', null,
        h('a', { class: 'grow', onclick: () => openDetail(x.dn) }, x.name),
        h('span', { class: 'small muted mono' }, x.sam),
        x.days ? chip(x.days === 1 ? 'mañana' : `en ${x.days} días`, x.days <= 3 ? 'warn' : 'neu') : chip('caducada', 'bad')))));
  };
  const v = ready('pwd_expiring');
  if (v) fill(v); else cached('pwd_expiring');
  return box;
}

// ---------------------------------------------------------------- 2. Origen de un bloqueo
export function lockoutSource(o) {
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) ov.remove(); } });
  const body = h('div', { class: 'empty' }, spinner(), ' Leyendo el registro de seguridad del controlador principal (PDC)…');
  ov.append(h('div', { class: 'card modal', role: 'dialog', style: { width: '680px' } },
    h('h3', null, `¿Desde dónde se bloquea ${o.name}?`), body,
    h('div', { class: 'row', style: { justifyContent: 'flex-end', padding: '0 16px 16px' } }, h('button', { class: 'btn', onclick: () => ov.remove() }, 'Cerrar'))));
  document.getElementById('app').append(ov);
  call('lockout_source', { dn: o.dn }).then(r => {
    const th = l => h('th', { scope: 'col', style: { cursor: 'default' } }, l);
    body.replaceWith(h('div', { style: { padding: '0 16px', display: 'flex', flexDirection: 'column', gap: '14px' } },
      h('div', { class: 'lk-hint' }, icon('alert', 16), h('div', null, h('b', null, 'Origen probable: PC-NOR-007'), h('div', { class: 'small' }, r.hint))),
      h('div', null, h('div', { class: 'small muted', style: { marginBottom: '6px' } }, `Eventos 4740 (cuenta bloqueada) en ${r.pdc}`),
        h('table', { class: 't' }, h('thead', null, h('tr', null, th('Cuándo'), th('Equipo de origen'), th('Controlador'))),
          h('tbody', null, r.events.map(e => h('tr', null, h('td', null, `${fmtDate(new Date(e.at))} · ${ago(e.at)}`), h('td', { class: 'mono' }, h('b', null, e.caller)), h('td', null, e.dc)))))),
      h('div', null, h('div', { class: 'small muted', style: { marginBottom: '6px' } }, 'Intentos fallidos en cada controlador'),
        h('table', { class: 't' }, h('thead', null, h('tr', null, th('Controlador'), th('Fallos'), th('Último fallo'), th('Desde'))),
          h('tbody', null, r.failures.map(f => h('tr', null, h('td', null, f.dc), h('td', null, f.badPwdCount ? chip(String(f.badPwdCount), f.badPwdCount >= 5 ? 'bad' : 'warn') : chip('0', 'ok')),
            h('td', null, f.lastBad ? ago(f.lastBad) : '—'), h('td', { class: 'mono' }, f.from || '—'))))))));
  });
}

// ---------------------------------------------------------------- 3. Por qué tiene acceso
export function accessTab(o) {
  const box = h('div', { class: 'card' }, h('div', { class: 'empty' }, spinner(), ' Resolviendo grupos anidados…'));
  call('effective_access', { dn: o.dn }).then(r => {
    const q = h('input', { class: 'input', placeholder: 'Buscar un grupo o recurso: «nóminas», «Compras», «VPN»…', style: { width: '100%' } });
    const node = (g, depth) => h('li', { class: 'acc-n', 'data-text': `${g.name} ${g.note || ''}`.toLowerCase() },
      h('div', { class: 'acc-row', style: { paddingLeft: `${depth * 22}px` } },
        depth ? h('span', { class: 'acc-el' }, '└') : null,
        icon('group', 14), h('b', null, g.name), g.direct ? chip('directo', 'ok') : chip('heredado', 'neu'),
        g.note ? h('span', { class: 'small muted' }, `→ ${g.note}`) : null),
      g.children?.length ? h('ul', null, g.children.map(c => node(c, depth + 1))) : null);
    const tree = h('ul', { class: 'acc' }, r.groups.map(g => node(g, 0)),
      h('li', { class: 'acc-n', 'data-text': 'domain users' }, h('div', { class: 'acc-row' }, icon('group', 14), h('b', null, r.primary), chip('grupo principal', 'neu'))));
    q.addEventListener('input', () => {
      const t = q.value.trim().toLowerCase();
      for (const li of tree.querySelectorAll('.acc-n')) li.classList.toggle('hit', !!t && li.dataset.text.includes(t));
      tree.classList.toggle('searching', !!t);
    });
    box.replaceChildren(
      h('div', { style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('div', { class: 'row' }, h('b', { class: 'grow' }, `Acceso efectivo: ${r.total} grupos`), h('span', { class: 'small muted' }, 'Directos y heredados por anidamiento, con lo que da cada uno (descripción del grupo).')),
        q, tree));
    q.value = 'vpn'; q.dispatchEvent(new Event('input'));
  });
  return box;
}

// ---------------------------------------------------------------- 5. Hoja de entrega de cuenta
export function handoverSheet(o, password = 'Ve7#kQ2m-Lp9x') {
  const P = prefs();
  const v = (label) => { for (const s of o.sections || []) for (const it of s.items) if (it.label === label) return it.value; return ''; };
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) ov.remove(); } });
  const sheet = h('div', { class: 'hs' },
    h('div', { class: 'hs-top' }, h('span', null, P.centre || 'CIS «Guillermo Miranda» — Murcia'), h('b', null, 'ENTREGA DE CREDENCIALES')),
    h('div', { class: 'hs-tit' }, h('span', { class: 'hs-bar' }), h('div', null, h('div', { class: 'hs-lab wide' }, 'CUENTA DE USUARIO'), h('h2', null, o.name))),
    h('div', { class: 'hs-grid' },
      ...[['Usuario', `CORP\\${v('Cuenta') || 'usuario'}`], ['Correo', v('Correo')], ['Departamento', v('Departamento')], ['Cargo', v('Cargo')]].flatMap(([k, x]) => [h('span', null, k), h('b', { class: 'mono' }, x || '—')])),
    h('div', { class: 'hs-pw' }, h('div', { class: 'hs-lab' }, 'Contraseña provisional'), h('div', { class: 'mono' }, password), h('div', { class: 'small' }, 'Windows te pedirá cambiarla al iniciar sesión. Debe tener 12 caracteres o más, con mayúsculas, minúsculas y números.')),
    h('ol', { class: 'hs-steps' }, h('li', null, 'Pulsa Ctrl+Alt+Supr e inicia sesión con tu usuario y la contraseña provisional.'), h('li', null, 'Escribe una contraseña nueva que solo conozcas tú.'), h('li', null, 'No la compartas ni la apuntes. Si la olvidas, acude a Informática.')),
    h('div', { class: 'hs-sign' }, h('div', null, h('span', null, 'Entrega'), h('i', null, S.domain?.identity || '')), h('div', null, h('span', null, 'Recibí'), h('i', null, o.name)), h('div', null, h('span', null, 'Fecha'), h('i', null, fmtDate().split(',')[0]))),
    h('div', { class: 'hs-foot' }, 'Documento con datos personales. Destrúyelo tras el primer inicio de sesión.'));
  ov.append(h('div', { class: 'card modal', role: 'dialog', style: { width: '760px' } },
    h('h3', null, 'Hoja de entrega de la cuenta'),
    h('div', { class: 'small muted', style: { padding: '0 16px 10px' } }, 'Se ofrece al crear un usuario o restablecer su contraseña. Sale en PDF con el estilo institucional, lista para imprimir y firmar. No queda guardada en ningún sitio.'),
    h('div', { style: { padding: '0 16px', maxHeight: '62vh', overflow: 'auto' } }, sheet),
    h('div', { class: 'row', style: { justifyContent: 'flex-end', padding: '14px 16px' } },
      h('button', { class: 'btn', onclick: () => ov.remove() }, 'Cerrar'),
      h('button', { class: 'btn pri', onclick: () => { toast('Hoja de entrega guardada en Descargas (demostración)'); ov.remove(); } }, icon('download', 14), 'Guardar PDF e imprimir'))));
  document.getElementById('app').append(ov);
}

// ---------------------------------------------------------------- 6. Informes con la consola cerrada
export function taskCard() {
  const S5 = (S.r5task ||= { on: false });
  const box = h('div', { class: 'card task5' });
  const draw = () => box.replaceChildren(
    h('span', { class: 'sched-ic' }, icon('clock', 16)),
    h('div', { class: 'grow' },
      h('b', null, 'Ejecutar aunque Consola AD esté cerrada'),
      h('div', { class: 'small muted' }, S5.on
        ? 'Tarea de Windows «Consola AD · Informes programados» con tu usuario, cada 15 minutos. Genera los informes pendientes sin abrir la ventana y sin pedir contraseña (usa tu sesión de Windows).'
        : 'Crea una tarea de Windows con tu usuario que genera los informes aunque la consola no esté abierta. Solo funciona con tu sesión iniciada en este equipo.')),
    S5.on ? chip('Tarea activa · última comprobación hace 6 min', 'ok') : null,
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: S5.on, onchange: e => { S5.on = e.target.checked; toast(S5.on ? 'Tarea de Windows creada (demostración)' : 'Tarea de Windows quitada'); draw(); } }), h('span')));
  draw();
  return box;
}
