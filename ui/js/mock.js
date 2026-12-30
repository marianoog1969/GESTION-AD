// Datos ficticios para ver la interfaz sin Tauri ni dominio (abrir index.html en un navegador).
// No se usa nunca dentro de la aplicación de escritorio.

const DOM = 'DC=corp,DC=local';
const OUS = [
  ['Sedes', 1, false], ['Sede Norte', 2, true], ['Usuarios', 3, true], ['Equipos', 3, true], ['Grupos', 3, true],
  ['Sede Sur', 2, false], ['Servicios Centrales', 1, false], ['Admins TI', 1, false],
];
const ouDn = {
  'Sedes': `OU=Sedes,${DOM}`, 'Sede Norte': `OU=Sede Norte,OU=Sedes,${DOM}`,
  'Usuarios': `OU=Usuarios,OU=Sede Norte,OU=Sedes,${DOM}`, 'Equipos': `OU=Equipos,OU=Sede Norte,OU=Sedes,${DOM}`,
  'Grupos': `OU=Grupos,OU=Sede Norte,OU=Sedes,${DOM}`, 'Sede Sur': `OU=Sede Sur,OU=Sedes,${DOM}`,
  'Servicios Centrales': `OU=Servicios Centrales,${DOM}`, 'Admins TI': `OU=Admins TI,${DOM}`,
};
const MANAGED = ouDn['Sede Norte'];
const day = 86400000;
const now = Date.now();
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pickOne = a => a[Math.floor(rnd() * a.length)];

const NAMES = ['Ana García López', 'Bruno Martín Ruiz', 'Carmen Ortega Díaz', 'David Navarro Gil', 'Elena Romero Sanz', 'Francisco Herrera Vidal', 'Gloria Iglesias Moreno', 'Héctor Molina Castro', 'Irene Prieto Lozano', 'Javier Cano Rubio', 'Laura Méndez Soler', 'Manuel Vega Pastor', 'Nuria Campos Reyes', 'Óscar Fuentes Marín', 'Paula Serrano Calvo', 'Raúl Domínguez Peña', 'Sara Ibáñez Crespo', 'Tomás León Garrido', 'Úrsula Pardo Nieto', 'Víctor Rojas Medina', 'Pablo García Ferrer', 'Marta Lorenzo Gallego', 'Diego Santos Vicente', 'Lucía Benítez Mora'];
const DEPTS = ['Contabilidad', 'Compras', 'Personal', 'Mantenimiento', 'Administración', 'Informática'];
const users = NAMES.map((n, i) => {
  const [g, s1] = n.split(' ');
  const sam = (g[0] + s1).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const ou = i >= 20 ? (i % 2 ? 'Servicios Centrales' : 'Sede Sur') : 'Usuarios';
  const last = i === 3 ? 87 : i === 4 ? 75 : i === 13 ? 140 : i === 17 ? null : Math.floor(rnd() * 6);
  return {
    kind: 'user', dn: `CN=${n},${ouDn[ou]}`, name: n, sam, mail: `${sam}@corp.local`, dept: pickOne(DEPTS), title: pickOne(['Técnico', 'Administrativo', 'Jefe de sección', 'Auxiliar']),
    disabled: i === 4 || i === 13, locked: i === 0, neverExp: i === 2 || i === 9, pwdDays: Math.floor(rnd() * 120), last: last === null ? null : now - last * day,
    created: now - (30 + Math.floor(rnd() * 900)) * day, groups: [],
  };
});
const OS = ['Windows 11 Pro', 'Windows 11 Pro', 'Windows 10 Pro', 'Windows Server 2022 Standard'];
const computers = Array.from({ length: 18 }, (_, i) => {
  const name = i < 14 ? `PC-NOR-${String(i + 1).padStart(3, '0')}` : `SRV-SUR-0${i - 13}`;
  const ou = i < 14 ? 'Equipos' : 'Sede Sur';
  return { kind: 'computer', dn: `CN=${name},${ouDn[ou]}`, name, sam: name + '$', os: i >= 14 ? OS[3] : pickOne(OS.slice(0, 3)), ver: '10.0 (22631)', dns: `${name.toLowerCase()}.corp.local`, disabled: i === 6, last: now - (i === 5 ? 120 : Math.floor(rnd() * 10)) * day, created: now - 400 * day, groups: [] };
});
// LAPS ficticio: Windows LAPS (algunos cifrados), heredado, sin LAPS y alguno caducado.
computers.forEach((c, i) => {
  c.laps = i % 7 === 3 ? null : { kind: i % 3 === 0 ? 'legacy' : 'windows', enc: i % 2 === 0, exp: now + (i === 5 || i === 9 ? -6 : 4 + (i % 25)) * day, pw: `Mx${(i * 7919).toString(36)}-Kq${i}#vT${(i * 31) % 97}`, upd: now - (26 - (i % 25)) * day };
});
// Cuenta creada y nunca unida, y un conflicto de replicación con el mismo nombre que otro equipo.
computers.push({ kind: 'computer', dn: `CN=PC-NOR-020,${ouDn.Equipos}`, name: 'PC-NOR-020', sam: 'PC-NOR-020$', os: '', ver: '', dns: '', disabled: false, last: null, created: now - 45 * day, groups: [], laps: null, desc: 'Preparado para el aula 3' });
computers.push({ kind: 'computer', dn: `CN=PC-NOR-004\\0ACNF:8a1f,${ouDn.Equipos}`, name: 'PC-NOR-004', sam: 'PC-NOR-004CNF$', os: 'Windows 10 Pro', ver: '10.0 (19045)', dns: 'pc-nor-004.corp.local', disabled: false, last: now - 200 * day, created: now - 900 * day, groups: [], laps: null });
const groups = ['GG-Contabilidad-Norte', 'GG-Compras-Norte', 'GG-Impresoras-Norte', 'GG-VPN', 'GL-Carpeta-Compartida', 'GG-Vacío-Pruebas'].map((name, i) => ({
  kind: 'group', dn: `CN=${name},${ouDn[i < 3 || i === 5 ? 'Grupos' : 'Servicios Centrales']}`, name, sam: name, security: i !== 4, scope: name.startsWith('GL') ? 'Dominio local' : 'Global', members: [], created: now - 600 * day,
}));
users.forEach((u, i) => {
  const g = groups[u.dept === 'Contabilidad' ? 0 : u.dept === 'Compras' ? 1 : 2];
  g.members.push(u.dn); u.groups.push(g.dn);
  if (i % 3 === 0) { groups[3].members.push(u.dn); u.groups.push(groups[3].dn); }
});
// Oficinas de ejemplo (para editar campos en bloque).
users.filter(u => u.dn.includes('OU=Usuarios,OU=Sede Norte')).forEach((u, i) => { u.office = ['Planta baja', 'Planta 1', 'Planta 2'][i % 3]; });
const ous = OUS.map(([name, depth, w]) => ({ kind: 'ou', dn: ouDn[name], name, depth, writable: w }));
const ALL = [...users, ...computers, ...groups, ...ous];
// Papelera de AD ficticia: lo borrado guarda el objeto entero para poder restaurarlo.
const RECYCLE_DAYS = 180;
const recycle = [];
const toRecycle = (o, deletedAt, parentMissing = false) => {
  const parent = o.dn.split(/(?<!\\),/).slice(1).join(',');
  recycle.push({ o, deletedAt, parent, parentMissing, delDn: `CN=${o.name}\\0ADEL:${Math.floor(rnd() * 1e8).toString(16)},CN=Deleted Objects,${DOM}` });
};
[
  [{ kind: 'user', dn: `CN=Rosa Gil Navarro,${ouDn.Usuarios}`, name: 'Rosa Gil Navarro', sam: 'rgil', mail: 'rgil@corp.local', dept: 'Personal', title: 'Administrativo', disabled: true, locked: false, neverExp: false, pwdDays: 40, last: now - 50 * day, created: now - 700 * day, groups: [], desc: 'Baja por traslado' }, 3],
  [{ kind: 'user', dn: `CN=Alberto Soto Ramos,${ouDn.Usuarios}`, name: 'Alberto Soto Ramos', sam: 'asoto', mail: 'asoto@corp.local', dept: 'Compras', title: 'Técnico', disabled: false, locked: false, neverExp: false, pwdDays: 12, last: now - 2 * day, created: now - 300 * day, groups: [] }, 0.2],
  [{ kind: 'computer', dn: `CN=PC-NOR-031,${ouDn.Equipos}`, name: 'PC-NOR-031', sam: 'PC-NOR-031$', os: 'Windows 10 Pro', ver: '10.0 (19045)', dns: 'pc-nor-031.corp.local', disabled: true, last: now - 200 * day, created: now - 1500 * day, groups: [], laps: null, desc: 'Aula 2' }, 170],
  [{ kind: 'computer', dn: `CN=PC-NOR-044,OU=Portátiles,${ouDn['Sede Norte']}`, name: 'PC-NOR-044', sam: 'PC-NOR-044$', os: 'Windows 11 Pro', ver: '10.0 (22631)', dns: 'pc-nor-044.corp.local', disabled: false, last: now - 20 * day, created: now - 400 * day, groups: [], laps: null }, 25, true],
  [{ kind: 'user', dn: `CN=Inés Cabrera Luna,${ouDn['Sede Sur']}`, name: 'Inés Cabrera Luna', sam: 'icabrera', mail: '', dept: 'Personal', title: '', disabled: true, locked: false, neverExp: false, pwdDays: 1, last: null, created: now - 90 * day, groups: [] }, 10],
].forEach(([o, d, miss]) => toRecycle(o, now - d * day, miss));

const under = (dn, base) => dn.toLowerCase() === base.toLowerCase() || dn.toLowerCase().endsWith(',' + base.toLowerCase());
const scopeDns = () => [cfg.managedOu, ...((cfg.extraOus || {})[(cfg.managedOu || '').toLowerCase()] || []).map(o => o.dn)].filter(Boolean);
const inScope = dn => scopeDns().some(b => under(dn, b));
const fmt = t => t ? new Date(t).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const ouPath = dn => dn.split(',').slice(1).filter(x => !x.startsWith('DC=')).map(x => x.split('=')[1]).reverse().join(' › ');
const rdn = dn => dn.split(',')[0].split('=')[1];

