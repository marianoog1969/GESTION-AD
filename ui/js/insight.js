// Cambios recientes en AD, contraseñas que caducan, origen de los bloqueos, acceso efectivo y hoja de entrega.
import { call } from './api.js';
import { h, icon, spinner, fmtDate, toast, errText, chip, initials } from './dom.js';
import { S, changed } from './state.js';
import { openDetail } from './detail.js';
import { prefs } from './prefs.js';
import { afterExport } from './table.js';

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
/** Olvida lo recibido para que la próxima vez se pida de nuevo (botón Actualizar de Inicio). */
export function forgetInsight() { for (const k of Object.keys(memo)) delete memo[k]; }
/** Valor ya recibido (para dibujarlo sin esperar). */
const ready = (cmd, args = {}) => { const m = memo[cmd + JSON.stringify(args)]; return m && 'val' in m ? m.val : undefined; };

// ---------------------------------------------------------------- Qué ha cambiado hoy
/** `initial`: la lista de la última vez, para enseñarla mientras llega la nueva; `onData` recibe la nueva. */
export function changesCard(initial, onData) {
  const box = h('div', { class: 'card' },
    h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', null, 'Cambios en AD · últimas 24 h'),
      h('span', { class: 'small muted', style: { fontWeight: 400 } }, 'en tu ámbito, desde esta consola o desde fuera')),
    h('div', { class: 'empty small' }, spinner()));
  const fill = list => {
    if (!list.length) { box.lastChild.replaceWith(h('div', { class: 'empty small', style: { padding: '22px' } }, 'Nada ha cambiado en tu ámbito en las últimas 24 horas.')); return; }
    box.lastChild.replaceWith(h('div', { class: 'chg' }, list.slice(0, 12).map(c => h('div', { class: 'chg-i', onclick: () => openDetail(c.dn) },
      h('span', { class: 'chg-ic' }, icon(KIND_IC[c.kind] || 'cube', 14)),
      h('div', { class: 'grow', style: { minWidth: 0 } },
        h('div', { class: 'row', style: { gap: '8px' } }, h('b', null, c.name), h('span', { class: 'small muted' }, c.attrs.map(attrText).join(' · '))),
        h('div', { class: 'small muted' }, `${c.by ? `${c.by} desde Consola AD` : 'Fuera de esta consola'}${c.dc ? ` · originado en ${c.dc}` : ''}`)),
      h('span', { class: 'small muted', style: { whiteSpace: 'nowrap' } }, ago(c.at))))));
  };
  const v = ready('recent_changes');
  if (v) fill(v);
  else {
    if (initial?.length) { fill(initial); box.firstChild.lastChild.prepend(spinner(), ' actualizando · '); }
    const k = 'recent_changes{}', fresh = !memo[k] || Date.now() - memo[k].at >= 60000;
    const p = cached('recent_changes');
    if (fresh && onData) p.then(onData, () => {});
    if (!initial?.length) p.catch(e => box.lastChild.replaceWith(h('div', { class: 'err' }, errText(e))));
  }
  return box;
}

