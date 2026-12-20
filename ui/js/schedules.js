// Informes programados: una consulta que se ejecuta sola cada día, semana o mes y deja el archivo en una carpeta.
// Se ejecutan mientras Consola AD está abierta (también minimizada); si a la hora prevista estaba cerrada,
// el informe se genera al abrirla.
import { call } from './api.js';
import { h, icon, toast, chip, errText, fmtDate, askConfirm } from './dom.js';
import { prefs, setPref, views } from './prefs.js';
import { S, changed } from './state.js';
import { modal } from './admin.js';
import { pdfExtras } from './table.js';
import { healthReportTable } from './health.js';
import { winNotify } from './notify.js';
import { taskCard } from './ronda5.js';

const FMT = { 'pdf-cis': 'PDF institucional', pdf: 'PDF sencillo', xlsx: 'Excel', csv: 'CSV' };
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const list = () => prefs().schedules || [];
const save = l => { setPref('schedules', l); changed(); };
const running = new Set();

const freqText = s => s.freq === 'diario' ? `Cada día a las ${s.at}` : s.freq === 'semanal' ? `Cada ${DAYS[+s.day] || 'lunes'} a las ${s.at}` : `El día ${s.day} de cada mes a las ${s.at}`;
const when = d => d ? fmtDate(new Date(d)) : '';

/** Próxima ejecución posterior a `from`. */
export function nextRun(s, from = new Date()) {
  const [hh, mm] = (s.at || '08:00').split(':').map(Number);
  for (let i = 0; i < 400; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, hh, mm, 0, 0);
    if (d <= from) continue;
    if (s.freq === 'diario') return d;
    if (s.freq === 'semanal' && d.getDay() === +s.day) return d;
    if (s.freq === 'mensual' && d.getDate() === +s.day) return d;
  }
  return null;
}

/** Fuentes que se pueden programar: consultas rápidas, consultas guardadas, vistas guardadas y la salud del ámbito. */
async function sources() {
  const out = [{ group: 'Informes', items: [{ type: 'health', id: 'salud', label: 'Informe de salud del ámbito' }] }];
  const KIND = { user: 'Usuarios', computer: 'Equipos', group: 'Grupos' };
  for (const [k, name] of Object.entries(KIND)) {
    const items = S.predefined.filter(p => p.kind === k).map(p => ({ type: 'preset', id: p.id, label: `${name} · ${p.label}` }));
    if (items.length) out.push({ group: `Consultas rápidas · ${name}`, items });
  }
  try {
    const saved = await call('saved_list');
    if (saved.length) out.push({ group: 'Mis consultas', items: saved.map(q => ({ type: 'saved', id: String(q.id), label: q.name })) });
  } catch { /* sin consultas guardadas */ }
  const v = views();
  if (v.length) out.push({ group: 'Vistas guardadas', items: v.map(x => ({ type: 'view', id: x.id, label: `Vista: ${x.name}` })) });
  return out;
}

/** Ejecuta un informe y lo guarda en su carpeta. */
async function runSchedule(s, manual = false) {
  if (running.has(s.id)) return;
  running.add(s.id); changed();
  const stamp = new Date();
  const fileName = `${s.name} ${stamp.toISOString().slice(0, 10)} ${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}`;
  let last;
  try {
    const table = await buildTable(s);
    if (s.skipEmpty && !table.rows.length && !(table.sections || []).some(x => x.rows.length)) {
      last = { ok: true, at: stamp.toISOString(), rows: 0, skipped: true };
    } else {
      const format = s.format.startsWith('pdf') ? 'pdf' : s.format;
      if (format === 'pdf') table.pdfStyle = s.format === 'pdf-cis' ? 'cis' : 'sencillo';
      const path = await call('export_to_folder', { table, format, folder: s.folder, fileName });
      last = { ok: true, at: stamp.toISOString(), rows: table.rows.length, path };
    }
    if (manual) toast(last.skipped ? `«${s.name}»: sin resultados, no se ha generado archivo` : `«${s.name}» guardado en ${s.folder}`);
  } catch (e) {
    last = { ok: false, at: stamp.toISOString(), err: errText(e) };
    if (manual) toast(`«${s.name}»: ${last.err}`, true);
    if (prefs().winNotify?.failed !== false) winNotify('Informe programado con error', `«${s.name}»: ${last.err}`);
  }
  running.delete(s.id);
  save(list().map(x => x.id === s.id ? { ...x, last } : x));
}

