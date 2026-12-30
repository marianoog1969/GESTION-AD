// Cambios recientes en AD, contraseñas que caducan, origen de los bloqueos, acceso efectivo y hoja de entrega.
import { call } from './api.js';
import { h, icon, spinner, fmtDate, toast, errText, chip, initials } from './dom.js';
import { S, changed } from './state.js';
import { openDetail } from './detail.js';
import { prefs } from './prefs.js';
import { afterExport } from './table.js';
import { pcLink, logHelp } from './lockouts.js';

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
    h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', null, 'Cambios en AD en las últimas 24 horas'),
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

// ---------------------------------------------------------------- Inicios erróneos y origen de un bloqueo
export function lockoutSource(o) {
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape' && ov.isConnected) { e.preventDefault(); e.stopPropagation(); close(); } };
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov || e.target.closest('.pclink')) close(); } });
  const body = h('div', { class: 'empty' }, spinner(), ' Preguntando a los controladores y leyendo sus registros de seguridad…');
  ov.append(h('div', { class: 'card modal', role: 'dialog', 'aria-label': `Inicios erróneos de ${o.name}`, style: { width: '760px' } },
    h('h3', null, `Inicios erróneos y bloqueos de ${o.name}`), body,
    h('div', { class: 'row', style: { justifyContent: 'flex-end', padding: '0 16px 16px' } }, h('button', { class: 'btn', onclick: close }, 'Cerrar'))));
  document.addEventListener('keydown', onKey, true);
  document.getElementById('app').append(ov);
  const th = l => h('th', { scope: 'col', style: { cursor: 'default' } }, l);
  const when = d => `${fmtDate(new Date(d))} · ${ago(d)}`;
  const from = a => a.from ? pcLink(a.from) : a.ip ? h('span', { class: 'mono' }, a.ip) : '—';
  const block = (title, ...kids) => h('div', null, h('div', { class: 'small muted', style: { marginBottom: '6px' } }, title), ...kids);
  const table = (heads, rows) => h('div', { style: { maxHeight: '210px', overflow: 'auto' } }, h('table', { class: 't' }, h('thead', null, h('tr', null, heads.map(th))), h('tbody', null, rows)));
  const attemptRows = list => list.slice(0, 100).map(a => h('tr', { style: { cursor: 'default' } }, h('td', null, when(a.at)), h('td', null, from(a)), h('td', null, a.via), h('td', null, a.reason), h('td', null, a.dc)));
  const ATT = ['Cuándo', 'Desde', 'Tipo', 'Motivo', 'Anotado en'];

  /** Plan B sin acceso a los controladores: mirar en los equipos donde se ha visto al usuario. */
  const hostSearch = () => {
    const out = h('div');
    const btn = h('button', { class: 'btn sm', onclick: async () => {
      btn.disabled = true; out.replaceChildren(h('div', { class: 'small muted' }, spinner(), ' Leyendo el registro de cada equipo…'));
      try {
        const r = await call('failures_on_seen', { dn: o.dn });
        const hits = r.flatMap(x => x.failures.map(f => ({ ...f, from: f.from || x.name })));
        const bad = r.filter(x => x.error);
        out.replaceChildren(...[
          !r.length ? h('div', { class: 'small muted' }, 'El historial de sesiones no tiene ningún equipo de este usuario. Usa antes «Sesiones abiertas» para llenarlo.') : null,
          hits.length ? table(ATT, attemptRows(hits.sort((a, b) => (a.at < b.at ? 1 : -1)))) : r.length > bad.length ? h('div', { class: 'small muted' }, `Sin inicios erróneos en ${r.filter(x => !x.error).map(x => x.name).join(', ')}.`) : null,
          bad.length ? h('div', { class: 'small muted' }, `No se pudo leer: ${bad.map(x => `${x.name} (${x.error})`).join(' · ')}`) : null].filter(Boolean));
      } catch (e) { out.replaceChildren(h('div', { class: 'err' }, errText(e))); }
      btn.disabled = false;
    } }, icon('search', 13), 'Buscar en sus equipos');
    return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
      h('div', { class: 'row' }, h('span', { class: 'small muted grow' }, 'También se puede mirar en los equipos donde la consola ha visto a este usuario. Hace falta ser administrador en ellos.'), btn), out);
  };

  call('lockout_source', { dn: o.dn }).then(r => {
    const denied = [r.eventsError, ...r.attemptsErrors].filter(Boolean);
    const byLock = r.events.some(e => e.caller);
    const hint = r.probable
      ? h('div', { class: 'lk-hint' }, icon('computer', 18), h('div', null, h('div', { class: 'row', style: { gap: '6px' } }, h('b', null, 'Origen probable:'), pcLink(r.probable)),
        h('div', { class: 'small' }, `${byLock ? 'Los bloqueos' : 'Los inicios erróneos'} de ${r.account} salen de ahí. Suele ser una contraseña antigua guardada: una unidad de red, Outlook o el correo del móvil, una tarea programada, un servicio o una sesión que se quedó abierta.`)))
      : denied.length ? logHelp(denied[0])
        : h('div', { class: 'lk-hint' }, icon('alert', 16), h('div', null, h('b', null, 'No hay equipo de origen'), h('div', { class: 'small' }, 'Los controladores no guardan bloqueos ni inicios erróneos de esta cuenta en los últimos 7 días.')));
    body.replaceWith(h('div', { style: { padding: '0 16px', display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '70vh', overflow: 'auto' } },
      hint,
      r.events.length ? block(`Bloqueos en los últimos 7 días${r.eventsComplete ? '' : ' (puede faltar alguno: el registro es muy grande)'}`,
        table(['Cuándo', 'Equipo de origen', 'Controlador'], r.events.slice(0, 50).map(e => h('tr', { style: { cursor: 'default' } }, h('td', null, when(e.at)), h('td', null, e.caller ? pcLink(e.caller) : '—'), h('td', null, e.dc))))) : null,
      r.attempts.length ? block('Inicios erróneos en los últimos 7 días, uno a uno', table(ATT, attemptRows(r.attempts))) : null,
      r.probable && denied.length ? h('div', { class: 'small muted' }, `No se pudo leer todo: ${denied.join(' · ')}`) : null,
      block('Contador de cada controlador (no se replica: cada uno cuenta los suyos)',
        table(['Controlador', 'Fallos seguidos', 'Último inicio erróneo', 'Bloqueada'], r.failures.map(f => h('tr', { style: { cursor: 'default' } }, h('td', null, f.dc),
          f.error ? h('td', { colspan: '3', class: 'muted' }, f.error) : [
            h('td', null, f.badPwdCount ? chip(String(f.badPwdCount), f.badPwdCount >= 3 ? 'bad' : 'warn') : chip('0', 'ok')),
            h('td', null, f.lastBad ? when(f.lastBad) : '—'),
            h('td', null, f.lockedAt ? ago(f.lockedAt) : '—')])))),
      hostSearch()));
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
  const official = S.cfg?.pdfStyle === 'cis'; // con membrete oficial (el escudo lo pone el PDF)
  const sheet = h('div', { class: 'hs' + (official ? ' of' : '') },
    h('div', { class: 'hs-top' }, h('span', null, [official ? P.centreOrg : null, P.centre || 'Consola AD'].filter(Boolean).join(' · ')), h('b', null, 'ENTREGA DE CREDENCIALES')),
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
            password, centre: P.centre || null, centreOrg: P.centreOrg || null, letterhead: official, givenBy: S.domain?.identity || '', date: fmtDate().split(',')[0] };
          const path = await call('handover_pdf', { dn: o.dn, sheet });
          if (path) { ov.remove(); afterExport(path); }
        } catch (e) { toast(errText(e), true); }
      } }, icon('download', 14), 'Guardar PDF'))));
  document.getElementById('app').append(ov);
}