// ---------------------------------------------------------------- Contraseñas que caducan pronto
/** `list`: la lista ya calculada por Inicio (o la de la última vez); null si aún no hay ninguna. */
export function expiringCard(list, refreshing, error) {
  const box = h('div', { class: 'card' }, h('h3', null, 'Contraseñas que caducan en 14 días'),
    error && !list ? h('div', { class: 'err' }, error) : h('div', { class: 'empty small' }, spinner()));
  const fill = list => {
    const days = Array.from({ length: 15 }, (_, i) => list.filter(x => Math.max(0, Math.min(x.days, 14)) === i).length);
    const max = Math.max(1, ...days);
    const bars = h('div', { class: 'exp-bars', title: 'Cuántas caducan cada día' }, days.map((n, i) => h('div', { class: 'exp-b' + (i < 3 ? ' hot' : '') },
      h('span', { style: { height: `${Math.max(n ? 12 : 3, n * 100 / max)}%` } }), h('i', null, i === 0 ? 'hoy' : i % 7 === 0 ? `+${i}` : ''))));
    const copy = () => {
      const txt = list.map(x => `${x.name} <${x.mail}> · ${x.days > 0 ? `caduca el ${fmtDate(new Date(x.expires)).split(',')[0]}` : 'caducada'}`).join('\n');
      navigator.clipboard?.writeText(txt).catch(() => {});
      toast(`Copiada la lista de ${list.length} usuarios con su correo, para avisarles`);
    };
    if (!list.length) { box.replaceChildren(h('h3', null, 'Contraseñas que caducan en 14 días'), h('div', { class: 'empty small', style: { padding: '22px' } }, 'Ninguna en los próximos 14 días. ✓')); return; }
    box.replaceChildren(
      h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, `Contraseñas que caducan en 14 días (${list.length})`,
        h('button', { class: 'btn sm', onclick: copy }, icon('copy', 13), 'Copiar lista para avisar')),
      bars,
      h('div', { class: 'mini' }, list.slice(0, 8).map(x => h('div', null,
        h('a', { class: 'grow', onclick: () => openDetail(x.dn) }, x.name),
        h('span', { class: 'small muted mono' }, x.sam),
        x.days > 0 ? chip(x.days === 1 ? 'mañana' : `en ${x.days} días`, x.days <= 3 ? 'warn' : 'neu') : chip(x.days === 0 ? 'caduca hoy' : 'caducada', 'bad')))));
  };
  if (list) {
    fill(list);
    if (refreshing && !error) box.firstChild.append(h('span', { class: 'small muted', style: { fontWeight: 400 } }, spinner(), ' actualizando'));
  }
  return box;
}

// ---------------------------------------------------------------- Origen de un bloqueo
export function lockoutSource(o) {
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) ov.remove(); } });
  const body = h('div', { class: 'empty' }, spinner(), ' Leyendo el registro de seguridad del controlador principal (PDC)…');
  ov.append(h('div', { class: 'card modal', role: 'dialog', style: { width: '680px' } },
    h('h3', null, `¿Desde dónde se bloquea ${o.name}?`), body,
    h('div', { class: 'row', style: { justifyContent: 'flex-end', padding: '0 16px 16px' } }, h('button', { class: 'btn', onclick: () => ov.remove() }, 'Cerrar'))));
  document.getElementById('app').append(ov);
  call('lockout_source', { dn: o.dn }).then(r => {
    const th = l => h('th', { scope: 'col', style: { cursor: 'default' } }, l);
    const hint = r.probable
      ? h('div', { class: 'lk-hint' }, icon('alert', 16), h('div', null, h('b', null, `Origen probable: ${r.probable}`),
        h('div', { class: 'small' }, `Los bloqueos de ${r.account} salen de ${r.probable}. Suele ser una contraseña antigua guardada en ese equipo: una unidad de red, Outlook o el correo del móvil, una tarea programada, un servicio o una sesión que se quedó abierta.`)))
      : h('div', { class: 'lk-hint' }, icon('alert', 16), h('div', null, h('b', null, 'No se ha encontrado el equipo de origen'),
        h('div', { class: 'small' }, r.eventsError ? `No se pudo leer el registro de seguridad${r.pdc ? ` de ${r.pdc}` : ''}: ${r.eventsError}. Mira los intentos fallidos por controlador.` : 'No hay eventos 4740 de esta cuenta en los últimos 7 días en el PDC.')));
    body.replaceWith(h('div', { style: { padding: '0 16px', display: 'flex', flexDirection: 'column', gap: '14px' } },
      hint,
      r.events.length ? h('div', null, h('div', { class: 'small muted', style: { marginBottom: '6px' } }, `Eventos 4740 (cuenta bloqueada) en ${r.pdc}, últimos 7 días`),
        h('div', { style: { maxHeight: '200px', overflow: 'auto' } }, h('table', { class: 't' }, h('thead', null, h('tr', null, th('Cuándo'), th('Equipo de origen'), th('Controlador'))),
          h('tbody', null, r.events.slice(0, 50).map(e => h('tr', null, h('td', null, `${fmtDate(new Date(e.at))} · ${ago(e.at)}`), h('td', { class: 'mono' }, h('b', null, e.caller || '—')), h('td', null, e.dc))))))) : null,
      h('div', null, h('div', { class: 'small muted', style: { marginBottom: '6px' } }, 'Intentos fallidos en cada controlador (no se replican: cada DC cuenta los suyos)'),
        h('table', { class: 't' }, h('thead', null, h('tr', null, th('Controlador'), th('Fallos'), th('Último fallo'), th('Bloqueada en este DC'))),
          h('tbody', null, r.failures.map(f => h('tr', null, h('td', null, f.dc),
            f.error ? h('td', { colspan: 3, class: 'small muted' }, f.error) : null,
            f.error ? null : h('td', null, f.badPwdCount ? chip(String(f.badPwdCount), f.badPwdCount >= 3 ? 'bad' : 'warn') : chip('0', 'ok')),
            f.error ? null : h('td', null, f.lastBad ? `${fmtDate(new Date(f.lastBad))} · ${ago(f.lastBad)}` : '—'),
            f.error ? null : h('td', null, f.lockedAt ? ago(f.lockedAt) : '—'))))))));
  }).catch(e => body.replaceWith(h('div', { class: 'err', style: { margin: '0 16px' } }, errText(e))));
}