// BitLocker ficticio: claves por equipo (algunos sin clave).
const hex = n => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16).toUpperCase()).join('');
const blKeys = [];
computers.forEach((c, i) => {
  const n = i % 5 === 2 ? 0 : i % 4 === 0 ? 2 : 1;
  for (let k = 0; k < n; k++) {
    const id = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
    const t = now - (40 + k * 200 + i * 3) * day;
    blKeys.push({ dn: `CN=${new Date(t).toISOString().slice(0, 19)}-01:00{${id}},${c.dn}`, computerDn: c.dn, computer: c.name, keyId: id, volumeId: `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`, created: { t: fmt(t), k: new Date(t).toISOString() }, pw: Array.from({ length: 8 }, () => String(Math.floor(rnd() * 720000)).padStart(6, '0')).join('-') });
  }
});
const blPublic = k => { const { pw, ...rest } = k; return { ...rest, inManaged: inScope(k.computerDn) }; };

function status(o) {
  const c = o.kind === 'computer';
  if (o.disabled) return { t: c ? 'Deshabilitado' : 'Deshabilitada', tone: 'neu' };
  if (o.locked) return { t: 'Bloqueada', tone: 'bad' };
  if (!o.last) return { t: 'Nunca ha iniciado sesión', tone: 'warn' };
  const d = Math.floor((now - o.last) / day);
  if (d > cfg.inactiveDays) return { t: `${c ? 'Inactivo' : 'Inactiva'} · ${d} días`, tone: 'warn' };
  if (o.neverExp) return { t: 'Contraseña no caduca', tone: 'warn' };
  return { t: c ? 'Activo' : 'Activa', tone: 'ok' };
}

function cell(col, o) {
  switch (col) {
    case 'nombre': return { t: o.name };
    case 'cuenta': return { t: o.sam || '' };
    case 'correo': return { t: o.mail || '' };
    case 'upn': return { t: o.mail || '' };
    case 'departamento': return { t: o.dept || '' };
    case 'cargo': return { t: o.title || '' };
    case 'so': return { t: o.os || '' };
    case 'so_version': return { t: o.ver || '' };
    case 'dns': return { t: o.dns || '' };
    case 'estado': return status(o);
    case 'descripcion': return { t: o.desc || '' };
    case 'laps_caduca': return o.laps ? { t: fmt(o.laps.exp), k: new Date(o.laps.exp).toISOString() } : { t: 'Sin LAPS' };
    case 'ultimo_inicio': return o.last ? { t: fmt(o.last), k: new Date(o.last).toISOString() } : { t: 'Nunca', k: '0' };
    case 'pwd_edad': return o.neverExp ? { t: 'No caduca', tone: 'warn' } : { t: `${o.pwdDays} días`, k: String(o.pwdDays).padStart(8, '0') };
    case 'creado': return { t: fmt(o.created), k: new Date(o.created).toISOString() };
    case 'ou': return { t: ouPath(o.dn) };
    case 'dn': return { t: o.dn };
    case 'tipo_grupo': return { t: `${o.security ? 'Seguridad' : 'Distribución'} · ${o.scope}` };
    case 'miembros': return { t: String(o.members.length), k: String(o.members.length).padStart(8, '0') };
    case 'grupos': return { t: String(o.groups?.length || 0) };
    default: return { t: '' };
  }
}

function matches(o, c) {
  const val = (c.value || '').toLowerCase();
  const text = { nombre: o.name, cuenta: o.sam, correo: o.mail, departamento: o.dept, cargo: o.title, so: o.os, descripcion: '' }[c.field];
  switch (c.op) {
    case 'contains': return (text || '').toLowerCase().includes(val);
    case 'equals': return (text || '').toLowerCase() === val;
    case 'notEquals': return c.field === 'miembro_de' ? !(o.groups || []).includes(c.value) : (text || '').toLowerCase() !== val;
    case 'startsWith': return (text || '').toLowerCase().startsWith(val);
    case 'endsWith': return (text || '').toLowerCase().endsWith(val);
    case 'present': return c.field === 'ultimo_inicio' ? !!o.last : !!text;
    case 'absent': return c.field === 'ultimo_inicio' ? !o.last : c.field === 'gestor' ? true : !text;
    case 'isTrue': case 'isFalse': {
      const v = { deshabilitada: o.disabled, pwd_no_caduca: o.neverExp, tiene_miembros: o.members?.length > 0, seguridad: o.security }[c.field] || false;
      return c.op === 'isTrue' ? v : !v;
    }
    case 'olderThan': { const t = c.field === 'creado' ? o.created : o.last; return !t || (now - t) / day > +c.value; }
    case 'newerThan': { const t = c.field === 'creado' ? o.created : o.last; return !!t && (now - t) / day < +c.value; }
    case 'memberOf': case 'memberOfNested': return (o.groups || []).includes(c.value);
    default: return true;
  }
}

const defaults = {
  user: ['nombre', 'cuenta', 'departamento', 'estado', 'ultimo_inicio', 'pwd_edad', 'ou'],
  computer: ['nombre', 'cuenta', 'so', 'estado', 'ultimo_inicio', 'ou'],
  group: ['nombre', 'cuenta', 'tipo_grupo', 'miembros', 'ou'],
  ou: ['nombre', 'descripcion', 'ou'],
};
const LABELS = { nombre: 'Nombre', cuenta: 'Cuenta', upn: 'Inicio de sesión (UPN)', correo: 'Correo', departamento: 'Departamento', cargo: 'Cargo', so: 'Sistema operativo', so_version: 'Versión SO', dns: 'Nombre DNS', laps_caduca: 'LAPS caduca', estado: 'Estado', ultimo_inicio: 'Último inicio (replicado)', pwd_edad: 'Edad contraseña', creado: 'Creado', ou: 'OU', dn: 'DN', tipo_grupo: 'Tipo de grupo', miembros: 'Miembros', grupos: 'Nº grupos', descripcion: 'Descripción' };
const MONO = new Set(['cuenta', 'upn', 'dns', 'so_version', 'dn']);
const COLS_BY_KIND = {
  user: ['nombre', 'cuenta', 'upn', 'correo', 'departamento', 'cargo', 'descripcion', 'estado', 'ultimo_inicio', 'pwd_edad', 'grupos', 'creado', 'ou', 'dn'],
  computer: ['nombre', 'cuenta', 'so', 'so_version', 'dns', 'descripcion', 'estado', 'ultimo_inicio', 'grupos', 'creado', 'ou', 'dn'],
  group: ['nombre', 'cuenta', 'correo', 'tipo_grupo', 'miembros', 'descripcion', 'creado', 'ou', 'dn'],
  ou: ['nombre', 'descripcion', 'creado', 'ou', 'dn'],
};
const F = (id, label, type, kinds) => ({ id, label, kind: { type }, kinds });
const FIELDS = [
  F('nombre', 'Nombre', 'text', 'ucgo'), F('cuenta', 'Cuenta (sAMAccountName)', 'text', 'ucg'), F('correo', 'Correo', 'text', 'ug'),
  F('departamento', 'Departamento', 'text', 'u'), F('cargo', 'Cargo', 'text', 'u'), F('so', 'Sistema operativo', 'text', 'c'),
  F('descripcion', 'Descripción', 'text', 'ucgo'), F('deshabilitada', 'Deshabilitada', 'uacFlag', 'uc'), F('pwd_no_caduca', 'Contraseña no caduca', 'uacFlag', 'u'),
  F('ultimo_inicio', 'Último inicio (replicado)', 'fileTime', 'uc'), F('creado', 'Creado', 'genTime', 'ucgo'),
  F('miembro_de', 'Miembro del grupo', 'memberOf', 'ucg'), F('tiene_miembros', 'Tiene miembros', 'hasMembers', 'g'), F('seguridad', 'Grupo de seguridad', 'groupSecurity', 'g'),
];
const K = { user: 'u', computer: 'c', group: 'g', ou: 'o' };

