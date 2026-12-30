// Pantalla «Acerca de»: versión instalada, versiones publicadas y datos útiles para pedir ayuda.
import { isDemo } from './api.js';
import { h, icon, toast } from './dom.js';
import { S, changed } from './state.js';
import { updateStatus, checkUpdates, newVersion, showUpdate, openReleases } from './updates.js';

/** Autoría de la herramienta: fija, no depende de Ajustes ni se usa en los PDF. Sale también en la pantalla de arranque. */
export const AUTHOR = ['Servicio de Informática', 'CIS Guillermo Miranda - Murcia'];

export function renderAbout() {
  const d = S.domain;
  const n = newVersion();
  const rows = [
    ['Versión', S.version + (isDemo() ? ' · modo demostración' : '')],
    ['Dominio', d?.locator?.dnsDomain || 'Sin conectar'],
    ['Controlador', d ? `${d.server} · ${d.channel}` : '—'],
    ['Cuenta', d?.identity || '—'],
    ['OU que administras', S.cfg?.managedOu || '—'],
  ];
  const copy = async () => {
    try { await navigator.clipboard.writeText(['Consola AD', ...rows.map(([k, v]) => `${k}: ${v}`)].join('\n')); toast('Datos copiados'); }
    catch { toast('No se pudo copiar', true); }
  };
  const goManual = () => { S.view = 'manual'; S.detail = null; changed(); };
  return h('div', { class: 'about' },
    h('div', { class: 'card abouthead' },
      h('div', { class: 'aboutlogo' }, icon('cube', 34)),
      h('div', { class: 'grow' }, h('h2', null, 'Consola AD'),
        h('div', { class: 'muted' }, 'Consultas y administración delegada de Active Directory, con tu sesión de Windows.'),
        h('div', { class: 'aboutorg' }, h('span', { class: 'muted' }, 'Autor'), AUTHOR.map(t => h('div', null, t)))),
      h('span', { class: 'aboutver' }, `v${S.version}`)),
    h('div', { class: 'card' }, h('h3', null, 'Actualizaciones'),
      h('div', { class: 'aboutbody' },
        h('div', null, updateStatus()),
        h('div', { class: 'row' },
          h('button', { class: 'btn' + (n ? '' : ' pri'), disabled: !!S.updates?.running, onclick: () => { checkUpdates(); changed(); } }, icon('refresh', 14), 'Buscar actualización'),
          n ? h('button', { class: 'btn pri', onclick: showUpdate }, icon('download', 14), `Ver la ${n.version}`) : null,
          h('button', { class: 'btn', onclick: openReleases }, 'Versiones en GitHub'),
          h('button', { class: 'btn ghost', onclick: goManual }, icon('book', 14), 'Novedades por fecha')))),
    h('div', { class: 'card' }, h('h3', { class: 'row', style: { justifyContent: 'space-between' } }, 'Esta instalación',
      h('button', { class: 'btn sm', onclick: copy }, icon('copy', 13), 'Copiar datos')),
      h('dl', { class: 'aboutdl' }, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)]))));
}
