// Edición masiva: cambiar departamento, cargo, oficina, empresa o descripción de varios usuarios a la vez.
import { call } from './api.js';
import { h, icon, toast, errText, spinner, progressDialog } from './dom.js';

const FIELDS = [['department', 'Departamento'], ['title', 'Cargo'], ['physicalDeliveryOfficeName', 'Oficina'], ['company', 'Empresa'], ['description', 'Descripción']];

/** Abre el panel para `rows` ([{ dn, name, kind, inManaged }]). Solo cambia lo marcado; antes enseña el antes y el después. */
export async function bulkEdit(rows) {
  rows = rows.filter(r => r.kind === 'user' && r.inManaged !== false);
  if (!rows.length) return toast('Elige usuarios de tu ámbito', true);
  const body = h('div', { class: 'bedit' }, h('div', { class: 'empty' }, spinner(), ` Leyendo ${rows.length} usuarios…`));
  const msg = h('div', { class: 'small', style: { color: 'var(--bad)', minHeight: '16px' } });
  const ok = h('button', { class: 'btn pri', disabled: true }, 'Aplicar cambios');
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) close(); } },
    h('div', { class: 'card modal', role: 'dialog', 'aria-label': 'Editar campos', style: { width: '860px', maxWidth: '96vw' } },
      h('div', { class: 'row' }, h('h2', { class: 'grow', style: { fontSize: '17px' } }, `Editar campos de ${rows.length} usuarios`),
        h('button', { class: 'iconbtn', 'aria-label': 'Cerrar', onclick: close }, icon('x', 16))),
      body, msg,
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn ghost', onclick: close }, 'Cancelar'), ok)));
  document.addEventListener('keydown', onKey, true);
  document.getElementById('app').append(ov);

  // Valores actuales de cada usuario.
  const cur = new Map();
  await Promise.all(rows.map(async r => {
    try { const o = await call('get_object', { dn: r.dn }); cur.set(r.dn, Object.fromEntries((o.admin?.fields || []).map(f => [f.attr, { v: f.value || '', w: f.writable }]))); }
    catch { cur.set(r.dn, {}); }
  }));
  const want = {};   // attr -> nuevo valor (solo los marcados)
  const preview = h('div');
  const changes = () => rows.flatMap(r => Object.entries(want).filter(([a, v]) => (cur.get(r.dn)[a]?.v || '') !== v.trim()).map(([a, v]) => ({ r, a, before: cur.get(r.dn)[a]?.v || '', after: v.trim() })));
  const drawPreview = () => {
    const list = changes();
    ok.disabled = !list.length;
    ok.textContent = list.length ? `Aplicar ${list.length} cambio${list.length === 1 ? '' : 's'}` : 'Aplicar cambios';
    const label = a => FIELDS.find(f => f[0] === a)[1];
    preview.replaceChildren(list.length
      ? h('div', { class: 'tbl-wrap', style: { maxHeight: '260px' } }, h('table', { class: 't' },
        h('thead', null, h('tr', null, ['Usuario', 'Campo', 'Antes', 'Después'].map(x => h('th', { style: { cursor: 'default' } }, x)))),
        h('tbody', null, list.map(c => h('tr', { style: { cursor: 'default' } }, h('td', null, c.r.name), h('td', null, label(c.a)),
          h('td', { class: 'muted' }, c.before ? h('s', null, c.before) : '(vacío)'), h('td', null, h('b', null, c.after || '(vacío)')))))))
      : h('div', { class: 'small muted', style: { padding: '8px 2px' } }, 'Marca un campo y escribe el valor nuevo para ver aquí qué va a cambiar.'));
  };
  const fieldRow = ([attr, label]) => {
    const vals = [...new Set(rows.map(r => cur.get(r.dn)[attr]?.v || ''))];
    const chk = h('input', { type: 'checkbox' });
    const sugg = h('datalist', { id: `be-${attr}` }, vals.filter(Boolean).map(v => h('option', { value: v })));
    const inp = h('input', { class: 'input', disabled: true, list: `be-${attr}`, placeholder: vals.length === 1 ? (vals[0] || '(vacío en todos)') : `${vals.length} valores distintos`, style: { width: '100%' } });
    chk.addEventListener('change', () => { inp.disabled = !chk.checked; if (chk.checked) { want[attr] = inp.value; inp.focus(); } else delete want[attr]; drawPreview(); });
    inp.addEventListener('input', () => { want[attr] = inp.value; drawPreview(); });
    const now = vals.length === 1 ? (vals[0] ? `Ahora: ${vals[0]}` : 'Ahora vacío') : `Ahora: ${vals.slice(0, 3).map(v => v || '(vacío)').join(', ')}${vals.length > 3 ? '…' : ''}`;
    return h('div', { class: 'be-row' }, h('label', { class: 'check' }, chk, h('b', null, label)), h('div', null, inp, sugg, h('div', { class: 'small muted' }, now)));
  };
  body.replaceChildren(
    h('div', { class: 'small muted' }, 'Marca solo los campos que quieras cambiar; los demás se quedan como están. Deja el valor vacío para borrarlo.'),
    h('div', { class: 'be-grid' }, FIELDS.map(fieldRow)),
    h('div', { class: 'small', style: { fontWeight: 600, marginTop: '6px' } }, 'Vista previa'), preview);
  drawPreview();

  ok.addEventListener('click', async () => {
    const list = changes();
    close();
    const prog = progressDialog('Aplicando cambios', { total: list.length });
    const done = [], errs = [];
    const { pool } = await import('./table.js');
    await pool(list, 4, async c => {
      if (prog.cancelled) return;
      try { await call('admin_set_field', { dn: c.r.dn, attr: c.a, value: c.after }); done.push(c); } catch (e) { errs.push(`${c.r.name}: ${errText(e)}`); }
    }, (d, t) => prog.step(d, t));
    prog.close();
    const users = new Set(done.map(c => c.r.dn)).size;
    toast(`${done.length} cambios en ${users} usuarios${errs.length ? ` · ${errs.length} con error` : ''}`, {
      bad: !done.length && errs.length > 0,
      undo: done.length ? async () => { await pool(done, 4, c => call('admin_set_field', { dn: c.r.dn, attr: c.a, value: c.before })); (await import('./admin.js')).reload?.(); } : null,
    });
    (await import('./admin.js')).reload?.();
  });
}