let cfg = { managedOu: null, managedOuLabel: null, serverOverride: null, useLdaps: false, pageSize: 500, maxResults: 20000, inactiveDays: 90, theme: 'system', pdfStyle: 'sencillo', cacheOn: true, cacheMinutes: 5, exportSave: 'descargas', pdfOpen: true, exportOpen: false, columns: {}, recentOus: [], extraOus: {} };
try { Object.assign(cfg, JSON.parse(localStorage.getItem('consola-ad-demo-cfg') || '{}')); } catch { /* sin almacenamiento */ }
const persist = () => { try { localStorage.setItem('consola-ad-demo-cfg', JSON.stringify(cfg)); } catch { /* nada */ } };
let saved = [];
const audit = [];
const domain = {
  locator: { dnsDomain: 'corp.local', dcFqdn: 'dc01.corp.local', dcSite: 'Sede-Norte', clientSite: 'Sede-Norte', sessionUser: 'CORP\\admin.lperez', source: 'windows' },
  defaultNc: DOM, configNc: `CN=Configuration,${DOM}`, netbios: 'CORP', server: 'dc01.corp.local', identity: 'CORP\\admin.lperez',
  userDn: `CN=Luis Pérez (admin),${ouDn['Admins TI']}`, channel: 'Kerberos · LDAP sellado', connectMs: 38,
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const P = (id, label, kind, conditions = [], post = null, columns = []) => ({ id, label, kind, spec: { kind, scope: { type: 'managed' }, matchAll: true, conditions, rawFilter: null, columns, post } });
const C = (field, op, value = '') => ({ field, op, value });

const lapsState = c => {
  if (!c.laps) return { t: 'Sin LAPS', tone: 'bad' };
  if (c.laps.exp < now) return { t: `Caducada hace ${Math.floor((now - c.laps.exp) / day)} días`, tone: 'warn' };
  return { t: 'Vigente', tone: 'ok' };
};
const lapsLabel = c => !c.laps ? 'Sin LAPS' : c.laps.kind === 'legacy' ? 'LAPS heredado' : 'Windows LAPS';
const lapsDetail = (c, reveal) => ({
  dn: c.dn, name: c.name, kind: c.laps ? c.laps.kind : 'none', kindLabel: lapsLabel(c), encrypted: !!c.laps?.enc && c.laps.kind === 'windows',
  current: reveal && c.laps ? { account: c.laps.kind === 'windows' ? 'Administrador' : null, password: c.laps.pw, updated: c.laps.kind === 'windows' ? fmt(c.laps.upd) : null } : null,
  history: reveal && c.laps?.kind === 'windows' && c.laps.enc ? [1, 2].map(k => ({ account: 'Administrador', password: `Old${k}-${c.laps.pw.slice(2, 9)}`, updated: fmt(c.laps.upd - k * 30 * day) })) : [],
  expires: c.laps ? fmt(c.laps.exp) : null, state: lapsState(c),
  note: reveal && !c.laps ? 'Este equipo no tiene contraseña LAPS en el directorio.' : null, canRotate: !!c.laps && inScope(c.dn),
});
const mustManage = dn => {
  const o = ALL.find(x => x.dn === dn);
  if (!o) throw 'el objeto ya no existe';
  if (!inScope(dn)) throw 'Permiso denegado: el objeto está fuera de tu ámbito: solo lectura';
  return o;
};
const bus = {};
let cancelFlag = false;
// Historial de sesiones (en la app real va a SQLite; aquí, al almacenamiento local).
const HKEY = 'consola-ad-demo-hist';
const hist = (() => { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch { return []; } })();
function recordSessions(hosts) {
  const now = new Date().toISOString();
  for (const h of hosts.filter(x => !x.error)) for (const u of h.users) {
    const k = hist.find(x => x.computerDn === h.dn.toLowerCase() && x.account === u.account.toLowerCase());
    if (k) { k.lastSeen = now; k.times++; } else hist.push({ computerDn: h.dn.toLowerCase(), computer: h.name, account: u.account.toLowerCase(), userDn: u.dn, userName: u.name, firstSeen: now, lastSeen: now, times: 1 });
  }
  try { localStorage.setItem(HKEY, JSON.stringify(hist)); } catch { /* sin almacenamiento */ }
}
export function listen(event, cb) { (bus[event] ||= new Set()).add(cb); return () => bus[event].delete(cb); }
const emit = (event, payload) => bus[event]?.forEach(cb => cb(payload));
const mockSessions = c => {
  if (c.disabled) return null;
  const i = computers.indexOf(c);
  if (i % 6 === 4) return { err: 'no responde en el puerto 445 (apagado, fuera de la red o cortafuegos)' };
  if (i % 9 === 7) return { err: 'acceso denegado: tu cuenta no es administradora en ese equipo' };
  const u = users.filter((_, k) => k % 14 === i % 14 || (i === 2 && k === 0));
  return { users: u.map(x => ({ account: `CORP\\${x.sam}`, dn: x.dn, name: x.name })) };
};
const hostResult = c => { const r = mockSessions(c) || { err: 'deshabilitado' }; return { dn: c.dn, name: c.name, host: c.dns, users: r.users || [], error: r.err || null, ms: r.err ? 1500 : 120 + Math.floor(rnd() * 400) }; };
// ---- acciones masivas (demo)
function mockCsv(text, name) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) throw 'el texto está vacío';
  const first = lines[0];
  const d = ['\t', ';', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = lines.map(l => l.split(d).map(x => x.trim().replace(/^"(.*)"$/, '$1')));
  return { headers: rows[0], rows: rows.slice(1), info: `${name} · UTF-8 · separador «${d === '\t' ? 'tab' : d}»` };
}
async function bulkProcess(table, plan, execute, progress) {
  const a = plan.action, out = [];
  const nh = table.headers.map(x => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());
  const col = (row, ...names) => { const i = nh.findIndex(x => names.includes(x)); return i >= 0 ? (row[i] || '').trim() : ''; };
  const group = a.group ? groups.find(g => g.dn === a.group) : null;
  if ((a.type === 'addToGroup' || a.type === 'removeFromGroup') && group && !inScope(group.dn)) throw 'Permiso denegado: el grupo está fuera de tu ámbito: solo lectura';
  if (a.parent && !inScope(a.parent)) throw 'Permiso denegado: la OU de destino está fuera de tu ámbito';
  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i], id = (row[plan.idColumn] || '').trim();
    const r = { line: i + 2, id, dn: null, name: id, status: 'ok', message: '', password: null };
    const skip = m => { r.status = 'skip'; r.message = m; };
    if (execute && cancelFlag) { skip('Cancelado: esta línea no se ha aplicado'); out.push(r); progress?.(i + 1, table.rows.length); continue; }
    try {
      if (!id) skip('línea sin identificador');
      else if (a.type === 'createUsers' || a.type === 'createComputers') {
        if (a.type === 'createUsers') {
          if (users.some(u => u.sam === id.toLowerCase())) throw `la cuenta ${id} ya existe`;
          r.name = `${col(row, 'nombre')} ${col(row, 'apellidos')}`.trim() || id;
          if (execute) { const o = { kind: 'user', dn: `CN=${r.name},${a.parent}`, name: r.name, sam: id.toLowerCase(), mail: '', dept: col(row, 'departamento'), title: col(row, 'cargo'), disabled: !a.enabled, locked: false, neverExp: false, pwdDays: 0, last: null, created: Date.now(), groups: [] }; users.push(o); ALL.push(o); r.dn = o.dn; r.message = 'creado'; if (!col(row, 'contrasena', 'password')) r.password = 'Zr8!' + Math.random().toString(36).slice(2, 12) + 'Q#'; }
          else r.message = `se creará en ${a.parent.split(',')[0].slice(3)}`;
        } else {
          const n = id.toUpperCase();
          if (computers.some(c => c.name === n)) throw `ya existe un equipo ${n} en el dominio`;
          if (execute) { const o = { kind: 'computer', dn: `CN=${n},${a.parent}`, name: n, sam: n + '$', os: '', ver: '', dns: '', disabled: false, last: null, created: Date.now(), groups: [], laps: null }; computers.push(o); ALL.push(o); r.dn = o.dn; r.message = 'creado'; }
          else r.message = `se creará en ${a.parent.split(',')[0].slice(3)}`;
        }
      } else {
        const lid = id.toLowerCase();
        const o = ALL.find(x => x.dn.toLowerCase() === lid || (x.sam || '').toLowerCase() === lid || (x.sam || '').toLowerCase() === lid + '$' || x.name.toLowerCase() === lid);
        if (!o) throw 'no se encuentra en el dominio';
        r.dn = o.dn; r.name = o.name;
        const okKind = { unlock: ['user'], resetPassword: ['user'], lapsRotate: ['computer'], enable: ['user', 'computer'], disable: ['user', 'computer'] }[a.type] || ['user', 'computer', 'group'];
        if (!okKind.includes(o.kind)) throw `no se puede aplicar a un objeto de tipo ${o.kind === 'group' ? 'grupo' : o.kind === 'user' ? 'usuario' : 'equipo'}`;
        if (!inScope(o.dn)) throw 'Permiso denegado: fuera de tu ámbito: solo lectura';
        if (a.type === 'unlock') { if (!o.locked) skip('no está bloqueada'); else { if (execute) o.locked = false; r.message = execute ? 'desbloqueada' : 'se desbloqueará'; } }
        else if (a.type === 'enable' || a.type === 'disable') { const want = a.type === 'enable'; if (o.disabled !== want) skip(want ? 'ya está habilitada' : 'ya está deshabilitada'); else { if (execute) o.disabled = !want; r.message = execute ? (want ? 'habilitada' : 'deshabilitada') : `se ${want ? 'habilitará' : 'deshabilitará'}`; } }
        else if (a.type === 'resetPassword') { const g = col(row, 'contrasena', 'password'); r.message = execute ? (g ? 'contraseña del CSV' : 'contraseña generada') : (g ? 'se pondrá la contraseña del CSV' : 'se generará una contraseña'); if (execute && !g) r.password = 'Wq3#' + Math.random().toString(36).slice(2, 12) + 'K!'; if (execute && a.unlock) o.locked = false; }
        else if (a.type === 'setFields') {
          const map = { descripcion: 'desc', cargo: 'title', departamento: 'dept', telefono: 'phone', correo: 'mail' };
          const ch = nh.map((x, k) => [x, (row[k] || '').trim(), table.headers[k]]).filter(([x, val]) => map[x] && val);
          if (!ch.length) skip('sin valores que cambiar'); else { if (execute) ch.forEach(([x, val]) => { o[map[x]] = val; }); r.message = ch.map(([, val, lab]) => `${lab}: ${val}`).join(' · '); }
        }
        else if (a.type === 'addToGroup' || a.type === 'removeFromGroup') {
          const add = a.type === 'addToGroup', is = group.members.includes(o.dn);
          if (is === add) skip(add ? 'ya es miembro' : 'no es miembro');
          else { if (execute) { if (add) { group.members.push(o.dn); o.groups?.push(group.dn); } else { group.members = group.members.filter(m => m !== o.dn); if (o.groups) o.groups = o.groups.filter(g => g !== group.dn); } } r.message = `${execute ? (add ? 'añadido a' : 'quitado de') : (add ? 'se añadirá a' : 'se quitará de')} ${group.name}`; }
        }
        else if (a.type === 'lapsRotate') { if (!o.laps) skip('sin LAPS'); else r.message = execute ? 'marcada para cambio' : 'se forzará el cambio'; }
        if (execute && r.status === 'ok') logAudit(`masiva: ${a.type}`, o.dn, `línea ${r.line}: hecho`);
      }
    } catch (e) { r.status = 'error'; r.message = String(e); }
    out.push(r);
    if (progress) { await wait(60); progress(i + 1, table.rows.length); }
  }
  return out;
}

