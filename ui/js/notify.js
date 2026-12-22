// Avisos en la barra superior: cada pocos minutos se comprueba si hay cuentas bloqueadas nuevas en el ámbito.
import { call } from './api.js';
import { h, icon, toast, errText, fmtDate } from './dom.js';
import { S, changed } from './state.js';
import { prefs } from './prefs.js';
import { openDetail } from './detail.js';
import { unlockObj } from './admin.js';
import { showMenu } from './ctxmenu.js';
import { updateMenuItems } from './updates.js';
import { loadLockLog, originOf } from './lockouts.js';

const N = () => (S.notes ||= { list: [], seen: null, unread: 0, timer: null, last: null, error: null, running: false });

/** Arranca (o reinicia con el intervalo de Ajustes) la comprobación periódica. */
export function startNotify() {
  const n = N();
  clearInterval(n.timer);
  n.timer = null;
  if (!prefs().notify) return;
  n.timer = setInterval(check, Math.max(1, prefs().notifyMinutes) * 60000);
  setTimeout(check, 4000);
}

/** Al cambiar de OU se empieza de cero (sin avisar de lo que ya estaba bloqueado). */
export function resetNotify() { const n = N(); n.seen = null; n.lapsSeen = null; n.list = []; n.unread = 0; }

export async function check() {
  const n = N();
  if (n.running || !S.domain || !prefs().notify) return;
  const preset = S.predefined.find(p => p.id === 'u_bloqueados');
  if (!preset) return;
  n.running = true;
  try {
    const spec = { ...structuredClone(preset.spec), scope: { type: 'managed' }, columns: ['nombre', 'cuenta'], rawFilter: null };
    const r = await call('run_query', { spec });
    const now = new Map(r.rows.map(x => [x.dn.toLowerCase(), { dn: x.dn, name: x.cells[0]?.t || x.dn, account: x.cells[1]?.t || '' }]));
    const fresh = n.seen ? [...now.entries()].filter(([k]) => !n.seen.has(k)).map(([, v]) => v) : [];
    n.seen = new Set(now.keys());
    n.current = [...now.values()];
    n.last = new Date(); n.error = null;
    // El aviso dice desde qué equipo, si el controlador principal responde pronto.
    if (fresh.length) await Promise.race([loadLockLog({ force: true }), new Promise(r => setTimeout(r, 10000))]);
    for (const f of fresh) f.from = originOf(f.account)?.caller || '';
    if (fresh.length && prefs().winNotify?.locked) {
      winNotify(fresh.length === 1 ? 'Cuenta bloqueada' : `${fresh.length} cuentas bloqueadas nuevas`,
        fresh.length === 1 ? `${fresh[0].name} (${fresh[0].account}) se ha bloqueado${fresh[0].from ? ` desde ${fresh[0].from}` : ''}.` : fresh.slice(0, 5).map(f => f.name).join(', '));
    }
    await checkLaps(n);
    if (fresh.length) {
      for (const f of fresh) n.list.unshift({ ...f, at: new Date(), unread: true });
      n.list = n.list.slice(0, 50);
      n.unread = n.list.filter(x => x.unread).length;
      if (S.home) S.home.stale = true;
      toast(fresh.length === 1 ? `Cuenta bloqueada: ${fresh[0].name}${fresh[0].from ? ` (desde ${fresh[0].from})` : ''}` : `${fresh.length} cuentas bloqueadas nuevas`, {
        bad: true,
        action: fresh.length === 1 ? { label: 'Ver', fn: () => openDetail(fresh[0].dn) } : { label: 'Ver', fn: () => openBell() },
      });
    }
  } catch (e) { n.error = errText(e); }
  n.running = false;
  changed();
}

/** Aviso en el escritorio de Windows (en la demostración, simulado dentro de la ventana). */
export function winNotify(title, body) {
  return call('win_notify', { title, body }).catch(() => {});
}

/** Equipos con la contraseña LAPS caducada: avisa solo de los que no lo estaban en la comprobación anterior. */
async function checkLaps(n) {
  if (!prefs().winNotify?.laps) return;
  const preset = S.predefined.find(p => p.id === 'c_laps_caducado');
  if (!preset) return;
  try {
    const r = await call('run_query', { spec: { ...structuredClone(preset.spec), scope: { type: 'managed' }, columns: ['nombre'], rawFilter: null } });
    const now = new Map(r.rows.map(x => [x.dn.toLowerCase(), x.cells[0]?.t || x.dn]));
    const fresh = n.lapsSeen ? [...now.entries()].filter(([k]) => !n.lapsSeen.has(k)).map(([, v]) => v) : [];
    n.lapsSeen = new Set(now.keys());
    if (fresh.length) winNotify(fresh.length === 1 ? 'Contraseña LAPS caducada' : `${fresh.length} equipos con LAPS caducado`,
      fresh.length === 1 ? `${fresh[0]}: Windows no ha renovado la contraseña del administrador local.` : fresh.slice(0, 5).join(', '));
  } catch { /* se reintenta en la próxima comprobación */ }
}

/** Botón de campana de la cabecera. */
export function bellButton() {
  const n = N();
  const cur = n.current?.length || 0;
  return h('button', { class: 'iconbtn bell', 'aria-label': `Avisos${n.unread ? `: ${n.unread} sin ver` : ''}`,
    title: prefs().notify ? `Cuentas bloqueadas ahora: ${cur}${n.last ? ` · comprobado a las ${n.last.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : ''}` : 'Avisos desactivados en Ajustes',
    onclick: e => openBell(e.currentTarget) },
  icon('bell', 18), n.unread ? h('span', { class: 'n' }, String(n.unread)) : null);
}

function openBell(anchor) {
  const n = N();
  anchor ||= document.querySelector('.bell');
  const r = anchor?.getBoundingClientRect() || { right: innerWidth - 20, bottom: 60 };
  const items = [...updateMenuItems(), { header: prefs().notify ? `Cada ${prefs().notifyMinutes} min se buscan cuentas bloqueadas nuevas en tu ámbito` : 'Los avisos están desactivados (Ajustes › Apariencia y avisos)' }];
  if (n.error) items.push({ header: `Última comprobación con error: ${n.error}` });
  if (!n.list.length) items.push({ header: n.current?.length ? `Ninguna nueva. Bloqueadas ahora: ${n.current.length}` : 'Ninguna cuenta bloqueada nueva.' });
  for (const x of n.list.slice(0, 12)) {
    items.push({ label: `${x.unread ? '● ' : ''}${x.name}${x.from ? ` · ${x.from}` : ''} · ${fmtDate(x.at).split(' ')[1] || ''}`, icon: 'lock', onclick: () => openDetail(x.dn) });
  }
  const stillLocked = n.list.filter(x => n.seen?.has(x.dn.toLowerCase()));
  if (stillLocked.length) items.push('sep', { label: `Desbloquear las ${stillLocked.length} de la lista`, icon: 'unlock', onclick: async () => { for (const x of stillLocked) await unlockObj(x); check(); } });
  items.push('sep', { label: 'Comprobar ahora', icon: 'refresh', onclick: check });
  if (n.list.length) items.push({ label: 'Vaciar la lista', icon: 'trash', onclick: () => { n.list = []; n.unread = 0; changed(); } });
  n.list.forEach(x => { x.unread = false; });
  n.unread = 0;
  showMenu(r.right - 320, r.bottom + 6, items, anchor);
  anchor?.querySelector('.n')?.remove();
}