// ---------------------------------------------------------------- Por qué tiene acceso
export function accessTab(o) {
  const box = h('div', { class: 'card' }, h('div', { class: 'empty' }, spinner(), ' Resolviendo grupos anidados…'));
  call('effective_access', { dn: o.dn }).then(r => {
    const q = h('input', { class: 'input', placeholder: 'Buscar un grupo o recurso: «nóminas», «Compras», «VPN»…', style: { width: '100%' } });
    const node = (g, depth) => h('li', { class: 'acc-n', 'data-text': `${g.name} ${g.note || ''}`.toLowerCase() },
      h('div', { class: 'acc-row', style: { paddingLeft: `${depth * 22}px` } },
        depth ? h('span', { class: 'acc-el' }, '└') : null,
        icon('group', 14), h('a', { onclick: () => openDetail(g.dn), title: g.dn }, h('b', null, g.name)), g.direct ? chip('directo', 'ok') : chip('heredado', 'neu'),
        g.cycle ? chip('anidamiento circular', 'warn') : null,
        g.note ? h('span', { class: 'small muted' }, `→ ${g.note}`) : null),
      g.children?.length ? h('ul', null, g.children.map(c => node(c, depth + 1))) : null);
    const tree = h('ul', { class: 'acc' }, r.groups.map(g => node(g, 0)),
      r.primary ? h('li', { class: 'acc-n', 'data-text': r.primary.toLowerCase() }, h('div', { class: 'acc-row' }, icon('group', 14), h('b', null, r.primary), chip('grupo principal', 'neu'))) : null);
    q.addEventListener('input', () => {
      const t = q.value.trim().toLowerCase();
      for (const li of tree.querySelectorAll('.acc-n')) li.classList.toggle('hit', !!t && li.dataset.text.includes(t));
      tree.classList.toggle('searching', !!t);
    });
    box.replaceChildren(
      h('div', { style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('div', { class: 'row' }, h('b', { class: 'grow' }, `Acceso efectivo: ${r.total} grupos`), h('span', { class: 'small muted' }, 'Directos y heredados por anidamiento. A la derecha, la descripción de cada grupo.')),
        r.truncated ? h('div', { class: 'note' }, 'Hay demasiados grupos anidados: se muestran los 500 primeros.') : null,
        q, tree));
  }).catch(e => box.replaceChildren(h('div', { class: 'err' }, errText(e))));
  return box;
}

// ---------------------------------------------------------------- Hoja de entrega de cuenta
export function handoverSheet(o, password = '') {
  const P = prefs();
  const v = (label) => { for (const s of o.sections || []) for (const it of s.items) if (it.label === label) return it.value; return ''; };
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) ov.remove(); } });
  const sheet = h('div', { class: 'hs' },
    h('div', { class: 'hs-top' }, h('span', null, P.centre || 'CIS «Guillermo Miranda» — Murcia'), h('b', null, 'ENTREGA DE CREDENCIALES')),
    h('div', { class: 'hs-tit' }, h('span', { class: 'hs-bar' }), h('div', null, h('div', { class: 'hs-lab wide' }, 'CUENTA DE USUARIO'), h('h2', null, o.name))),
    h('div', { class: 'hs-grid' },
      ...[['Usuario', `CORP\\${v('Cuenta') || 'usuario'}`], ['Correo', v('Correo')], ['Departamento', v('Departamento')], ['Cargo', v('Cargo')]].flatMap(([k, x]) => [h('span', null, k), h('b', { class: 'mono' }, x || '—')])),
    h('div', { class: 'hs-pw' }, h('div', { class: 'hs-lab' }, 'Contraseña provisional'), password ? h('div', { class: 'mono' }, password) : h('div', { class: 'hs-blank' }), h('div', { class: 'small' }, 'Windows te pedirá cambiarla la primera vez que inicies sesión.')),
    h('ol', { class: 'hs-steps' }, h('li', null, 'Pulsa Ctrl+Alt+Supr e inicia sesión con tu usuario y la contraseña provisional.'), h('li', null, 'Escribe una contraseña nueva que solo conozcas tú.'), h('li', null, 'No la compartas ni la apuntes. Si la olvidas o se bloquea la cuenta, avisa a Informática.')),
    h('div', { class: 'hs-sign' }, h('div', null, h('span', null, 'Entrega'), h('i', null, S.domain?.identity || '')), h('div', null, h('span', null, 'Recibí'), h('i', null, o.name)), h('div', null, h('span', null, 'Fecha'), h('i', null, fmtDate().split(',')[0]))),
    h('div', { class: 'hs-foot' }, 'Documento con datos personales. Destrúyelo tras el primer inicio de sesión.'));
  ov.append(h('div', { class: 'card modal', role: 'dialog', style: { width: '760px' } },
    h('h3', null, 'Hoja de entrega de la cuenta'),
    h('div', { class: 'small muted', style: { padding: '0 16px 10px' } }, password ? 'Con la contraseña provisional que se acaba de generar. Se guarda en PDF para imprimir y firmar; la contraseña no queda en el registro.' : 'Sin contraseña: escríbela a mano en el recuadro. Al crear un usuario o restablecer la contraseña se ofrece con la provisional ya puesta.'),
    h('div', { style: { padding: '0 16px', maxHeight: '62vh', overflow: 'auto' } }, sheet),
    h('div', { class: 'row', style: { justifyContent: 'flex-end', padding: '14px 16px' } },
      h('button', { class: 'btn', onclick: () => ov.remove() }, 'Cerrar'),
      h('button', { class: 'btn pri', onclick: async () => {
        try {
          const sheet = { name: o.name, account: `${(S.domain?.identity || '').split('\\')[0] || ''}${v('Cuenta') ? '\\' + v('Cuenta') : ''}`, mail: v('Correo') || '', department: v('Departamento') || '', title: v('Cargo') || '',
            password, centre: P.centre || null, givenBy: S.domain?.identity || '', date: fmtDate().split(',')[0] };
          const path = await call('handover_pdf', { dn: o.dn, sheet });
          if (path) { ov.remove(); afterExport(path); }
        } catch (e) { toast(errText(e), true); }
      } }, icon('download', 14), 'Guardar PDF'))));
  document.getElementById('app').append(ov);
}
