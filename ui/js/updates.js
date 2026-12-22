// Aviso de versiones nuevas publicadas en GitHub Releases. Solo avisa: no descarga ni instala nada.
import { call, isDemo } from './api.js';
import { h, icon, toast, errText } from './dom.js';
import { S, changed } from './state.js';
import { prefs, setPref } from './prefs.js';

const REPO = 'marianoog1969/gestion-ad';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES = `https://github.com/${REPO}/releases`;
const EVERY = 6 * 3600000;

// state: null | 'ok' | 'offline' | 'noaccess' | 'badtoken' | 'none' | 'limit' | 'error'
const U = () => (S.updates ||= { latest: null, state: null, at: null, hasToken: false, running: null, timer: null });

/** Compara «1.10.0» con «v1.9.2». Devuelve >0 si a es más nueva, 0 si son iguales. */
export function cmpVersion(a, b) {
  const parts = v => (String(v).match(/\d+(?:\.\d+)*/)?.[0] || '0').split('.').map(Number);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

const enabled = () => prefs().updates !== false;

/** La versión publicada, solo si es más nueva que la instalada. */
export function newVersion() {
  const l = S.updates?.latest;
  return l && cmpVersion(l.version, S.version) > 0 ? l : null;
}

/**
 * El repositorio es público: se pregunta sin token. El token guardado, si lo hay, solo se usa cuando GitHub
 * no deja verlo así (repositorio privado o límite de consultas de la red).
 */
async function fetchLatest(token) {
  const r = await ask(null);
  return token && ['noaccess', 'limit'].includes(r.state) ? ask(token) : r;
}

/** Pregunta a GitHub por la última versión publicada (sin borradores ni versiones preliminares). */
async function ask(token) {
  if (isDemo()) return { state: 'ok', latest: await call('demo_release') };
  let r;
  try {
    r = await fetch(API, { cache: 'no-store', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch { return { state: 'offline' }; }
  if (r.status === 401) return { state: 'badtoken' };
  // GitHub responde 404 tanto si no hay permiso sobre un repositorio privado como si no hay versiones.
  if (r.status === 404) return { state: token ? 'none' : 'noaccess' };
  if (r.status === 403 || r.status === 429) return { state: 'limit' };
  if (!r.ok) return { state: 'error' };
  let j;
  try { j = await r.json(); } catch { return { state: 'error' }; }
  if (!j?.tag_name) return { state: 'error' };
  return { state: 'ok', latest: { version: j.tag_name.replace(/^v/i, ''), name: j.name || j.tag_name, notes: j.body || '', date: j.published_at, url: j.html_url || RELEASES } };
}

/** Comprueba en silencio; el resultado se ve en Ajustes. Avisa una sola vez de cada versión. */
export function checkUpdates() {
  const u = U();
  u.running ||= (async () => {
    try {
      const token = await call('update_token').catch(() => null);
      u.hasToken = !!token;
      const r = await fetchLatest(token);
      // Sin red se conserva lo que ya se sabía.
      if (r.state !== 'offline') u.latest = r.latest || null;
      u.state = r.state; u.at = new Date();
      const n = newVersion();
      if (n && enabled() && prefs().updateSeen !== n.version) {
        setPref('updateSeen', n.version);
        toast(`Hay una versión nueva de Consola AD: ${n.version}`, { ms: 12000, action: { label: 'Ver novedades', fn: showUpdate } });
      }
    } finally { u.running = null; }
    changed();
  })();
  return u.running;
}

/** Al arrancar y después cada seis horas, si está activado en Ajustes. */
export function startUpdates() {
  const u = U();
  clearInterval(u.timer);
  u.timer = null;
  if (!enabled()) return;
  u.timer = setInterval(checkUpdates, EVERY);
  setTimeout(() => { if (enabled()) checkUpdates(); }, 5000);
}

const openPage = url => call('open_release', { url }).catch(e => toast(errText(e), true));
export const openReleases = () => openPage(RELEASES);
const day = d => (d ? new Date(d).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');

/** Marca de la cabecera: solo aparece cuando hay una versión más nueva. */
export function updateChip() {
  const n = enabled() && newVersion();
  return n ? h('button', { class: 'chip updchip', title: `Versión ${n.version} disponible (tienes la ${S.version}). Pulsa para ver las novedades.`, 'aria-label': `Versión ${n.version} disponible. Ver novedades`, onclick: showUpdate },
    icon('download', 13), h('span', null, `Nueva ${n.version}`)) : null;
}

/** Novedades de la versión publicada, con enlace a su página. */
export function showUpdate() {
  const n = newVersion();
  if (!n) return;
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc, true); };
  const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const go = h('button', { class: 'btn pri', onclick: () => { openPage(n.url); close(); } }, 'Abrir en GitHub');
  const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) close(); } },
    h('div', { class: 'card modal upd', role: 'dialog', 'aria-label': `Versión ${n.version} disponible` },
      h('h2', { style: { fontSize: '17px' } }, `Versión ${n.version} disponible`),
      h('div', { class: 'small muted' }, `Tienes la ${S.version}.${n.date ? ` Publicada el ${day(n.date)}.` : ''}`),
      h('div', { class: 'updnotes', tabindex: 0 }, n.notes.trim() || 'Esta versión se publicó sin notas.'),
      h('div', { class: 'small muted' }, 'La consola no descarga ni instala nada.'),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn ghost', onclick: close }, 'Ahora no'), go)));
  document.addEventListener('keydown', esc, true);
  document.getElementById('app').append(ov);
  go.focus();
}

/** Entradas para el menú de la campana. */
export function updateMenuItems() {
  if (!enabled()) return [];
  const n = newVersion();
  if (n) return [{ label: `Versión ${n.version} disponible`, icon: 'download', onclick: showUpdate }, 'sep'];
  if (['noaccess', 'badtoken'].includes(S.updates?.state)) {
    return [{ label: S.updates.state === 'badtoken' ? 'Versiones nuevas: el token ha caducado' : 'Versiones nuevas: GitHub no las enseña', icon: 'download', onclick: () => { S.view = 'settings'; S.detail = null; changed(); } }, 'sep'];
  }
  return [];
}

/** Resultado de la última comprobación, en una frase. */
export function updateStatus() {
  const u = U();
  if (u.running) return 'Comprobando…';
  const at = u.at ? ` (${u.at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })})` : '';
  const n = newVersion();
  return ({
    ok: n ? `Hay una versión nueva: ${n.version}${at}` : `Tienes la última versión publicada${at}`,
    offline: `No se pudo contactar con GitHub${at}. Se volverá a intentar.`,
    noaccess: `GitHub no enseña versiones publicadas${at}. Si el repositorio es privado, hace falta un token.`,
    badtoken: `GitHub rechaza el token: ha caducado o se ha revocado${at}`,
    none: `El token no da acceso al repositorio, o no hay versiones publicadas${at}`,
    limit: `GitHub ha limitado las consultas desde esta red${at}. Se volverá a intentar.`,
    error: `GitHub no respondió bien${at}. Se volverá a intentar.`,
  })[u.state] || 'Todavía no se ha comprobado';
}

/** Tarjeta de Ajustes. */
export function updatesCard(line) {
  const u = U();
  const on = enabled();
  const box = h('input', { class: 'input', type: 'password', autocomplete: 'off', spellcheck: false, style: { width: '320px' }, 'aria-label': 'Token de lectura de GitHub',
    placeholder: u.hasToken ? 'Guardado. Pega otro para cambiarlo' : 'github_pat_…', onkeydown: e => { if (e.key === 'Enter') save(); } });
  const save = async () => {
    const token = box.value.trim();
    if (!token) { toast('Pega primero el token.', true); return; }
    // Solo se guarda si GitHub lo acepta para este repositorio.
    const r = await ask(token);
    if (r.state !== 'ok') {
      toast({ badtoken: 'GitHub rechaza ese token.', none: 'Ese token no da acceso a las versiones del repositorio.', offline: 'No se pudo contactar con GitHub: el token no se ha guardado.' }[r.state] || 'GitHub no respondió bien: el token no se ha guardado.', true);
      return;
    }
    try { await call('update_token_save', { token }); box.value = ''; toast('Token guardado'); await u.running; await checkUpdates(); }
    catch (e) { toast(errText(e), true); }
  };
  const remove = async () => {
    try { await call('update_token_save', { token: '' }); toast('Token borrado'); await u.running; await checkUpdates(); }
    catch (e) { toast(errText(e), true); }
  };
  return h('div', { class: 'card', id: 'versiones' }, h('h3', null, 'Versiones nuevas'),
    line('Avisar de versiones nuevas', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on, onchange: e => { setPref('updates', e.target.checked); startUpdates(); changed(); } }), 'Activado'),
      'Al abrir la consola y cada 6 horas mira las versiones publicadas en GitHub. No descarga ni instala nada.'),
    line('Estado', h('div', { class: 'row' }, h('span', { class: 'small' }, updateStatus()),
      h('button', { class: 'btn sm', disabled: !!u.running, onclick: () => { checkUpdates(); changed(); } }, icon('refresh', 13), 'Comprobar ahora'),
      newVersion() ? h('button', { class: 'btn sm', onclick: showUpdate }, 'Ver novedades') : null)),
    line('Token de GitHub (opcional)', h('div', { class: 'row' }, box, h('button', { class: 'btn sm', onclick: save }, 'Guardar token'),
      u.hasToken ? h('button', { class: 'btn sm ghost', onclick: remove }, 'Borrar') : null),
      'No hace falta: el repositorio es público. Solo sirve si vuelve a ser privado. Cómo crearlo: Manual › Versiones nuevas.'));
}