// Actividad de ejemplo en el Registro (con lo necesario para deshacer).
{
  const t = m => new Date(now - m * 60000).toISOString();
  const u = n => users.find(x => x.name === n)?.dn || '';
  const gV = groups[3].dn, gC = groups[0].dn;
  audit.push(
    { id: 6, ts: t(12), user: 'CORP\\admin.lperez', action: 'añadir a grupo', target: gV, detail: u('Laura Méndez Soler'), undo: { op: 'group', group: gV, member: u('Laura Méndez Soler'), add: false } },
    { id: 5, ts: t(25), user: 'CORP\\admin.lperez', action: 'editar', target: u('Bruno Martín Ruiz'), detail: 'department: «Contabilidad» → «Compras»', undo: { op: 'field', dn: u('Bruno Martín Ruiz'), attr: 'department', value: 'Contabilidad' } },
    { id: 4, ts: t(41), user: 'CORP\\admin.lperez', action: 'deshabilitar', target: u('Elena Romero Sanz'), detail: '', undo: { op: 'enable', dn: u('Elena Romero Sanz'), enabled: true } },
    { id: 3, ts: t(63), user: 'CORP\\admin.lperez', action: 'mover', target: u('Paula Serrano Calvo'), detail: `de OU=Equipos,OU=Sede Norte,OU=Sedes,DC=corp,DC=local a OU=Usuarios,OU=Sede Norte,OU=Sedes,DC=corp,DC=local`, undo: { op: 'move', dn: u('Paula Serrano Calvo'), target: 'OU=Equipos,OU=Sede Norte,OU=Sedes,DC=corp,DC=local' } },
    { id: 2, ts: t(95), user: 'CORP\\admin.lperez', action: 'quitar de grupo', target: gC, detail: u('Tomás León Garrido'), undo: { op: 'group', group: gC, member: u('Tomás León Garrido'), add: true } },
    { id: 1, ts: t(120), user: 'CORP\\admin.lperez', action: 'restablecer contraseña', target: u('Ana García López'), detail: 'contraseña generada, debe cambiarla', undo: null },
  );
}
const logAudit = (action, target, detail = '', undo = null) => audit.unshift({ id: Math.max(0, ...audit.map(a => a.id)) + 1, ts: new Date().toISOString(), user: domain.identity, action, target, detail, undo });

