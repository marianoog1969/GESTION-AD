// Papelera: usuarios y equipos borrados de tu ámbito que siguen en la papelera de reciclaje de AD.
// Se restauran a su OU de origen o a otra de tu ámbito, con su contraseña, grupos y atributos.
import { call } from './api.js';
import { h, icon, chip, errText, spinner, toast, confirmList, progressDialog } from './dom.js';
import { S, changed, scopeName } from './state.js';
import { dataTable, tableState, viewHead, kpi, pool } from './table.js';
import { pickOu } from './oupicker.js';
import { openDetail } from './detail.js';
import { reload } from './admin.js';

const V = () => (S.recycle ||= { data: null, loading: false, error: null, kind: 'all', tbl: tableState() });

export async function loadRecycle() {
  const v = V();
  v.loading = true; v.error = null; changed();
  try { v.data = await call('recycle_list'); }
  catch (e) { v.error = errText(e); v.data = null; }
  v.loading = false; changed();
}

const KIND = { user: 'Usuario', computer: 'Equipo' };

/** Restaura `rows` en su OU de origen, o en `target` si se da. Pide confirmación con la lista. */
export async function restoreRows(rows, target = null) {
  if (!rows.length) return;
  // Si su OU de origen ya no existe, hay que elegir otra.
  if (!target && rows.some(r => r.parentMissing)) {
    target = await pickOu(rows.length === 1 ? `La OU de «${rows[0].name}» ya no existe: ¿dónde lo restauro?` : 'Algunas OUs de origen ya no existen: ¿dónde restauro esos?');
    if (!target) return;
  }
  const n = rows.length;
  const dest = r => (target && (r.parentMissing || rows.length === 1 || target.force)) ? target : null;
  const ok = await confirmList({
    title: n === 1 ? `¿Restaurar ${rows[0].kind === 'user' ? 'el usuario' : 'el equipo'} «${rows[0].name}»?` : `Vas a restaurar ${n} objetos`,
    items: rows.map(r => ({ name: r.name, detail: dest(r) ? `→ ${dest(r).name}` : `→ ${r.lastParentPath || r.lastParent}` })),
    note: 'Vuelve con su contraseña, sus grupos y sus atributos, tal como estaba al borrarlo. Los usuarios y equipos que estaban deshabilitados siguen deshabilitados. Los equipos recuperan también sus claves de BitLocker y LAPS si se borraron con ellos.',
    okLabel: n === 1 ? 'Restaurar' : `Restaurar ${n}`,
  });
  if (!ok) return;
  const done = [], errs = [];
  const prog = n > 1 ? progressDialog('Restaurando desde la papelera', { total: n }) : null;
  await pool(rows, 3, async r => {
    if (prog?.cancelled) return;
    const t = dest(r)?.dn || r.lastParent;
    try { const dn = await call('recycle_restore', { dn: r.dn, target: t }); done.push({ ...r, newDn: dn }); }
    catch (e) { errs.push([r, errText(e)]); }
  }, (d, t) => prog?.step(d, t));
  prog?.close();
  const v = V();
  v.tbl.multi = new Set();
  if (n === 1) {
    if (done.length) toast(`${rows[0].name} restaurado`, { action: { label: 'Abrir ficha', icon: 'user', fn: () => openDetail(done[0].newDn) } });
    else toast(`Restaurar ${rows[0].name}: ${errs[0][1]}`, true);
  } else {
    toast(`${done.length} de ${n} restaurados${prog?.cancelled ? ' · cancelado' : ''}${errs.length ? ` · ${errs.length} con error: ${errs[0][1]}` : ''}`, { bad: !done.length && errs.length > 0 });
  }
  await reload();
  loadRecycle();
}

function statusCard(st) {
  const en = st.enabled === true ? chip('Papelera activada', 'ok') : st.enabled === false ? chip('Papelera desactivada', 'bad') : chip('Papelera: sin comprobar', 'warn');
  const ls = st.canList ? chip('Puedes ver lo borrado', 'ok') : chip('Sin permiso para ver lo borrado', 'bad');
  return h('div', { class: 'card', style: { padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '8px' } },
    h('div', { class: 'row', style: { flexWrap: 'wrap' } }, en, ls,
      h('span', { class: 'small muted' }, `Lo borrado se conserva ${st.lifetimeDays} días; después AD lo purga y ya no se puede restaurar.`)),
    st.message ? h('div', { class: st.enabled === false || !st.canList ? 'err' : 'note' }, st.message) : null,
    null);
}

