// Panel de salud del ámbito: indicadores que se pueden pulsar para ver (y exportar) los objetos afectados.
import { call } from './api.js';
import { h, icon, errText, spinner } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { dataTable, tableState, viewHead, kpi } from './table.js';
import { openDetail } from './detail.js';

const V = () => (S.health ||= { scope: { type: 'managed' }, data: null, loading: false, error: null, sel: null, tbl: tableState(), at: null });

async function load() {
  const v = V();
  v.loading = true; v.error = null; changed();
  try { v.data = await call('ou_health', { scope: v.scope }); v.at = new Date(); } catch (e) { v.error = errText(e); v.data = null; }
  v.loading = false; changed();
}

const ouPath = dn => dn.split(/(?<!\\),/).slice(1).filter(x => !/^dc=/i.test(x)).map(x => x.split('=').slice(1).join('=')).reverse().join(' › ');

export function renderHealth() {
  const v = V();
  if (v.stale && !v.loading) { v.stale = false; load(); }
  if (!v.data && !v.loading && !v.error && S.domain) load();
  const scopeSel = h('select', { class: 'select', 'aria-label': 'Ámbito', onchange: e => { v.scope = { type: e.target.value }; v.data = null; v.sel = null; load(); } },
    h('option', { value: 'managed' }, `Mi ámbito (${scopeName()})`), h('option', { value: 'domain' }, 'Todo el dominio'));
  scopeSel.value = v.scope.type;
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    viewHead('Salud del ámbito', 'Cuentas y equipos que conviene revisar. Pulsa un indicador para ver la lista, abrir cada ficha o exportarla.',
      [h('span', { class: 'small muted' }, 'Ámbito'), scopeSel, h('button', { class: 'btn', onclick: load, disabled: v.loading }, icon('refresh', 14), 'Actualizar')]));
  if (v.loading) { wrap.append(h('div', { class: 'card empty' }, spinner(), ' Analizando usuarios, equipos y grupos…')); return wrap; }
  if (v.error) { wrap.append(h('div', { class: 'err' }, v.error)); return wrap; }
  if (!v.data) { wrap.append(h('div', { class: 'card empty' }, 'Esperando la conexión con el dominio…')); return wrap; }
  const d = v.data;
  const all = d.sections.flatMap(s => s.metrics);
  wrap.append(h('div', { class: 'kpis' },
    kpi(d.attention, 'Indicadores con algo que revisar', `de ${all.filter(m => m.tone !== 'neu').length}`, d.attention ? 'warn' : 'ok'),
    ...d.sections.map(s => kpi(s.total, s.title, null))));
  if (d.truncated) wrap.append(h('div', { class: 'note' }, 'Algún listado se ha recortado por el límite de resultados de Ajustes: los recuentos pueden ser menores que los reales.'));

  for (const s of d.sections) {
    wrap.append(h('div', { class: 'card', style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px' } },
      h('div', { class: 'row' }, h('b', null, s.title), h('span', { class: 'small muted' }, `${s.total} en total`)),
      h('div', { class: 'kpis' }, s.metrics.map(m => {
        const pct = m.of ? Math.round(m.count * 100 / m.of) : 0;
        return kpi(m.count, m.label, `${m.hint}${m.count && m.of ? ` · ${pct} %` : ''}`, m.tone === 'neu' ? null : m.tone,
          () => { v.sel = v.sel === m.id ? null : m.id; v.tbl = tableState(); changed(); }, v.sel === m.id);
      }))));
    const m = s.metrics.find(x => x.id === v.sel);
    if (m) wrap.append(metricTable(v, m, d));
  }

  if (d.os.length) {
    const max = Math.max(...d.os.map(x => x[1]));
    wrap.append(h('div', { class: 'card' }, h('h3', null, 'Sistemas operativos (equipos habilitados)'),
      h('div', { style: { padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '8px' } },
        d.os.map(([name, n]) => h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(180px, 320px) 1fr 50px', gap: '12px', alignItems: 'center' } },
          h('span', { class: 'small' }, name), h('div', { class: 'bar' }, h('span', { style: { width: `${Math.max(2, n * 100 / max)}%` } })), h('span', { class: 'small', style: { textAlign: 'right' } }, String(n)))))));
  }
  if (v.at) wrap.append(h('div', { class: 'small muted' }, `Calculado a las ${v.at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} · ${d.base}`));
  return wrap;
}

function metricTable(v, m, d) {
  const cols = [
    { id: 'name', label: 'Nombre', get: x => x.name },
    { id: 'acc', label: 'Cuenta', mono: true, get: x => x.account },
    { id: 'detail', label: m.detailLabel, get: x => x.detail },
    { id: 'ou', label: 'OU', get: x => ouPath(x.dn) },
  ];
  return h('div', { class: 'card', style: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' } },
    h('div', { class: 'row' }, h('b', { class: 'grow' }, `${m.label} (${m.count})`), h('button', { class: 'btn sm ghost', onclick: () => { v.sel = null; changed(); } }, 'Cerrar')),
    m.count ? dataTable(v.tbl, cols, m.items, { onOpen: x => openDetail(x.dn), objects: { kind: () => ({ u: 'user', c: 'computer', g: 'group' })[m.id[0]] || null, name: x => x.name }, exportTitle: `Salud · ${m.label}`, exportMeta: [['Ámbito', d.base], ['Criterio', m.hint]] })
      : h('div', { class: 'empty' }, 'Nada que revisar aquí.'));
}