const handlers = {
  get_state: () => ({ config: cfg, domain: null, version: '2.0.0' }),
  connect: async () => { await wait(400); return domain; },
  update_settings: ({ s }) => {
    for (const [k, v] of Object.entries(s)) if (k === 'columns') cfg.columns[v[0]] = v[1]; else if (v !== undefined && v !== null) cfg[k] = v;
    persist(); return cfg;
  },
  list_ous: async () => { await wait(300); return ous.map(o => ({ dn: o.dn, name: o.name, path: [ouPath(o.dn), o.name].filter(Boolean).join(' › '), depth: o.depth, description: null, createClasses: o.writable ? ['user', 'computer', 'group'] : [], writableAttrs: o.writable ? 40 : 0, writable: o.writable, hasMe: o.name === 'Admins TI' })); },
  check_ou: async ({ dn }) => { await wait(400); const w = under(dn, MANAGED); return { dn, users: users.filter(u => under(u.dn, dn)).length, computers: computers.filter(u => under(u.dn, dn)).length, groups: groups.filter(u => under(u.dn, dn)).length, createClasses: w ? ['user', 'computer', 'group'] : [], userWritable: w ? Array(38).fill('x') : [], computerWritable: w ? Array(12).fill('x') : [], canResetPassword: w, canUnlock: w, canEnableDisable: w, domainControllers: ['dc01.corp.local', 'dc02.corp.local', 'dc03.corp.local'] }; },
  set_managed_ou: ({ dn, label }) => { cfg.managedOu = dn; cfg.managedOuLabel = label; cfg.recentOus = [{ dn, label }, ...(cfg.recentOus || []).filter(o => o.dn.toLowerCase() !== dn.toLowerCase())].slice(0, 12); persist(); audit.unshift({ id: audit.length + 1, ts: new Date().toISOString(), user: domain.identity, action: 'elegir OU', target: dn, detail: '' }); return cfg; },
  add_extra_ou: ({ dn, label }) => { const m = (cfg.managedOu || '').toLowerCase(); const l = (cfg.extraOus ||= {})[m] ||= []; if (dn.toLowerCase() !== m && !l.some(o => o.dn.toLowerCase() === dn.toLowerCase())) l.push({ dn, label }); persist(); return cfg; },
  remove_extra_ou: ({ dn }) => { const m = (cfg.managedOu || '').toLowerCase(); if (cfg.extraOus?.[m]) { cfg.extraOus[m] = cfg.extraOus[m].filter(o => o.dn.toLowerCase() !== dn.toLowerCase()); if (!cfg.extraOus[m].length) delete cfg.extraOus[m]; } persist(); return cfg; },
  forget_ou: ({ dn }) => { if (dn.toLowerCase() !== (cfg.managedOu || '').toLowerCase()) cfg.recentOus = (cfg.recentOus || []).filter(o => o.dn.toLowerCase() !== dn.toLowerCase()); persist(); return cfg; },
  catalog: ({ kind }) => ({ columns: COLS_BY_KIND[kind].map(id => ({ id, label: LABELS[id], default: defaults[kind].includes(id), mono: MONO.has(id) })), defaults: defaults[kind], fields: FIELDS.filter(f => f.kinds.includes(K[kind])) }),
  predefined: () => [
    P('u_todos', 'Todos', 'user'), P('u_bloqueados', 'Bloqueados', 'user', [], 'lockedNow'), P('u_deshabilitados', 'Deshabilitados', 'user', [C('deshabilitada', 'isTrue')]),
    P('u_pwd_no_caduca', 'Contraseña no caduca', 'user', [C('pwd_no_caduca', 'isTrue'), C('deshabilitada', 'isFalse')]),
    P('u_inactivos', 'Inactivos', 'user', [C('ultimo_inicio', 'olderThan', String(cfg.inactiveDays)), C('deshabilitada', 'isFalse')]),
    P('u_nunca', 'Nunca iniciaron sesión', 'user', [C('ultimo_inicio', 'absent')]), P('u_con_correo', 'Con correo', 'user', [C('correo', 'present')]),
    P('u_pwd_antigua', 'Contraseña sin cambiar', 'user', [C('pwd_cambiada', 'olderThan', String(cfg.inactiveDays)), C('deshabilitada', 'isFalse')]),
    P('u_recientes', 'Inicio en últimos 7 días', 'user', [C('ultimo_inicio', 'newerThan', '7')]),
    P('u_caduca_pronto', 'Cuenta caduca en 30 días', 'user', [], 'accountExpiringSoon'), P('u_cuenta_caducada', 'Cuenta caducada', 'user', [], 'accountExpired'),
    (() => { const x = P('u_datos_incompletos', 'Sin departamento, cargo o teléfono', 'user', [C('departamento', 'absent'), C('cargo', 'absent'), C('telefono', 'absent')]); x.spec.matchAll = false; return x; })(),
    P('u_privilegiados', 'Privilegiados (adminCount)', 'user', [], 'privileged'), P('u_debe_cambiar', 'Debe cambiar la contraseña', 'user', [], 'mustChangePassword'),
    P('u_sin_grupos', 'Solo en Domain Users', 'user', [], 'onlyPrimaryGroup'), P('u_sin_correo', 'Sin correo', 'user', [C('correo', 'absent')]), P('u_nuevos', 'Creados últimos 30 días', 'user', [C('creado', 'newerThan', '30')]),
    P('c_todos', 'Todos', 'computer'), P('c_deshabilitados', 'Deshabilitados', 'computer', [C('deshabilitada', 'isTrue')]),
    P('c_inactivos', 'Inactivos', 'computer', [C('ultimo_inicio', 'olderThan', String(cfg.inactiveDays)), C('deshabilitada', 'isFalse')]),
    P('c_servidores', 'Servidores', 'computer', [C('so', 'contains', 'Server')]), P('c_win11', 'Windows 11', 'computer', [C('so', 'contains', 'Windows 11')]),
    P('c_win10', 'Windows 10', 'computer', [C('so', 'contains', 'Windows 10')]),
    P('c_so_sin_soporte', 'Sistema sin soporte', 'computer', [], 'unsupportedOs', ['nombre', 'so', 'so_version', 'estado', 'ultimo_inicio', 'ou']),
    P('c_sin_bitlocker', 'Sin clave BitLocker en AD', 'computer', [], 'noBitlocker', ['nombre', 'so', 'estado', 'ultimo_inicio', 'ou']),
    P('c_laps_caducado', 'LAPS caducado', 'computer', [], 'lapsExpired', ['nombre', 'so', 'estado', 'laps_caduca', 'ultimo_inicio', 'ou']),
    P('c_nunca_unidos', 'Nunca unidos al dominio', 'computer', [], 'neverJoined', ['nombre', 'cuenta', 'creado', 'descripcion', 'ou']),
    P('c_duplicados', 'Nombres duplicados', 'computer', [], 'duplicateNames', ['nombre', 'cuenta', 'dns', 'estado', 'ultimo_inicio', 'ou']),
    P('g_todos', 'Todos', 'group'), P('g_vacios', 'Vacíos', 'group', [C('tiene_miembros', 'isFalse')]), P('g_seguridad', 'De seguridad', 'group', [C('seguridad', 'isTrue')]),
  ],
  run_query: async ({ spec }) => {
    await wait(250);
    const base = spec.scope.type === 'domain' ? DOM : spec.scope.type === 'custom' ? spec.scope.dn : scopeDns().join(' + ');
    const direct = o => o.dn.split(/(?<!\\),/).slice(1).join(',').toLowerCase() === base.toLowerCase();
    let list = ALL.filter(o => o.kind === spec.kind && (spec.scope.type === 'managed' ? inScope(o.dn) : spec.scope.type === 'custom' && spec.scope.subtree === false ? direct(o) : under(o.dn, base)));
    if (spec.conditions.length) list = list.filter(o => spec.matchAll ? spec.conditions.every(c => matches(o, c)) : spec.conditions.some(c => matches(o, c)));
    if (spec.post === 'lockedNow') list = list.filter(o => o.locked);
    if (['accountExpiringSoon', 'accountExpired', 'mustChangePassword'].includes(spec.post)) list = [];
    if (spec.post === 'privileged') list = list.filter(o => /admin/i.test(o.sam || ''));
    if (spec.post === 'unsupportedOs') list = list.filter(o => !o.disabled && /^Windows (XP|Vista|7|8|10|Server 200[38]|Server 2012|2000)/.test(o.os || ''));
    if (spec.post === 'noBitlocker') list = list.filter(o => !o.disabled && !blKeys.some(k => k.computerDn === o.dn));
    if (spec.post === 'lapsExpired') list = list.filter(o => !o.disabled && o.laps && o.laps.exp < Date.now());
    if (spec.post === 'neverJoined') list = list.filter(o => !o.os && !o.last);
    if (spec.post === 'duplicateNames') { const n = {}; list.forEach(o => { n[o.name.toLowerCase()] = (n[o.name.toLowerCase()] || 0) + 1; }); list = list.filter(o => n[o.name.toLowerCase()] > 1 || /CNF:/.test(o.dn)); }
    if (spec.post === 'onlyPrimaryGroup') list = list.filter(o => !(o.groups || []).length);
    const cols = spec.columns.length ? spec.columns : defaults[spec.kind];
    return {
      columns: cols.map(id => ({ id, label: LABELS[id] || id, mono: MONO.has(id) })),
      rows: list.map(o => ({ dn: o.dn, kind: o.kind, inManaged: inScope(o.dn), cells: cols.map(c => cell(c, o)) })).sort((a, b) => a.cells[0].t.localeCompare(b.cells[0].t)),
      truncated: false, elapsedMs: 180 + Math.floor(rnd() * 300), filter: '(&(objectCategory=person)(objectClass=user))', base,
    };
  },
  cancel_running: async () => { cancelFlag = true; },
  real_last_logon_bulk: async ({ spec }) => {
    cancelFlag = false;
    emit('rll-progress', [0, 3]);
    for (let k = 1; k <= 3; k++) { await wait(600); if (cancelFlag) throw 'cancelado'; emit('rll-progress', [k, 3]); }
    const out = {};
    ALL.filter(o => o.kind === spec.kind).forEach(o => { if (o.last) { const t = o.last + Math.floor(rnd() * 5) * 3600000; out[o.dn.toLowerCase()] = { t: `${fmt(t)} · DC0${1 + Math.floor(rnd() * 3)}`, k: new Date(t).toISOString() }; } });
    return out;
  },
  global_search: async ({ text }) => {
    await wait(150);
    const q = text.toLowerCase();
    return ALL.filter(o => o.kind !== 'ou' && (o.name.toLowerCase().includes(q) || (o.sam || '').toLowerCase().includes(q))).slice(0, 30).map(o => ({
      dn: o.dn, kind: o.kind, name: o.name, account: o.sam, detail: [o.dept || o.os, ouPath(o.dn)].filter(Boolean).join(' · '), inManaged: inScope(o.dn),
      status: ['user', 'computer'].includes(o.kind) ? status(o) : null,
    }));
  },
  get_object: async ({ dn }) => {
    await wait(200);
    const o = ALL.find(x => x.dn === dn) || ous.find(x => x.dn === dn);
    if (!o) throw 'el objeto ya no existe';
    const inManaged = inScope(o.dn);
    const it = (label, value, mono = false) => value ? { label, value, mono } : null;
    const sec = (title, items) => ({ title, items: items.filter(Boolean) });
    const sections = o.kind === 'user' ? [
      sec('Identidad', [it('Nombre para mostrar', o.name), it('Cuenta', o.sam, true), it('UPN', o.mail, true), it('Correo', o.mail)]),
      sec('Organización', [it('Cargo', o.title), it('Departamento', o.dept), it('Empresa', 'Organismo de ejemplo')]),
      sec('Cuenta', [it('Último inicio (replicado)', o.last ? fmt(o.last) : 'Nunca'), it('Contraseña cambiada', fmt(now - o.pwdDays * day)), it('Contraseña no caduca', o.neverExp ? 'Sí' : 'No'), it('Caducidad cuenta', 'Nunca')]),
      sec('Registro', [it('Creado', fmt(o.created)), it('DN', o.dn, true)]),
    ] : o.kind === 'computer' ? [
      sec('Equipo', [it('Nombre', o.name, true), it('Nombre DNS', o.dns, true), it('Sistema operativo', o.os), it('Versión', o.ver, true)]),
      sec('Cuenta de equipo', [it('Último inicio (replicado)', fmt(o.last)), it('Contraseña de equipo cambiada', fmt(now - 12 * day))]),
      sec('Registro', [it('Creado', fmt(o.created)), it('DN', o.dn, true)]),
    ] : [sec('General', [it('Nombre', o.name), it('Tipo', o.kind === 'group' ? `${o.security ? 'Seguridad' : 'Distribución'} · ${o.scope}` : 'Unidad organizativa'), it('DN', o.dn, true)])];
    const link = d => ({ dn: d, name: rdn(d), detail: ouPath(d) });
    return {
      dn, kind: o.kind, kindLabel: { user: 'Usuario', computer: 'Equipo', group: 'Grupo', ou: 'Unidad organizativa' }[o.kind], name: o.name,
      subtitle: o.kind === 'user' ? `${o.title} · ${o.dept} · ${o.mail}` : o.kind === 'computer' ? `${o.dns} · ${o.os}` : '',
      status: ['user', 'computer'].includes(o.kind) ? status(o) : null, ouPath: ouPath(dn), inManaged,
      sections, memberOf: (o.groups || []).map(link), members: (o.members || []).map(link), membersTruncated: false,
      writableAttrs: inManaged ? Array(38).fill('x') : [],
      admin: ['user', 'computer', 'group'].includes(o.kind) ? {
        locked: !!o.locked, disabled: !!o.disabled, mustChange: false, canUnlock: inManaged && o.kind === 'user', canEnable: inManaged && o.kind !== 'group', canReset: inManaged && (o.kind === 'user' || o.kind === 'computer'), canDelete: inManaged && (o.kind === 'user' || o.kind === 'computer'),
        fields: (o.kind === 'user' ? [['displayName', 'Nombre para mostrar', o.name], ['description', 'Descripción', o.desc || ''], ['title', 'Cargo', o.title], ['department', 'Departamento', o.dept], ['physicalDeliveryOfficeName', 'Oficina', o.office || ''], ['company', 'Empresa', o.company || 'Organismo de ejemplo'], ['telephoneNumber', 'Teléfono', o.phone || ''], ['mail', 'Correo', o.mail]]
          : [['description', 'Descripción', o.desc || ''], ['info', 'Notas', '']]).map(([attr, label, value]) => ({ attr, label, value: value || '', writable: inManaged })),
      } : null,
      raw: [['cn', o.name], ['distinguishedname', o.dn], ['samaccountname', o.sam || ''], ['objectclass', o.kind === 'computer' ? 'top\nperson\norganizationalPerson\nuser\ncomputer' : 'top\nperson\norganizationalPerson\nuser'], ['whencreated', new Date(o.created).toISOString()]].map(([label, value]) => ({ label, value, mono: true })),
    };
  },
  real_last_logon: async ({ dn }) => {
    await wait(600);
    const o = ALL.find(x => x.dn === dn);
    const per = ['dc01.corp.local', 'dc02.corp.local', 'dc03.corp.local'].map((dc, i) => ({ dc, value: o?.last ? fmt(o.last - i * 3 * 3600000) : null, error: null }));
    return { best: per[0].value, bestDc: o?.last ? 'dc01.corp.local' : null, perDc: per };
  },
  laps_list: async ({ scope }) => {
    await wait(300);
    const list = computers.filter(c => scope.type === 'domain' || inScope(c.dn));
    return {
      rows: list.map(c => ({ dn: c.dn, name: c.name, dns: c.dns, os: c.os, kind: c.laps ? c.laps.kind : 'none', kindLabel: lapsLabel(c), expires: c.laps ? { t: fmt(c.laps.exp), k: new Date(c.laps.exp).toISOString() } : { t: '', k: '0' }, state: lapsState(c), inManaged: inScope(c.dn) })).sort((a, b) => a.name.localeCompare(b.name)),
      schemaWindows: true, schemaLegacy: true, truncated: false, base: scope.type === 'domain' ? DOM : scopeDns().join(' + '),
    };
  },
  laps_get: async ({ dn, reveal }) => {
    await wait(reveal ? 350 : 120);
    const c = computers.find(x => x.dn === dn);
    if (!c) throw 'LAPS solo se aplica a equipos';
    if (reveal) logAudit('ver contraseña LAPS', dn, lapsLabel(c));
    return lapsDetail(c, reveal);
  },
  laps_rotate: async ({ dn }) => {
    await wait(300);
    const c = computers.find(x => x.dn === dn);
    if (!c?.laps) throw 'este equipo no tiene LAPS';
    if (!inScope(dn)) throw 'Permiso denegado: no tienes permiso para hacer este cambio en este objeto';
    c.laps.exp = now; logAudit('forzar cambio LAPS', dn, lapsLabel(c));
    return lapsDetail(c, false);
  },
  bitlocker_list: async ({ scope }) => {
    await wait(350);
    const pcs = computers.filter(c => scope.type === 'domain' || inScope(c.dn));
    const set = new Set(pcs.map(c => c.dn));
    const keys = blKeys.filter(k => set.has(k.computerDn));
    return {
      computers: pcs.map(c => {
        const ks = keys.filter(k => k.computerDn === c.dn);
        const latest = ks.map(k => k.created).sort((a, b) => b.k.localeCompare(a.k))[0] || { t: '', k: '0' };
        return { dn: c.dn, name: c.name, os: c.os, keys: ks.length, latest, inManaged: inScope(c.dn),
          state: ks.length ? { t: ks.length === 1 ? 'Con clave' : `${ks.length} claves`, tone: 'ok' } : c.disabled ? { t: 'Sin clave · deshabilitado', tone: 'neu' } : { t: 'Sin clave en AD', tone: 'warn' } };
      }).sort((a, b) => a.name.localeCompare(b.name)),
      keys: keys.map(blPublic), truncated: false, base: scope.type === 'domain' ? DOM : scopeDns().join(' + '),
    };
  },
  bitlocker_keys_of: async ({ dn }) => { await wait(150); return blKeys.filter(k => k.computerDn === dn).map(blPublic); },
  bitlocker_search: async ({ text, scope }) => {
    await wait(300);
    const t = text.trim().replace(/[{}]/g, '').toUpperCase();
    const isId = /^[0-9A-F-]{4,}$/.test(t);
    logAudit('buscar clave BitLocker', text.trim());
    return blKeys.filter(k => (scope.type === 'domain' || inScope(k.computerDn)) && (isId ? k.keyId.startsWith(t) : k.computer.toUpperCase().startsWith(t))).map(blPublic);
  },
  bitlocker_reveal: async ({ dn }) => {
    await wait(250);
    const k = blKeys.find(x => x.dn === dn);
    if (!k) throw 'la clave ya no existe';
    const ok = inScope(k.computerDn);
    logAudit('ver clave BitLocker', k.computerDn, `${k.computer} · ID ${k.keyId}${ok ? '' : ' · sin acceso'}`);
    return { dn, keyId: k.keyId, computer: k.computer, password: ok ? k.pw : null, note: ok ? null : 'No tienes permiso para leer esta clave (el atributo es confidencial y la delegación no lo incluye).' };
  },
  admin_delete: async ({ dn }) => {
    await wait(250); const o = mustManage(dn);
    if (o.kind !== 'user' && o.kind !== 'computer') throw 'solo se pueden borrar usuarios y equipos';
    if (o.sam === 'admin.lperez') throw 'no puedes borrar tu propia cuenta';
    for (const arr of [users, computers, ALL]) { const i = arr.indexOf(o); if (i >= 0) arr.splice(i, 1); }
    toRecycle(o, Date.now());
    for (const g of groups) g.members = g.members.filter(m => m !== dn);
    for (let i = blKeys.length - 1; i >= 0; i--) if (blKeys[i].computerDn === dn) blKeys.splice(i, 1);
    logAudit('borrar', dn);
  },
  recycle_list: async ({ all } = {}) => {
    await wait(450);
    const status = { enabled: true, canList: true, lifetimeDays: RECYCLE_DAYS, container: `CN=Deleted Objects,${DOM}`, message: null };
    const mine = recycle.filter(x => all || inScope(x.parent));
    const items = mine.map(x => {
      const purge = x.deletedAt + RECYCLE_DAYS * day;
      return { dn: x.delDn, name: x.o.name, kind: x.o.kind, sam: x.o.sam, displayName: x.o.name, description: x.o.desc || null, deleted: fmt(x.deletedAt), deletedIso: new Date(x.deletedAt).toISOString(),
        purge: fmt(purge), daysLeft: Math.max(0, Math.floor((purge - now) / day)), lastParent: x.parent, lastParentPath: [ouPath(x.parent), x.parent.split(',')[0].split('=')[1]].filter(Boolean).join(' › '), parentMissing: x.parentMissing, inScope: inScope(x.parent), originalDn: x.o.dn };
    }).sort((a, b) => b.deletedIso.localeCompare(a.deletedIso));
    return { status, items, truncated: false, hiddenOutside: recycle.length - mine.length, totalSeen: recycle.length };
  },
  recycle_restore: async ({ dn, target }) => {
    await wait(350);
    if (!inScope(target)) throw 'el objeto está fuera de tu ámbito: solo lectura';
    const i = recycle.findIndex(x => x.delDn === dn);
    if (i < 0) throw 'ese objeto ya no está en la papelera';
    const x = recycle[i];
    if (x.parentMissing && target.toLowerCase() === x.parent.toLowerCase()) throw 'la OU de destino ya no existe: elige otra';
    const ndn = `CN=${x.o.name},${target}`;
    if (ALL.some(o => o.dn.toLowerCase() === ndn.toLowerCase())) throw 'ya existe un objeto con ese nombre en la OU de destino: restáuralo en otra OU o cambia el nombre del que existe';
    recycle.splice(i, 1);
    x.o.dn = ndn;
    (x.o.kind === 'user' ? users : computers).push(x.o); ALL.push(x.o);
    logAudit('restaurar de la papelera', ndn, 'restaurado desde la papelera de AD');
    return ndn;
  },
  admin_unlock: async ({ dn }) => { await wait(250); const o = mustManage(dn); o.locked = false; logAudit('desbloquear', dn); },
  admin_set_enabled: async ({ dn, enabled }) => { await wait(250); const o = mustManage(dn); const ch = o.disabled === enabled; o.disabled = !enabled; logAudit(enabled ? 'habilitar' : 'deshabilitar', dn, ch ? '' : 'ya estaba así', ch ? { op: 'enable', dn, enabled: !enabled } : null); return ch; },
  admin_reset_password: async ({ dn, password, mustChange, unlock }) => {
    await wait(400); const o = mustManage(dn);
    if (password && password.length < 8) throw 'Permiso denegado: la contraseña no cumple la directiva del dominio (longitud, complejidad o historial)';
    if (unlock) o.locked = false;
    logAudit('restablecer contraseña', dn, `${password ? 'contraseña escrita a mano' : 'contraseña generada'}${mustChange ? ', debe cambiarla' : ''}${unlock ? ', desbloqueada' : ''}`);
    return { generated: password ? null : 'Kp7#vR2m!Qx9wT4z' };
  },
  admin_set_field: async ({ dn, attr, value }) => {
    await wait(200); const o = mustManage(dn);
    const map = { displayName: 'name', description: 'desc', title: 'title', department: 'dept', telephoneNumber: 'phone', mail: 'mail', physicalDeliveryOfficeName: 'office', company: 'company' };
    const before = o[map[attr]] || ''; if (map[attr]) o[map[attr]] = value.trim();
    logAudit('editar', dn, `${attr}: «${before}» → «${value.trim()}»`, { op: 'field', dn, attr, value: before });
  },
  admin_move: async ({ dn, target }) => {
    await wait(250); const o = mustManage(dn);
    if (!inScope(target)) throw 'Permiso denegado: la OU de destino está fuera de tu ámbito';
    const from = dn.split(/(?<!\\),/).slice(1).join(',');
    if (from.toLowerCase() === target.toLowerCase()) return { dn, from };
    o.dn = `${dn.split(/(?<!\\),/)[0]},${target}`;
    for (const g of groups) g.members = g.members.map(m => m === dn ? o.dn : m);
    for (const x of ALL) if (x.groups) x.groups = x.groups.map(m => m === dn ? o.dn : m);
    logAudit('mover', dn, `de ${from} a ${target}`, { op: 'move', dn: o.dn, target: from }); return { dn: o.dn, from };
  },
  admin_group_member: async ({ group, member, add }) => {
    await wait(200); const g = mustManage(group);
    if (g.kind !== 'group') throw 'el destino no es un grupo';
    const m = ALL.find(x => x.dn === member);
    const has = g.members.includes(member);
    if (has === add) { logAudit(add ? 'añadir a grupo' : 'quitar de grupo', group, `${member} · ${add ? 'ya era miembro' : 'no era miembro'}`); return false; }
    g.members = add ? [...g.members, member] : g.members.filter(x => x !== member);
    if (m) m.groups = add ? [...(m.groups || []), group] : (m.groups || []).filter(x => x !== group);
    logAudit(add ? 'añadir a grupo' : 'quitar de grupo', group, member, { op: 'group', group, member, add: !add }); return true;
  },
  sessions_of_computer: async ({ dn }) => { await wait(500); const c = computers.find(x => x.dn === dn); if (!c) throw 'solo se pueden consultar sesiones de equipos'; const r = hostResult(c); recordSessions([r]); return r; },
  session_history: async ({ computer, user }) => { await wait(80); return hist.filter(x => (!computer || x.computerDn === computer.toLowerCase()) && (!user || (x.userDn || '').toLowerCase() === user.toLowerCase())).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)); },
  session_history_clear: async ({ olderThanDays }) => { const lim = olderThanDays ? new Date(Date.now() - olderThanDays * day).toISOString() : null; const before = hist.length; for (let i = hist.length - 1; i >= 0; i--) if (!lim || hist[i].lastSeen < lim) hist.splice(i, 1); localStorage.setItem(HKEY, JSON.stringify(hist)); return before - hist.length; },
  admin_reset_computer: async ({ dn }) => { await wait(300); const o = mustManage(dn); if (o.kind !== 'computer') throw 'solo se puede restablecer la cuenta de un equipo'; logAudit('restablecer cuenta de equipo', dn, 'contraseña de máquina inicial; hay que volver a unirlo'); },
  sessions_scan: async ({ scope }) => {
    const pcs = computers.filter(c => !c.disabled && (scope.type === 'domain' || inScope(c.dn)));
    const out = [];
    cancelFlag = false;
    for (let k = 0; k < pcs.length; k++) { await wait(70); out.push(cancelFlag ? { ...hostResult(pcs[k]), users: [], error: 'Cancelado: no se ha consultado' } : hostResult(pcs[k])); emit('sessions-progress', [k + 1, pcs.length]); }
    recordSessions(out);
    logAudit('consultar sesiones', `${out.length} equipos`, `${out.filter(r => !r.error).length} respondieron`);
    return out;
  },
  admin_create_user: async ({ user }) => {
    await wait(400);
    if (!inScope(user.parent)) throw 'Permiso denegado: el objeto está fuera de tu ámbito: solo lectura';
    if (users.some(u => u.sam === user.sam.toLowerCase())) throw `la cuenta ${user.sam} ya existe`;
    const name = user.displayName || `${user.givenName} ${user.surname}`.trim();
    const o = { kind: 'user', dn: `CN=${name},${user.parent}`, name, sam: user.sam, mail: user.mail || `${user.sam}@corp.local`, dept: user.department, title: user.title, disabled: !user.enabled, locked: false, neverExp: false, pwdDays: 0, last: null, created: Date.now(), groups: [] };
    users.push(o); ALL.push(o); logAudit('crear usuario', o.dn, `cuenta ${user.sam}`);
    return { dn: o.dn, generated: user.password ? null : 'Hx4!qT9zKm2#pW7r', warning: null };
  },
  admin_create_computer: async ({ computer }) => {
    await wait(300);
    const name = computer.name.toUpperCase();
    if (!/^[A-Z0-9-]{1,15}$/.test(name)) throw 'usa solo letras, cifras y guiones (hasta 15)';
    if (computers.some(c => c.name === name)) throw `ya existe un equipo ${name} en el dominio`;
    if (!inScope(computer.parent)) throw 'Permiso denegado: el objeto está fuera de tu ámbito: solo lectura';
    const o = { kind: 'computer', dn: `CN=${name},${computer.parent}`, name, sam: name + '$', os: '', ver: '', dns: '', disabled: false, last: null, created: Date.now(), groups: [], laps: null };
    computers.push(o); ALL.push(o); logAudit('crear equipo', o.dn);
    return { dn: o.dn, generated: null, warning: null };
  },
  bulk_parse_text: async ({ text }) => mockCsv(text, 'texto pegado'),
  bulk_open_csv: async () => { await wait(200); return mockCsv('Cuenta;Descripción;Departamento\nagarcia;Aula 2;Compras\nbmartin;Aula 3;\nnoexiste;Aula 4;\nplopez;;Informática\ncortega;;', 'altas-aulas.csv'); },
  bulk_preview: async ({ table, plan }) => { await wait(300); return bulkProcess(table, plan, false); },
  bulk_run: async ({ table, plan }) => {
    cancelFlag = false;
    const out = await bulkProcess(table, plan, true, (d, t) => emit('bulk-progress', [d, t]));
    logAudit(`masiva: ${plan.action.type}`, `${out.length} líneas`, `${out.filter(r => r.status === 'ok').length} hechas`);
    return out;
  },
  ou_health: async ({ scope }) => {
    await wait(500);
    const inS = o => scope.type === 'domain' || inScope(o.dn);
    const us = users.filter(inS), pcs = computers.filter(inS), gs = groups.filter(inS);
    const it = (o, t) => ({ dn: o.dn, name: o.name, account: o.sam || '', detail: { t } });
    const M = (id, label, hint, bad, list, of, detailLabel, f, info = false) => {
      const items = list.filter(f).map(o => it(o, typeof detailLabel === 'function' ? '' : (o.last ? fmt(o.last) : 'Nunca')));
      return { id, label, hint, tone: info ? 'neu' : items.length ? (bad ? 'bad' : 'warn') : 'ok', count: items.length, of, detailLabel: 'Último inicio (replicado)', items };
    };
    const uOn = us.filter(u => !u.disabled), cOn = pcs.filter(c => !c.disabled);
    const n = cfg.inactiveDays;
    const idle = o => o.last ? (now - o.last) / day : Infinity;
    const sections = [
      { title: 'Usuarios', total: us.length, metrics: [
        M('u_locked', 'Bloqueados ahora', 'no pueden iniciar sesión hasta que se desbloqueen', true, uOn, uOn.length, 0, u => u.locked),
        M('u_pwd_expired', 'Contraseña caducada', 'no podrán entrar sin cambiarla', false, uOn, uOn.length, 0, u => !u.neverExp && u.pwdDays > 90),
        M('u_pwd_soon', 'Contraseña caduca en 14 días', 'avisa a los usuarios antes de que se queden fuera', false, uOn, uOn.length, 0, u => !u.neverExp && u.pwdDays > 76 && u.pwdDays <= 90),
        M('u_inactive', 'Inactivos', `habilitados sin iniciar sesión en más de ${n} días`, false, uOn, uOn.length, 0, u => u.last && idle(u) > n),
        M('u_never', 'Nunca han iniciado sesión', `habilitados, creados hace más de ${n} días`, false, uOn, uOn.length, 0, u => !u.last),
        M('u_pwd_never', 'Contraseña que no caduca', 'conviene limitarlo a cuentas de servicio justificadas', false, uOn, uOn.length, 0, u => u.neverExp),
        M('u_disabled', 'Deshabilitados', 'cuentas desactivadas que siguen en la OU', false, us, us.length, 0, u => u.disabled, true),
      ] },
      { title: 'Equipos', total: pcs.length, metrics: [
        M('c_inactive', 'Inactivos', `habilitados sin contactar con el dominio en más de ${n} días`, false, cOn, cOn.length, 0, c => idle(c) > n),
        M('c_win10', 'Windows 10', 'soporte general terminado en octubre de 2025 (salvo ESU o LTSC)', false, cOn, cOn.length, 0, c => /Windows 10/.test(c.os)),
        M('c_no_laps', 'Sin LAPS', 'la contraseña del administrador local no está gestionada', true, cOn, cOn.length, 0, c => !c.laps),
        M('c_no_bitlocker', 'Puestos sin clave BitLocker en AD', 'estaciones habilitadas sin copia de la clave de recuperación', false, cOn, cOn.length, 0, c => !/Server/.test(c.os) && !blKeys.some(k => k.computerDn === c.dn)),
        M('c_disabled', 'Deshabilitados', 'cuentas de equipo desactivadas que siguen en la OU', false, pcs, pcs.length, 0, c => c.disabled, true),
      ] },
      { title: 'Grupos', total: gs.length, metrics: [
        M('g_empty', 'Vacíos', 'grupos sin miembros: revisa si siguen haciendo falta', false, gs, gs.length, 0, g => !g.members.length),
        M('g_no_owner', 'Sin responsable', 'sin «Administrado por»: nadie revisa sus miembros', false, gs, gs.length, 0, () => true, true),
      ] },
    ];
    const os = {}; cOn.forEach(c => { os[c.os || '(sin dato)'] = (os[c.os || '(sin dato)'] || 0) + 1; });
    return { base: scope.type === 'domain' ? DOM : scopeDns().join(' + '), sections, os: Object.entries(os).sort((a, b) => b[1] - a[1]), attention: sections.flatMap(x => x.metrics).filter(m => m.tone === 'warn' || m.tone === 'bad').length, truncated: false };
  },
  saved_list: () => saved,
  saved_save: ({ name, spec }) => { saved = saved.filter(s => s.name !== name); saved.push({ id: saved.length + 1, name, spec, created: new Date().toISOString() }); return saved.length; },
  saved_delete: ({ id }) => { saved = saved.filter(s => s.id !== id); },
  audit_list: () => audit,
  audit_undo: async ({ id }) => {
    await wait(300); const a = audit.find(x => x.id === id);
    if (!a?.undo) throw 'Esta acción no se puede deshacer automáticamente';
    const u = a.undo;
    if (u.op === 'group') await handlers.admin_group_member({ group: u.group, member: u.member, add: u.add });
    else if (u.op === 'field') await handlers.admin_set_field({ dn: u.dn, attr: u.attr, value: u.value });
    else if (u.op === 'enable') await handlers.admin_set_enabled({ dn: u.dn, enabled: u.enabled });
    else if (u.op === 'move') await handlers.admin_move({ dn: u.dn, target: u.target });
    a.undone = true; audit[0].undo = null; audit[0].action = 'deshacer: ' + audit[0].action; audit[0].detail = `deshace #${id} · ${audit[0].detail}`;
  },
  export_table: ({ table, format, password, fileName }) => {
    if (table.secret && (format !== 'xlsx' || !password)) throw 'esta tabla contiene contraseñas o claves: solo se puede exportar a Excel cifrado';
    audit.unshift({ id: audit.length + 1, ts: new Date().toISOString(), user: domain.identity, action: 'exportar', target: table.title, detail: `${format}${password ? ' cifrado' : ''}, ${table.rows.length} filas (demostración: no se guarda archivo)` });
    const ext = format === 'xlsx' ? 'xlsx' : format;
    return cfg.exportSave === 'preguntar' ? `C:\\Users\\admin.lperez\\Documents\\Informes\\${fileName}.${ext}` : `C:\\Users\\admin.lperez\\Downloads\\${fileName}.${ext}`;
  },
  open_export: async () => { await wait(100); },
  reveal_export: async () => { await wait(100); },
};

