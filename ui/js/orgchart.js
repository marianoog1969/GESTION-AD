// Organigrama por responsable (atributo «manager» de AD) de los usuarios de tu ámbito.
import { call } from './api.js';
import { h, icon, spinner, errText, initials } from './dom.js';
import { S, changed } from './state.js';
import { openDetail } from './detail.js';

const hue = s => [...(s || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0) % 360;

export function renderOrg() {
  const st = S.org ||= { data: null, error: null, loading: false, collapsed: new Set() };
  if (!st.data && !st.loading && !st.error) {
    st.loading = true;
    call('org_chart').then(d => { st.data = d; }).catch(e => { st.error = errText(e); }).finally(() => { st.loading = false; changed(); });
  }
  if (st.error) return h('div', { class: 'err' }, st.error);
  if (!st.data) return h('div', { class: 'card empty' }, spinner(), ' Leyendo responsables…');
  const by = new Map(st.data.map(p => [p.dn.toLowerCase(), p]));
  const kids = new Map();
  const roots = [];
  for (const p of st.data) {
    const m = p.manager && by.get(p.manager.toLowerCase());
    if (m) { const k = p.manager.toLowerCase(); kids.set(k, [...(kids.get(k) || []), p]); } else roots.push(p);
  }
  const withTeam = roots.filter(r => kids.has(r.dn.toLowerCase()));
  const loose = roots.filter(r => !kids.has(r.dn.toLowerCase()));
  const card = p => {
    const team = kids.get(p.dn.toLowerCase()) || [];
    const shut = st.collapsed.has(p.dn);
    return h('div', { class: 'org-card', tabindex: 0, onclick: () => openDetail(p.dn), title: 'Abrir ficha' },
      h('span', { class: 'org-av', style: { '--hue': String(hue(p.name)) } }, initials(p.name)),
      h('div', { class: 'org-txt' }, h('b', null, p.name), h('div', { class: 'small muted' }, p.title), h('div', { class: 'small muted' }, p.dept)),
      h('span', { class: `org-st ${p.status?.tone || 'neu'}`, title: p.status?.t }),
      team.length ? h('button', { class: 'org-n', title: shut ? 'Mostrar su equipo' : 'Ocultar su equipo', onclick: e => { e.stopPropagation(); shut ? st.collapsed.delete(p.dn) : st.collapsed.add(p.dn); changed(); } },
        icon('user', 12), String(team.length), icon('chevd', 12)) : null);
  };
  const node = p => {
    const team = (kids.get(p.dn.toLowerCase()) || []).sort((a, b) => a.name.localeCompare(b.name));
    return h('li', null, card(p), team.length && !st.collapsed.has(p.dn) ? h('ul', { class: team.every(t => !kids.has(t.dn.toLowerCase())) ? 'leaves' : null }, team.map(node)) : null);
  };
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
    h('div', { class: 'card', style: { padding: '14px 16px', display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' } },
      h('div', { style: { flex: '1 1 420px' } }, h('b', null, 'Organigrama de tu ámbito'),
        h('div', { class: 'small muted' }, 'Se construye con el campo «Responsable» (manager) de cada usuario. Pulsa una tarjeta para abrir su ficha; el número despliega o pliega su equipo.')),
      h('span', { class: 'chip neu' }, `${st.data.length} personas`), loose.length ? h('span', { class: 'chip warn' }, `${loose.length} sin responsable`) : null),
    h('div', { class: 'card org-wrap' }, h('ul', { class: 'org' }, withTeam.map(node))),
    loose.length ? h('div', { class: 'card', style: { padding: '14px 16px' } }, h('b', null, 'Sin responsable asignado'),
      h('div', { class: 'org-loose' }, loose.map(card))) : null);
}
