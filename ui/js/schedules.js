// Informes programados: una consulta que se ejecuta sola cada día, semana o mes y deja el archivo en una carpeta.
import { h, icon, toast, chip } from './dom.js';
import { prefs, setPref } from './prefs.js';
import { S, changed } from './state.js';
import { modal } from './admin.js';

const DEMO = [
  { id: 's1', name: 'Cuentas bloqueadas', query: 'Usuarios · Bloqueadas', format: 'pdf-cis', freq: 'diario', at: '08:00', folder: '\\\\srv-norte\\informes\\AD', last: { ok: true, when: 'Hoy 08:00', rows: 1 }, next: 'Mañana 08:00', on: true },
  { id: 's2', name: 'Informe de salud del ámbito', query: 'Salud del ámbito', format: 'pdf-cis', freq: 'semanal', day: 'lunes', at: '07:30', folder: '\\\\srv-norte\\informes\\AD', last: { ok: true, when: 'Lun 15/12 07:30', rows: 9 }, next: 'Lun 22/12 07:30', on: true },
  { id: 's3', name: 'Equipos sin uso > 90 días', query: 'Equipos · Inactivos', format: 'xlsx', freq: 'mensual', day: '1', at: '09:00', folder: 'C:\\Users\\admin.lperez\\Documents\\Informes', last: { ok: false, when: '01/12 09:00', err: 'La carpeta no existe' }, next: '01/01 09:00', on: true },
  { id: 's4', name: 'Contraseñas que no caducan', query: 'Usuarios · Contraseña no caduca', format: 'csv', freq: 'semanal', day: 'viernes', at: '14:00', folder: '\\\\srv-norte\\informes\\AD', last: null, next: 'Vie 19/12 14:00', on: false },
];
const FMT = { 'pdf-cis': 'PDF institucional', pdf: 'PDF sencillo', xlsx: 'Excel', csv: 'CSV' };
const freqText = s => s.freq === 'diario' ? `Cada día a las ${s.at}` : s.freq === 'semanal' ? `Cada ${s.day} a las ${s.at}` : `El día ${s.day} de cada mes a las ${s.at}`;
const list = () => prefs().schedules || DEMO;
const save = l => { setPref('schedules', l); changed(); };