async function buildTable(s) {
  const src = s.source || {};
  const meta = [['Dominio', S.domain?.locator?.dnsDomain || ''], ['Informe programado', freqText(s)], ['Generado por', S.domain?.identity || ''], ['Fecha', fmtDate()]];
  if (src.type === 'health') {
    const d = await call('ou_health', { scope: { type: 'managed' } });
    return { ...healthReportTable(d), title: s.name };
  }
  let spec;
  if (src.type === 'preset') {
    const p = S.predefined.find(x => x.id === src.id);
    if (!p) throw new Error('la consulta rápida ya no existe');
    spec = { ...structuredClone(p.spec), scope: { type: 'managed' }, rawFilter: p.spec.rawFilter || null };
  } else if (src.type === 'saved') {
    const q = (await call('saved_list')).find(x => String(x.id) === src.id);
    if (!q) throw new Error('la consulta guardada ya no existe');
    spec = q.spec;
  } else if (src.type === 'view') {
    const v = views().find(x => x.id === src.id);
    if (!v) throw new Error('la vista guardada ya no existe');
    spec = { ...structuredClone(v.spec), columns: v.columns?.length ? v.columns : v.spec.columns, rawFilter: v.spec.rawFilter || null };
  } else throw new Error('elige qué consulta se ejecuta');
  const r = await call('run_query', { spec });
  return {
    title: s.name,
    meta: [...meta.slice(0, 1), ['Ámbito', r.base], ...meta.slice(1), ['Filas', String(r.rows.length)]],
    headers: r.columns.map(c => c.label),
    rows: r.rows.map(row => row.cells.map(c => c?.t ?? '')),
    secret: false,
    ...pdfExtras(),
  };
}

/** Comprueba cada minuto si toca algún informe (y al arrancar, por si alguno se perdió con la consola cerrada). */
let timer = null;
export function startSchedules() {
  clearInterval(timer);
  const tick = () => {
    if (!S.domain) return;
    const now = new Date();
    for (const s of list()) {
      if (!s.on || running.has(s.id)) continue;
      const due = nextRun(s, new Date(s.last?.at || s.created || now));
      if (due && due <= now) runSchedule(s);
    }
  };
  timer = setInterval(tick, 60000);
  setTimeout(tick, 8000);
}

export function renderSchedules() {
  const rows = list();
  const head = h('div', { class: 'card', style: { padding: '14px 16px', display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' } },
    h('div', { style: { flex: '1 1 420px' } }, h('b', null, 'Informes programados'),
      h('div', { class: 'small muted' }, 'Una consulta, una vista guardada o el informe de salud se ejecuta solo y el archivo se guarda en la carpeta que elijas (también de red). Se ejecutan mientras Consola AD está abierta, aunque esté minimizada; si estaba cerrada a la hora prevista, se genera al abrirla.')),
    h('button', { class: 'btn pri', onclick: () => editSchedule() }, icon('plus', 14), 'Nuevo informe programado'));
  if (!rows.length) return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, head,
    h('div', { class: 'card empty' }, 'Aún no hay informes programados. Por ejemplo: las cuentas bloqueadas cada mañana, o el informe de salud cada lunes en PDF institucional.'));
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, head, taskCard(),
    h('div', { class: 'sched-grid' }, rows.map(s => {
      const next = s.on ? nextRun(s, new Date(s.last?.at || s.created || Date.now())) : null;
      const busy = running.has(s.id);
      return h('div', { class: 'card sched' + (s.on ? '' : ' off') },
        h('div', { class: 'row' },
          h('span', { class: 'sched-ic' }, icon(s.format.startsWith('pdf') ? 'download' : 'columns', 16)),
          h('div', { class: 'grow', style: { minWidth: 0 } }, h('b', null, s.name), h('div', { class: 'small muted' }, s.source?.label || '')),
          h('label', { class: 'switch', title: s.on ? 'Activo' : 'En pausa' }, h('input', { type: 'checkbox', checked: s.on, 'aria-label': `Activar ${s.name}`, onchange: e => save(list().map(x => x.id === s.id ? { ...x, on: e.target.checked, created: new Date().toISOString() } : x)) }), h('span'))),
        h('div', { class: 'sched-facts' },
          h('div', null, icon('clock', 13), freqText(s)),
          h('div', null, icon('download', 13), FMT[s.format]),
          h('div', { class: 'mono small', title: s.folder }, icon('ou', 13), s.folder)),
        h('div', { class: 'row sched-foot' },
          busy ? chip('Generando…', 'neu')
            : s.last ? (s.last.ok ? chip(s.last.skipped ? `Última: ${when(s.last.at)} · vacía, sin archivo` : `Última: ${when(s.last.at)} · ${s.last.rows} filas`, 'ok') : h('span', { title: s.last.err }, chip(`Última: ${when(s.last.at)} · error`, 'bad')))
            : chip('Aún no se ha ejecutado', 'neu'),
          h('span', { class: 'grow small muted', style: { textAlign: 'right' } }, s.on ? (next ? `Próxima: ${fmtDate(next)}` : '') : 'En pausa')),
        h('div', { class: 'row', style: { justifyContent: 'flex-end', gap: '6px' } },
          h('button', { class: 'btn sm', disabled: busy || !S.domain, onclick: () => runSchedule(s, true) }, icon('play', 13), 'Ejecutar ya'),
          h('button', { class: 'btn sm ghost', onclick: () => editSchedule(s) }, icon('edit', 13), 'Editar'),
          h('button', { class: 'btn sm ghost', 'aria-label': `Borrar ${s.name}`, onclick: async () => { if (await askConfirm(`¿Borrar el informe programado «${s.name}»? Los archivos ya generados no se tocan.`, 'Borrar')) save(list().filter(x => x.id !== s.id)); } }, icon('trash', 13))),
        s.last && !s.last.ok ? h('div', { class: 'small', style: { color: 'var(--bad)' } }, s.last.err) : null);
    })));
}

