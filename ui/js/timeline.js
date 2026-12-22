// Pestaña «Historia» de la ficha: lo que ha pasado con el objeto, de lo más reciente a lo más antiguo.
// Junta fechas de AD (creación, contraseña, inicio de sesión, bloqueo) con lo hecho desde esta consola (Registro).
import { call } from './api.js';
import { h, icon, spinner, fmtDate } from './dom.js';

/** «17/12/2026, 08:51» → Date (o null). */
function parseEs(t) {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?/.exec(t || '');
  return m ? new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : null;
}
const val = (o, label) => { for (const s of o.sections || []) for (const it of s.items) if (it.label === label) return it.value; return null; };
const ago = d => {
  const days = Math.floor((Date.now() - d) / 86400000);
  return days <= 0 ? 'hoy' : days === 1 ? 'ayer' : days < 31 ? `hace ${days} días` : days < 365 ? `hace ${Math.round(days / 30)} meses` : `hace ${(days / 365).toFixed(1).replace('.', ',')} años`;
};
const VERB = { 'añadir a grupo': ['group', 'Añadido al grupo', 'ok'], 'quitar de grupo': ['group', 'Quitado del grupo', 'warn'], mover: ['move', 'Movido de OU', 'acc'],
  deshabilitar: ['power', 'Deshabilitado', 'bad'], habilitar: ['power', 'Habilitado', 'ok'], editar: ['edit', 'Campo cambiado', 'acc'], desbloquear: ['unlock', 'Desbloqueado', 'ok'],
  'restablecer contraseña': ['key', 'Contraseña restablecida', 'acc'], 'deshacer: editar': ['undo', 'Cambio deshecho', 'acc'], 'deshacer: mover': ['undo', 'Movimiento deshecho', 'acc'], 'restablecer cuenta de equipo': ['key', 'Cuenta de equipo restablecida', 'acc'], 'crear usuario': ['plus', 'Creado desde la consola', 'ok'] };

export function timelineTab(o) {
  const box = h('div', { class: 'card tl-card' }, h('div', { class: 'empty' }, spinner(), ' Reuniendo la historia…'));
  const ev = [];
  const add = (date, ic, title, text, tone = 'neu', src = 'AD') => { if (date) ev.push({ date, ic, title, text, tone, src }); };
  add(parseEs(val(o, 'Creado')), 'plus', o.kind === 'user' ? 'Cuenta creada' : 'Equipo dado de alta', `En ${o.ouPath || 'el dominio'}`, 'ok');
  add(parseEs(val(o, 'Contraseña cambiada')), 'key', 'Contraseña cambiada', 'pwdLastSet', 'acc');
  add(parseEs(val(o, 'Contraseña de equipo cambiada')), 'key', 'Contraseña de equipo renovada', 'La renueva el propio equipo cada 30 días', 'acc');
  add(parseEs(val(o, 'Último inicio (replicado)')), 'clock', 'Último inicio de sesión', 'Dato replicado (puede tener hasta 14 días de retraso)', 'neu');
  add(parseEs(val(o, 'Último inicio en este DC')), 'clock', 'Inicio de sesión (este DC)', 'Dato del controlador al que está conectada la consola', 'neu');
  add(parseEs(val(o, 'Bloqueada desde')), 'lock', 'Cuenta bloqueada', 'Demasiados intentos con contraseña incorrecta', 'bad');
  add(parseEs(val(o, 'Último fallo')), 'alert', 'Contraseña incorrecta', 'Último intento fallido registrado en este DC', 'warn');
  add(parseEs(val(o, 'Modificado')), 'edit', 'Última modificación en AD', 'whenChanged: cualquier cambio en el objeto', 'neu');
  call('audit_list', { limit: 1000 }).then(list => {
    const dn = o.dn.toLowerCase();
    for (const a of list) {
      if ((a.target || '').toLowerCase() !== dn && !(a.detail || '').toLowerCase().includes(dn)) continue;
      const [ic, title, tone] = VERB[a.action] || ['log', a.action, 'neu'];
      const grp = (a.action.includes('grupo') && (a.target || '').toLowerCase() !== dn) ? (a.target.split(',')[0] || '').replace(/^CN=/i, '') : null;
      add(new Date(a.ts), ic, grp ? `${title} ${grp}` : title, `${a.user} · desde Consola AD${a.detail && !grp ? ' · ' + a.detail : ''}`, tone, 'Consola');
    }
    ev.sort((a, b) => b.date - a.date);
    box.replaceChildren(
      h('div', { class: 'tl-head' }, h('b', null, 'Historia'), h('span', { class: 'small muted' }, 'Fechas de Active Directory y cambios hechos desde esta consola. Lo más reciente arriba.')),
      h('ol', { class: 'tl' }, ev.map(e => h('li', { class: `tl-i ${e.tone}` },
        h('span', { class: 'tl-dot' }, icon(e.ic, 14)),
        h('div', { class: 'tl-body' },
          h('div', { class: 'row', style: { gap: '8px' } }, h('b', null, e.title), h('span', { class: 'tl-src' }, e.src)),
          h('div', { class: 'small muted' }, e.text)),
        h('div', { class: 'tl-when' }, h('div', null, ago(e.date)), h('div', { class: 'small muted' }, fmtDate(e.date)))))));
  });
  return box;
}