// ---- Cambios recientes, origen de bloqueos, acceso efectivo, caducidades y hoja de entrega
handlers.recent_changes = async () => {
  await wait(300);
  const m = min => new Date(now - min * 60000).toISOString();
  const u = n => users.find(x => x.name === n);
  const c = n => computers.find(x => x.name === n);
  const L = (o, min, attrs, by, dc = 'DC01') => o && ({ dn: o.dn, name: o.name, kind: o.kind, at: m(min), attrs, by, dc });
  return [
    L(u('Ana García López'), 4, ['lockoutTime', 'badPwdCount'], null, 'DC02'),
    L(u('Bruno Martín Ruiz'), 26, ['department'], domain.identity),
    L(groups[3], 38, ['member (+1)'], domain.identity),
    L(c('PC-NOR-010'), 52, ['msLAPS-PasswordExpirationTime', 'msLAPS-EncryptedPassword'], null),
    L(u('Elena Romero Sanz'), 95, ['userAccountControl'], domain.identity),
    L(u('Laura Méndez Soler'), 140, ['pwdLastSet'], null),
    L(c('PC-NOR-003'), 260, ['operatingSystemVersion'], null),
    L(u('Sara Ibáñez Crespo'), 410, ['telephoneNumber', 'mobile'], null, 'DC02'),
  ].filter(Boolean);
};
// Inicios erróneos y bloqueos ficticios. Con ?sinregistro en la dirección se simula no poder leer los registros.
const agoIso = min => new Date(now - min * 60000).toISOString();
const NO_LOG = new URLSearchParams(location.search).has('sinregistro');
const DENIED = 'Permiso denegado: no tienes permiso para leer el registro de seguridad de dc01.corp.local';
const BAD = { 0: [4, 5, 'DC01', 'PC-NOR-007'], 5: [38, 2, 'DC02', null], 8: [190, 3, 'DC01', 'PC-NOR-011'], 11: [610, 1, 'DC02', null], 15: [60 * 30, 4, 'DC01', 'PC-NOR-007'], 18: [60 * 80, 1, 'DC02', null] };
const lockEvents = () => [[0, 4, 'PC-NOR-007'], [8, 185, 'PC-NOR-011'], [15, 60 * 30, 'PC-NOR-007'], [0, 3 * 1440 + 12, 'PC-NOR-007'], [15, 4 * 1440, 'PC-NOR-002']]
  .map(([i, m, caller]) => ({ at: agoIso(m), account: users[i].sam, caller, dc: 'DC01' }));