async function editSchedule(s = null) {
  const v = s || { name: '', source: null, format: 'pdf-cis', freq: 'semanal', day: '1', at: '08:00', folder: '', skipEmpty: true, on: true };
  const groups = await sources();
  const inp = (val, attrs = {}) => h('input', { class: 'input', value: val, style: { width: '100%' }, ...attrs });
  const sel = (opts, val) => { const e = h('select', { class: 'select', style: { width: '100%' } }, opts.map(([k, l]) => h('option', { value: k }, l))); e.value = val; return e; };
  const name = inp(v.name, { placeholder: 'Cuentas bloqueadas cada mañana' });
  const key = x => `${x.type}:${x.id}`;
  const all = groups.flatMap(g => g.items);
  const source = h('select', { class: 'select', style: { width: '100%' } }, groups.map(g => h('optgroup', { label: g.group }, g.items.map(x => h('option', { value: key(x) }, x.label)))));
  source.value = v.source ? key(v.source) : key(all[0]);
  const format = sel(Object.entries(FMT), v.format);
  const freq = sel([['diario', 'Cada día'], ['semanal', 'Cada semana'], ['mensual', 'Cada mes']], v.freq);
  const dayBox = h('div', { style: { flex: 1 } });
  const day = { el: null };
  const drawDay = () => {
    day.el = freq.value === 'semanal' ? sel([1, 2, 3, 4, 5, 6, 0].map(i => [String(i), DAYS[i]]), freq.value === v.freq ? String(v.day) : '1')
      : freq.value === 'mensual' ? sel(Array.from({ length: 28 }, (_, i) => [String(i + 1), `día ${i + 1}`]), freq.value === v.freq ? String(v.day) : '1') : null;
    dayBox.replaceChildren(day.el || h('span'));
  };
  freq.addEventListener('change', drawDay); drawDay();
  const at = inp(v.at, { type: 'time', style: { width: '130px' } });
  const folder = inp(v.folder, { class: 'input mono', placeholder: '\\\\servidor\\informes\\AD' });
  const pick = h('button', { class: 'btn sm', type: 'button', onclick: async () => { try { const f = await call('pick_folder'); if (f) folder.value = f; } catch (e) { toast(errText(e), true); } } }, icon('ou', 13), 'Elegir…');
  const skipEmpty = h('input', { type: 'checkbox', checked: v.skipEmpty !== false });
  const grid = h('div', { style: { display: 'grid', gridTemplateColumns: '150px 1fr', gap: '10px 14px', alignItems: 'center' } },
    h('label', { class: 'small muted' }, 'Nombre'), name,
    h('label', { class: 'small muted' }, 'Qué se ejecuta'), source,
    h('label', { class: 'small muted' }, 'Formato'), format,
    h('label', { class: 'small muted' }, 'Cuándo'), h('div', { class: 'row' }, h('div', { style: { flex: 1 } }, freq), dayBox, at),
    h('label', { class: 'small muted' }, 'Carpeta de destino'), h('div', null, h('div', { class: 'row' }, folder, pick), h('div', { class: 'small muted' }, 'El archivo se llama como el informe más la fecha y la hora. Las consultas usan tu ámbito.')),
    h('span'), h('label', { class: 'check' }, skipEmpty, 'No generar archivo si la consulta sale vacía'));
  modal(s ? `Editar «${s.name}»` : 'Nuevo informe programado', grid, s ? 'Guardar' : 'Programar', async m => {
    const src = all.find(x => key(x) === source.value);
    if (!name.value.trim()) { m.textContent = 'Pon un nombre al informe.'; return false; }
    if (!folder.value.trim()) { m.textContent = 'Elige la carpeta donde se guardará.'; return false; }
    const row = { ...v, id: v.id || `s${Date.now()}`, name: name.value.trim(), source: src, format: format.value, freq: freq.value, day: day.el ? day.el.value : '', at: at.value || '08:00',
      folder: folder.value.trim(), skipEmpty: skipEmpty.checked, created: new Date().toISOString(), last: v.last || null };
    const l = list();
    save(s ? l.map(x => x.id === s.id ? row : x) : [...l, row]);
    toast(s ? 'Informe actualizado' : `«${row.name}» programado · próxima: ${fmtDate(nextRun(row))}`);
  });
}
