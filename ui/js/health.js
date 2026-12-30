// Panel de salud del ámbito: indicadores que se pueden pulsar para ver (y exportar) los objetos afectados.
import { call } from './api.js';
import { h, icon, errText, spinner, toast, fmtDate } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { dataTable, tableState, viewHead, afterExport, pdfExtras } from './table.js';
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
    viewHead('Salud del ámbito', 'Cuentas y equipos que conviene revisar. Pulsa una línea para ver la lista, abrir cada ficha o exportarla.',
      [h('span', { class: 'small muted' }, 'Ámbito'), scopeSel, h('button', { class: 'btn', onclick: load, disabled: v.loading }, icon('refresh', 14), 'Actualizar'),
        h('button', { class: 'btn', disabled: !v.data, title: 'Un PDF con el resumen y un apartado por cada indicador con algo que revisar', onclick: () => exportHealthPdf(v.data) }, icon('download', 14), 'Informe PDF')]));
  if (v.loading) { wrap.append(h('div', { class: 'card empty' }, spinner(), ' Analizando usuarios, equipos y grupos…')); return wrap; }
  if (v.error) { wrap.append(h('div', { class: 'err' }, v.error)); return wrap; }
  if (!v.data) { wrap.append(h('div', { class: 'card empty' }, 'Esperando la conexión con el dominio…')); return wrap; }
  const d = v.data;
  const all = d.sections.flatMap(s => s.metrics);
  wrap.append(h('div', { class: 'hsum' }, h('b', null, `${d.attention} de ${all.filter(m => m.tone !== 'neu').length}`), ' comprobaciones tienen algo que revisar',
    h('span', { class: 'muted' }, ` · ${d.sections.map(s => `${s.total} ${s.title.toLowerCase()}`).join(', ')}`)));
  if (d.truncated) wrap.append(h('div', { class: 'note' }, 'Algún listado se ha recortado por el límite de resultados de Ajustes: los recuentos pueden ser menores que los reales.'));

  // Una tabla: en cada bloque, primero lo que tiene algo pendiente y, dentro, lo más grave.
  const rank = m => (m.count ? 0 : 10) + ({ bad: 0, warn: 1, neu: 2 }[m.tone] ?? 3);
  const line = m => {
    const pct = m.of ? Math.round(m.count * 100 / m.of) : null;
    const on = v.sel === m.id;
    const go = () => { v.sel = on ? null : m.id; v.tbl = tableState(); changed(); };
    return [h('tr', { class: `sev-${!m.count ? 'zero' : m.tone === 'neu' ? 'none' : m.tone}${on ? ' open' : ''}`, tabindex: 0, 'data-dn': `metric:${m.id}`, 'aria-expanded': String(on), title: m.hint, onclick: go,
      onkeydown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(); } } },
      h('td', null, h('i', { class: 'sevm', 'aria-hidden': 'true' }), h('b', null, m.label), h('span', { class: 'muted hh' }, m.hint)),
      h('td', { class: 'qn now' }, String(m.count)),
      h('td', { class: 'hb' }, pct == null ? null : [h('span', { class: 'hbar', 'aria-hidden': 'true' }, h('i', { style: { width: `${pct}%` } })), h('span', { class: 'muted' }, `${pct} %`)]),
      h('td', { class: 'go' }, m.count || on ? h('span', { class: 'hgo' + (on ? ' up' : '') }, on ? 'Cerrar' : 'Ver lista', icon('chevd', 13)) : h('span', { class: 'muted' }, 'Nada pendiente'))),
    on ? h('tr', { class: 'hopen' }, h('td', { colspan: 4 }, metricTable(v, m, d))) : null];
  };
  wrap.append(h('table', { class: 't htab' }, d.sections.map(s => h('tbody', null,
    h('tr', { class: 'hsec' }, h('th', { colspan: 4, scope: 'rowgroup' }, s.title, h('span', { class: 'muted' }, ` ${s.total}`))),
    [...s.metrics].sort((a, b) => rank(a) - rank(b)).map(line)))));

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
    { id: 'detail', label: m.detailLabel, rel: true, get: x => x.detail },
    { id: 'ou', label: 'OU', get: x => ouPath(x.dn) },
  ];
  return h('div', { class: 'hlist' },
    m.count ? dataTable(v.tbl, cols, m.items, { onOpen: x => openDetail(x.dn), objects: { kind: () => ({ u: 'user', c: 'computer', g: 'group' })[m.id[0]] || null, name: x => x.name }, exportTitle: `Salud · ${m.label}`, exportMeta: [['Ámbito', d.base], ['Criterio', m.hint]] })
      : h('div', { class: 'empty' }, 'Nada que revisar aquí.'));
}

const cellText = c => (c && typeof c === 'object') ? (c.t ?? '') : String(c ?? '');

/** Informe de salud completo para el PDF: resumen y un apartado por indicador con objetos afectados. */
export function healthReportTable(d) {
  const all = d.sections.flatMap(s => s.metrics.map(m => ({ ...m, block: s.title })));
  const flagged = all.filter(m => m.count && m.tone !== 'neu' && m.tone !== 'ok');
  return {
    title: 'Informe de salud del ámbito',
    meta: [['Dominio', S.domain?.locator?.dnsDomain || ''], ['Ámbito', d.base], ['Generado por', S.domain?.identity || ''], ['Fecha', fmtDate()]],
    kpis: [
      { label: 'Indicadores a revisar', value: String(d.attention), note: `de ${all.filter(m => m.tone !== 'neu').length}`, tone: d.attention ? 'warn' : 'ok' },
      ...d.sections.map(s => ({ label: s.title, value: String(s.total), note: 'en total', tone: '' })),
    ],
    headers: ['Bloque', 'Indicador', 'Afectados', '%', 'Criterio'],
    rows: all.map(m => [m.block, m.label, String(m.count), m.of ? `${Math.round(m.count * 100 / m.of)} %` : '', m.hint]),
    sections: flagged.map(m => ({
      title: m.label,
      subtitle: `${m.block} · ${m.hint} · ${m.count} afectados`,
      kpis: [],
      headers: ['Nombre', 'Cuenta', m.detailLabel, 'OU'],
      rows: m.items.map(x => [x.name, x.account, cellText(x.detail), ouPath(x.dn)]),
    })).concat(d.os.length ? [{ title: 'Sistemas operativos', subtitle: 'Equipos habilitados', kpis: [], headers: ['Sistema', 'Equipos'], rows: d.os.map(([n, c]) => [n, String(c)]) }] : []),
    secret: false,
    ...pdfExtras(),
  };
}

async function exportHealthPdf(d) {
  try {
    const path = await call('export_table', { table: healthReportTable(d), format: 'pdf', fileName: `Informe de salud ${new Date().toISOString().slice(0, 10)}` });
    afterExport(path);
  } catch (e) { toast(errText(e), true); }
}