handlers.bad_logons = async ({ hours }) => {
  await wait(500);
  const rows = users.map((u, i) => ({ u, b: BAD[i] })).filter(({ u, b }) => inScope(u.dn) && (u.locked || (b && b[0] <= hours * 60)))
    .map(({ u, b }) => ({ dn: u.dn, name: u.name, sam: u.sam, locked: u.locked, lockedAt: u.locked ? agoIso(b?.[0] || 5) : null, disabled: u.disabled, lastBad: b ? agoIso(b[0]) : null, lastBadDc: b?.[2] || 'DC01', count: b?.[1] || 0 }));
  return { rows: rows.sort((a, b) => b.locked - a.locked || (a.lastBad < b.lastBad ? 1 : -1)), dcs: 3, silent: ['DC03'] };
};
handlers.lockout_log = async ({ days }) => {
  await wait(900);
  if (NO_LOG) return { pdc: 'dc01.corp.local', events: [], error: DENIED, complete: false };
  return { pdc: 'dc01.corp.local', events: lockEvents().filter(e => now - new Date(e.at) < days * day), error: null, complete: true };
};
handlers.failures_on_seen = async ({ dn }) => {
  await wait(600);
  const seen = hist.filter(x => (x.userDn || '').toLowerCase() === dn.toLowerCase());
  return seen.map((s, i) => ({ dn: s.computerDn, name: s.computer, error: i % 3 === 2 ? 'no responde (apagado o fuera de la red)' : null,
    failures: i ? [] : [{ at: agoIso(6), from: '', ip: '', via: 'Tarea programada', reason: 'contraseña incorrecta', dc: s.computer }] }));
};
handlers.lockout_source = async ({ dn }) => {
  await wait(700);
  const i = users.findIndex(x => x.dn === dn), o = users[i], b = BAD[i];
  logAudit('buscar origen del bloqueo', dn);
  const events = NO_LOG ? [] : lockEvents().filter(e => e.account === o?.sam);
  const pc = b && (b[3] || 'PC-NOR-004');
  const attempts = !b || NO_LOG ? [] : Array.from({ length: b[1] }, (_, k) => ({ at: agoIso(b[0] + k * 2), from: pc, ip: k % 2 ? '10.20.4.17' : '', via: k % 2 ? 'Kerberos' : 'NTLM', reason: 'contraseña incorrecta', dc: b[2] }));
  return {
    account: o?.sam || 'usuario', pdc: 'dc01.corp.local', events, eventsError: NO_LOG ? DENIED : null, eventsComplete: true,
    attempts, attemptsErrors: NO_LOG ? [DENIED] : [],
    failures: [
      { dc: 'dc01.corp.local', badPwdCount: b?.[1] || 0, lastBad: b ? agoIso(b[0]) : null, lockedAt: o?.locked ? agoIso(b?.[0] || 5) : null, error: null },
      { dc: 'dc02.corp.local', badPwdCount: b ? 1 : 0, lastBad: b ? agoIso(b[0] + 9) : null, lockedAt: o?.locked ? agoIso(b?.[0] || 5) : null, error: null },
      { dc: 'dc03.corp.local', badPwdCount: null, lastBad: null, lockedAt: null, error: 'sin respuesta en 20 s' },
    ],
    probable: events[0]?.caller || attempts[0]?.from || null,
  };
};
handlers.effective_access = async ({ dn }) => {
  await wait(400);
  const o = ALL.find(x => x.dn === dn);
  const direct = (o?.groups || []).map(g => ALL.find(x => x.dn === g)).filter(Boolean);
  const G = (name, note, children = []) => ({ name, dn: `CN=${name},OU=Grupos,DC=corp,DC=local`, note, direct: false, cycle: false, children });
  const nest = {
    'GG-Contabilidad-Norte': [G('GL-Carpeta-Contabilidad-RW', 'Modificar en \\\\srv-norte\\Contabilidad', [G('GL-Carpetas-Sede-Norte-R', 'Leer en \\\\srv-norte\\Comun')]), G('GG-App-Nominas', 'Acceso a la aplicación de nóminas')],
    'GG-Compras-Norte': [G('GL-Carpeta-Compras-RW', 'Modificar en \\\\srv-norte\\Compras', [G('GL-Carpetas-Sede-Norte-R', 'Leer en \\\\srv-norte\\Comun')])],
    'GG-Impresoras-Norte': [G('GL-Impresion-Planta1', 'Imprimir en IMP-P1-COLOR y IMP-P1-BN')],
    'GG-VPN': [G('GL-NPS-VPN', 'Conectar por VPN (directiva de red)')],
  };
  const count = l => l.reduce((n, g) => n + 1 + count(g.children), 0);
  const tree = direct.map(g => ({ name: g.name, dn: g.dn, note: g.description || null, direct: true, cycle: false, children: nest[g.name] || [] }));
  return { primary: 'Domain Users', groups: tree, total: count(tree) + 1, truncated: false };
};
handlers.pwd_expiring = async () => {
  await wait(250);
  const MAX = 90;
  return users.filter(u => inScope(u.dn) && !u.disabled && !u.neverExp && MAX - u.pwdDays <= 14 && MAX - u.pwdDays > -30)
    .map(u => ({ dn: u.dn, name: u.name, sam: u.sam, mail: u.mail, days: MAX - u.pwdDays, expires: new Date(now + (MAX - u.pwdDays) * day).toISOString() }))
    .sort((a, b) => a.days - b.days);
};
handlers.home_part = async ({ part }) => {
  const ids = { locked: ['u_locked'], pwd: ['u_pwd_soon', 'u_pwd_expired'], u_inactive: ['u_inactive'], c_inactive: ['c_inactive'], c_no_laps: ['c_no_laps'] }[part];
  if (!ids) throw `parte de Inicio desconocida: ${part}`;
  const delay = { locked: 0, pwd: 700, u_inactive: 300, c_inactive: 200, c_no_laps: 450 }[part];
  const r = await handlers.ou_health({ scope: { type: 'managed' } });
  await wait(delay);
  const metrics = r.sections.flatMap(x => x.metrics).filter(m => ids.includes(m.id));
  return { metrics, expiring: part === 'pwd' ? await handlers.pwd_expiring() : null, truncated: false };
};
handlers.handover_pdf = async ({ dn, sheet }) => {
  await wait(300);
  logAudit('hoja de entrega', dn, 'PDF guardado (sin la contraseña)');
  const file = `Hoja de entrega - ${sheet.name}.pdf`;
  return cfg.exportSave === 'preguntar' ? `C:\\Users\\admin.lperez\\Documents\\Informes\\${file}` : `C:\\Users\\admin.lperez\\Downloads\\${file}`;
};