export function renderRecycle() {
  const v = V();
  if (!v.data && !v.loading && !v.error && S.domain) loadRecycle();
  const d = v.data;
  const head = viewHead('Papelera', `Usuarios y equipos borrados cuya OU de origen está en tu ámbito (${scopeName()}). Se restauran con su contraseña, sus grupos y todos sus atributos.`,
    [h('button', { class: 'btn', onclick: loadRecycle }, icon('refresh', 14), 'Actualizar')]);
  const out = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } }, head);
  if (v.loading && !d) { out.append(h('div', { class: 'card empty' }, spinner(), ' Mirando la papelera de AD…')); return out; }
  if (v.error) { out.append(h('div', { class: 'err' }, v.error)); return out; }
  if (!d) return out;
  out.append(statusCard(d.status));
  if (!d.status.canList) return out;

  const all = d.items;
  const users = all.filter(r => r.kind === 'user'), pcs = all.filter(r => r.kind === 'computer');
  const soon = all.filter(r => r.daysLeft != null && r.daysLeft <= 14);
  const setK = k => () => { v.kind = v.kind === k ? 'all' : k; v.tbl.page = 0; changed(); };
  out.append(h('div', { class: 'kpis' },
    kpi(all.length, 'Borrados en tu ámbito', null, null, setK('all'), v.kind === 'all'),
    kpi(users.length, 'Usuarios', null, null, setK('user'), v.kind === 'user'),
    kpi(pcs.length, 'Equipos', null, null, setK('computer'), v.kind === 'computer'),
    kpi(soon.length, 'Se purgan en 14 días', 'Restáuralos antes', soon.length ? 'warn' : null, setK('soon'), v.kind === 'soon')));
  const rows = v.kind === 'user' ? users : v.kind === 'computer' ? pcs : v.kind === 'soon' ? soon : all;

  if (!(v.tbl.multi instanceof Set)) v.tbl.multi = new Set();
  const live = new Set(rows.map(r => r.dn));
  for (const dn of [...v.tbl.multi]) if (!live.has(dn)) v.tbl.multi.delete(dn);
  const columns = [
    { id: 'marca', label: '', noExport: true, node: r => h('input', { type: 'checkbox', checked: v.tbl.multi.has(r.dn), 'aria-label': `Marcar ${r.name}`,
      onclick: e => { e.stopPropagation(); if (e.target.checked) v.tbl.multi.add(r.dn); else v.tbl.multi.delete(r.dn); changed(); } }) },
    { id: 'nombre', label: 'Nombre', get: r => ({ t: r.name }) },
    { id: 'cuenta', label: 'Cuenta', mono: true, get: r => ({ t: r.sam || '' }) },
    { id: 'tipo', label: 'Tipo', get: r => ({ t: KIND[r.kind] || r.kind }) },
    { id: 'borrado', label: 'Borrado', get: r => ({ t: r.deleted || '—', k: r.deletedIso || '' }) },
    { id: 'purga', label: 'Se purga', get: r => ({ t: r.purge ? `${r.purge} (${r.daysLeft} d)` : '—', k: String(r.daysLeft ?? 99999).padStart(6, '0'), tone: r.daysLeft != null && r.daysLeft <= 14 ? 'warn' : null }) },
    { id: 'origen', label: 'OU de origen', get: r => ({ t: r.parentMissing ? `${r.lastParentPath} (ya no existe)` : r.lastParentPath, tone: r.parentMissing ? 'bad' : null }) },
    { id: 'descripcion', label: 'Descripción', get: r => ({ t: r.description || '' }) },
    { id: 'acc', label: '', noExport: true, node: r => h('span', { class: 'row', style: { gap: '4px', justifyContent: 'flex-end', flexWrap: 'nowrap', whiteSpace: 'nowrap' } },
      h('button', { class: 'btn sm pri', onclick: e => { e.stopPropagation(); restoreRows([r]); } }, icon('undo', 13), 'Restaurar'),
      h('button', { class: 'btn sm', title: 'Restaurar en otra OU de tu ámbito…', 'aria-label': `Restaurar ${r.name} en otra OU`, onclick: async e => {
        e.stopPropagation();
        const t = await pickOu(`¿En qué OU restauro «${r.name}»?`);
        if (t) restoreRows([r], { ...t, force: true });
      } }, icon('ou', 13))) },
  ];
  const marked = () => rows.filter(r => v.tbl.multi.has(r.dn));
  const nm = marked().length;
  const toolbar = [
    h('button', { class: 'btn', onclick: () => { if (nm === rows.length) v.tbl.multi.clear(); else rows.forEach(r => v.tbl.multi.add(r.dn)); changed(); } }, nm === rows.length && nm ? 'Desmarcar todos' : 'Marcar todos'),
    h('button', { class: 'btn pri', onclick: () => { const m = marked(); if (!m.length) return toast('Marca al menos uno con las casillas', true); restoreRows(m); } }, icon('undo', 14), nm ? `Restaurar los marcados (${nm})` : 'Restaurar los marcados'),
    h('button', { class: 'btn', onclick: async () => {
      const m = marked(); if (!m.length) return toast('Marca al menos uno con las casillas', true);
      const t = await pickOu(`¿En qué OU restauro los ${m.length} marcados?`);
      if (t) restoreRows(m, { ...t, force: true });
    } }, icon('ou', 14), 'Marcados en otra OU…'),
  ];
  out.append(dataTable(v.tbl, columns, rows, {
    toolbar,
    emptyText: all.length ? 'Nada en este grupo.' : 'No hay usuarios ni equipos de tu ámbito en la papelera.',
    countSuffix: d.hiddenOutside ? (d.hiddenOutside === 1 ? '1 borrado de fuera de tu ámbito no se muestra' : `${d.hiddenOutside} borrados de fuera de tu ámbito no se muestran`) : (d.truncated ? 'lista cortada por el máximo de resultados' : ''),
    exportTitle: 'Papelera de AD', exportable: true,
  }));
  return out;
}