export function renderSchedules() {
  const rows = list();
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
    h('div', { class: 'card', style: { padding: '14px 16px', display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' } },
      h('div', { style: { flex: '1 1 420px' } }, h('b', null, 'Informes programados'),
        h('div', { class: 'small muted' }, 'Una consulta o vista guardada se ejecuta sola y el archivo se guarda en la carpeta que elijas (también de red). Funciona aunque la consola esté cerrada: se crea una tarea de Windows con tu usuario.')),
      h('button', { class: 'btn pri', onclick: () => editSchedule() }, icon('plus', 14), 'Nuevo informe programado')),
    h('div', { class: 'sched-grid' }, rows.map(s => h('div', { class: 'card sched' + (s.on ? '' : ' off') },
      h('div', { class: 'row' },
        h('span', { class: 'sched-ic' }, icon(s.format.startsWith('pdf') ? 'download' : 'columns', 16)),
        h('div', { class: 'grow', style: { minWidth: 0 } }, h('b', null, s.name), h('div', { class: 'small muted' }, s.query)),
        h('label', { class: 'switch', title: s.on ? 'Activo' : 'En pausa' }, h('input', { type: 'checkbox', checked: s.on, onchange: e => save(rows.map(x => x.id === s.id ? { ...x, on: e.target.checked } : x)) }), h('span'))),
      h('div', { class: 'sched-facts' },
        h('div', null, icon('clock', 13), freqText(s)),
        h('div', null, icon('download', 13), FMT[s.format]),
        h('div', { class: 'mono small', title: s.folder }, icon('ou', 13), s.folder)),
      h('div', { class: 'row sched-foot' },
        s.last ? (s.last.ok ? chip(`Última: ${s.last.when} · ${s.last.rows} filas`, 'ok') : chip(`Última: ${s.last.when} · ${s.last.err}`, 'bad')) : chip('Aún no se ha ejecutado', 'neu'),
        h('span', { class: 'grow small muted', style: { textAlign: 'right' } }, s.on ? `Próxima: ${s.next}` : 'En pausa'),
        h('button', { class: 'btn sm', onclick: () => toast(`«${s.name}» generado ahora (demostración)`) }, icon('play', 13), 'Ejecutar ya'),
        h('button', { class: 'btn sm ghost', onclick: () => editSchedule(s) }, icon('edit', 13), 'Editar'))))));
}

function editSchedule(s = null) {
  const v = s || { name: '', query: 'Usuarios · Bloqueadas', format: 'pdf-cis', freq: 'semanal', day: 'lunes', at: '08:00', folder: '\\\\srv-norte\\informes\\AD', on: true };
  const inp = (val, attrs = {}) => h('input', { class: 'input', value: val, style: { width: '100%' }, ...attrs });
  const sel = (opts, val) => { const e = h('select', { class: 'select', style: { width: '100%' } }, opts.map(([k, l]) => h('option', { value: k }, l))); e.value = val; return e; };
  const name = inp(v.name, { placeholder: 'Cuentas bloqueadas cada mañana' });
  const query = sel(['Usuarios · Bloqueadas', 'Usuarios · Contraseña no caduca', 'Usuarios · Inactivos', 'Equipos · Inactivos', 'Equipos · LAPS caducado', 'Salud del ámbito', 'Vista: Contabilidad'].map(x => [x, x]), v.query);
  const format = sel(Object.entries(FMT), v.format);
  const freq = sel([['diario', 'Cada día'], ['semanal', 'Cada semana'], ['mensual', 'Cada mes']], v.freq);
  const day = sel(['lunes', 'martes', 'miércoles', 'jueves', 'viernes'].map(x => [x, x]), v.day || 'lunes');
  const at = inp(v.at, { type: 'time', style: { width: '130px' } });
  const folder = inp(v.folder, { class: 'input mono' });
  const onlyNew = h('input', { type: 'checkbox', checked: true });
  const mail = h('input', { type: 'checkbox' });
  const grid = h('div', { style: { display: 'grid', gridTemplateColumns: '170px 1fr', gap: '10px 14px', alignItems: 'center' } },
    h('label', { class: 'small muted' }, 'Nombre'), name,
    h('label', { class: 'small muted' }, 'Qué consulta'), query,
    h('label', { class: 'small muted' }, 'Formato'), format,
    h('label', { class: 'small muted' }, 'Cuándo'), h('div', { class: 'row' }, h('div', { style: { flex: 1 } }, freq), h('div', { style: { flex: 1 } }, day), at),
    h('label', { class: 'small muted' }, 'Carpeta de destino'), h('div', null, folder, h('div', { class: 'small muted' }, 'El archivo se llama como el informe más la fecha. Se guardan los últimos 30.')),
    h('span'), h('label', { class: 'check' }, onlyNew, 'No generar archivo si la consulta sale vacía'),
    h('span'), h('label', { class: 'check' }, mail, 'Avisarme en Windows cuando falle'));
  modal(s ? `Editar «${s.name}»` : 'Nuevo informe programado', grid, s ? 'Guardar' : 'Programar', async m => {
    if (!name.value.trim()) { m.textContent = 'Pon un nombre al informe.'; return false; }
    const row = { ...v, id: v.id || `s${Date.now()}`, name: name.value.trim(), query: query.value, format: format.value, freq: freq.value, day: day.value, at: at.value, folder: folder.value, next: 'Según calendario', last: v.last || null };
    const l = list();
    save(s ? l.map(x => x.id === s.id ? row : x) : [...l, row]);
    toast(s ? 'Informe actualizado' : `«${row.name}» programado`);
  });
}