// Copia local de la demostración: en memoria, igual que la base de datos local de la app.
const qcache = new Map();
{
  const raw = handlers.run_query;
  handlers.run_query = async a => { const r = await raw(a); if (cfg.cacheOn !== false) qcache.set(JSON.stringify(a.spec), { ts: new Date().toISOString(), result: structuredClone(r) }); return r; };
}
handlers.cached_query = ({ spec }) => (cfg.cacheOn === false ? null : qcache.get(JSON.stringify(spec)) || null);
handlers.cache_info = () => ({ queries: qcache.size, bytes: [...qcache.values()].reduce((n, x) => n + JSON.stringify(x).length, 0) });
handlers.cache_clear = () => { qcache.clear(); };
handlers.pick_folder = async () => '\\\\srv-norte\\informes\\AD';
handlers.export_to_folder = async ({ table, format, folder, fileName }) => {
  await wait(300);
  if (/no-existe/i.test(folder)) throw `la carpeta ${folder} no existe o no está accesible`;
  const path = `${folder.replace(/[\\/]$/, '')}\\${fileName}.${format}`;
  logAudit('informe programado', table.title, `${format}, ${table.rows.length} filas → ${path} (demostración: no se guarda archivo)`);
  return path;
};
handlers.win_notify = async ({ title, body }) => { (await import('./app.js')).winToast({ title, text: body }); };

// ---- Versiones nuevas
handlers.demo_release = async () => {
  await wait(300);
  return { version: '2.1.0', name: 'Consola AD 2.1.0', date: new Date().toISOString(), url: 'https://github.com/marianoog1969/gestion-ad/releases/tag/v2.1.0',
    notes: 'Versión de ejemplo de la demostración.\n\nAquí se ven las notas que escribas al publicar la versión en GitHub.' };
};
let demoToken = null;
handlers.update_token = () => demoToken;
handlers.update_token_save = ({ token }) => { demoToken = token || null; };
handlers.open_release = ({ url }) => { window.open(url, '_blank', 'noopener'); };

export async function invoke(cmd, args) {
  const fn = handlers[cmd];
  if (!fn) throw `orden desconocida: ${cmd}`;
  return structuredClone(await fn(args || {}));
}
