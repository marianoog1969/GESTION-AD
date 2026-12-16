//! Panel de salud del ámbito: cuentas que requieren atención, de un vistazo.

use std::collections::{HashMap, HashSet};

use chrono::Utc;
use serde::Serialize;

use crate::decode::{self, uac};
use crate::laps;
use crate::model::{Cell, Entry};

pub const USER_ATTRS: &[&str] = &[
    "objectClass", "cn", "displayName", "sAMAccountName", "userAccountControl", "msDS-User-Account-Control-Computed",
    "lastLogonTimestamp", "whenCreated", "pwdLastSet", "msDS-UserPasswordExpiryTimeComputed", "accountExpires", "lockoutTime",
];
pub const COMPUTER_ATTRS: &[&str] = &[
    "objectClass", "cn", "sAMAccountName", "operatingSystem", "operatingSystemVersion", "userAccountControl",
    "lastLogonTimestamp", "pwdLastSet", "whenCreated", laps::A_LEGACY_EXP, laps::A_WIN_EXP,
];
pub const GROUP_ATTRS: &[&str] = &["cn", "sAMAccountName", "managedBy"];

/// Objeto señalado por un indicador.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthItem {
    pub dn: String,
    pub name: String,
    pub account: String,
    pub detail: Cell,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metric {
    pub id: &'static str,
    pub label: &'static str,
    pub hint: String,
    /// ok | warn | bad | neu
    pub tone: &'static str,
    pub count: usize,
    /// Sobre cuántos se calcula (para el porcentaje).
    pub of: usize,
    pub detail_label: &'static str,
    pub items: Vec<HealthItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthSection {
    pub title: &'static str,
    pub total: usize,
    pub metrics: Vec<Metric>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthReport {
    pub base: String,
    pub sections: Vec<HealthSection>,
    /// Sistemas operativos de los equipos habilitados: (nombre, nº).
    pub os: Vec<(String, usize)>,
    /// Indicadores con algo que revisar.
    pub attention: usize,
    pub truncated: bool,
}

pub struct Inputs<'a> {
    pub users: &'a [Entry],
    pub computers: &'a [Entry],
    pub groups: &'a [Entry],
    pub empty_groups: &'a [Entry],
    /// DN (en minúsculas) de los equipos con alguna clave de BitLocker en AD.
    pub bitlocker_pcs: &'a HashSet<String>,
    pub inactive_days: i64,
    pub has_laps_schema: bool,
}

fn item(e: &Entry, detail: Cell) -> HealthItem {
    HealthItem {
        dn: e.dn.clone(),
        name: e.first("displayName").or_else(|| e.first("cn")).map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn)),
        account: e.first("sAMAccountName").unwrap_or("").to_string(),
        detail,
    }
}

fn ft(e: &Entry, a: &str) -> Option<chrono::DateTime<Utc>> {
    e.first(a).and_then(decode::filetime_to_utc)
}

fn when(e: &Entry, a: &str, never: &str) -> Cell {
    match ft(e, a) {
        Some(d) => Cell::keyed(format!("{} ({} días)", decode::fmt_local(d), decode::days_since(d)), d.to_rfc3339()),
        None => Cell::keyed(never, "0"),
    }
}

struct M {
    id: &'static str,
    label: &'static str,
    hint: String,
    bad: bool,
    of: usize,
    detail_label: &'static str,
    items: Vec<HealthItem>,
    info: bool,
}

impl M {
    fn done(self) -> Metric {
        let tone = if self.info { "neu" } else if self.items.is_empty() { "ok" } else if self.bad { "bad" } else { "warn" };
        Metric { id: self.id, label: self.label, hint: self.hint, tone, count: self.items.len(), of: self.of, detail_label: self.detail_label, items: self.items }
    }
}

fn metric(id: &'static str, label: &'static str, hint: impl Into<String>, bad: bool, of: usize, detail_label: &'static str, items: Vec<HealthItem>) -> Metric {
    M { id, label, hint: hint.into(), bad, of, detail_label, items, info: false }.done()
}

fn info(id: &'static str, label: &'static str, hint: impl Into<String>, of: usize, detail_label: &'static str, items: Vec<HealthItem>) -> Metric {
    M { id, label, hint: hint.into(), bad: false, of, detail_label, items, info: true }.done()
}

/// Sistema operativo sin soporte de Microsoft a fecha de hoy.
pub fn os_support(os: &str) -> Option<(&'static str, bool)> {
    let o = os.to_lowercase();
    let old = ["windows xp", "windows vista", "windows 7", "windows 8", "server 2003", "server 2008", "server 2012"];
    if old.iter().any(|x| o.contains(x)) {
        return Some(("sin soporte", true));
    }
    if o.contains("windows 10") && !o.contains("ltsc") && !o.contains("ltsb") {
        return Some(("Windows 10: soporte general terminado en octubre de 2025", false));
    }
    None
}

pub fn compute(i: &Inputs) -> Vec<HealthSection> {
    let now = Utc::now();
    let n = i.inactive_days;
    let flags = |e: &Entry| e.int("userAccountControl").unwrap_or(0) as u32;
    let enabled = |e: &&Entry| flags(e) & uac::ACCOUNTDISABLE == 0;
    let idle_days = |e: &Entry| -> Option<i64> {
        match ft(e, "lastLogonTimestamp") {
            Some(d) => Some(decode::days_since(d)),
            None => e.first("whenCreated").and_then(decode::gentime_to_utc).map(decode::days_since).filter(|d| *d > n).map(|_| i64::MAX),
        }
    };

    // ---------------------------------------------------------------- usuarios
    let users_on: Vec<&Entry> = i.users.iter().filter(enabled).collect();
    let uo = users_on.len();
    let pick = |list: &[&Entry], f: &dyn Fn(&Entry) -> Option<Cell>| -> Vec<HealthItem> {
        let mut v: Vec<HealthItem> = list.iter().filter_map(|e| f(e).map(|c| item(e, c))).collect();
        v.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        v
    };
    let all_users: Vec<&Entry> = i.users.iter().collect();
    let users = HealthSection {
        title: "Usuarios",
        total: i.users.len(),
        metrics: vec![
            metric("u_locked", "Bloqueados ahora", "no pueden iniciar sesión hasta que se desbloqueen o pase el tiempo de bloqueo", true, uo, "Bloqueada desde",
                pick(&users_on, &|e| (e.int("msDS-User-Account-Control-Computed").unwrap_or(0) as u32 & uac::LOCKOUT != 0).then(|| when(e, "lockoutTime", "")))),
            metric("u_inactive", "Inactivos", format!("habilitados sin iniciar sesión en más de {n} días"), false, uo, "Último inicio (replicado)",
                pick(&users_on, &|e| idle_days(e).filter(|d| *d > n && *d != i64::MAX).map(|_| when(e, "lastLogonTimestamp", "Nunca")))),
            metric("u_never", "Nunca han iniciado sesión", format!("habilitados, creados hace más de {n} días"), false, uo, "Creado",
                pick(&users_on, &|e| (idle_days(e) == Some(i64::MAX)).then(|| e.first("whenCreated").and_then(decode::gentime_to_utc).map(|d| Cell::keyed(decode::fmt_local(d), d.to_rfc3339())).unwrap_or_default()))),
            metric("u_pwd_expired", "Contraseña caducada", "no podrán entrar sin cambiarla", false, uo, "Caducó",
                pick(&users_on, &|e| (e.int("msDS-User-Account-Control-Computed").unwrap_or(0) as u32 & uac::PASSWORD_EXPIRED != 0).then(|| when(e, "msDS-UserPasswordExpiryTimeComputed", "")))),
            metric("u_pwd_soon", "Contraseña caduca en 14 días", "avisa a los usuarios antes de que se queden fuera", false, uo, "Caduca",
                pick(&users_on, &|e| ft(e, "msDS-UserPasswordExpiryTimeComputed").filter(|d| *d > now && (*d - now).num_days() <= 14).map(|d| Cell::keyed(decode::fmt_local(d), d.to_rfc3339())))),
            metric("u_must_change", "Deben cambiar la contraseña", "marcados para cambiarla en el próximo inicio de sesión", false, uo, "Último inicio",
                pick(&users_on, &|e| (e.first("pwdLastSet") == Some("0")).then(|| when(e, "lastLogonTimestamp", "Nunca")))),
            metric("u_pwd_never", "Contraseña que no caduca", "conviene limitarlo a cuentas de servicio justificadas", false, uo, "Contraseña cambiada",
                pick(&users_on, &|e| (flags(e) & uac::DONT_EXPIRE_PASSWORD != 0).then(|| when(e, "pwdLastSet", "")))),
            metric("u_pwd_notreq", "Contraseña no obligatoria", "la cuenta podría tener la contraseña vacía", true, uo, "Contraseña cambiada",
                pick(&users_on, &|e| (flags(e) & uac::PASSWD_NOTREQD != 0).then(|| when(e, "pwdLastSet", "")))),
            metric("u_acct_expired", "Cuenta caducada pero habilitada", "ya no pueden entrar: plantéate deshabilitarlas", false, uo, "Caducó",
                pick(&users_on, &|e| ft(e, "accountExpires").filter(|d| *d < now).map(|d| Cell::keyed(decode::fmt_local(d), d.to_rfc3339())))),
            info("u_disabled", "Deshabilitados", "cuentas desactivadas que siguen en la OU", i.users.len(), "Último inicio",
                pick(&all_users, &|e| (flags(e) & uac::ACCOUNTDISABLE != 0).then(|| when(e, "lastLogonTimestamp", "Nunca")))),
        ],
    };

    // ---------------------------------------------------------------- equipos
    let pcs_on: Vec<&Entry> = i.computers.iter().filter(enabled).collect();
    let co = pcs_on.len();
    let all_pcs: Vec<&Entry> = i.computers.iter().collect();
    let os_cell = |e: &Entry| Cell::text([e.first("operatingSystem").unwrap_or(""), e.first("operatingSystemVersion").unwrap_or("")].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" · "));
    let is_server = |e: &Entry| e.first("operatingSystem").unwrap_or("").to_lowercase().contains("server");
    let mut pc_metrics = vec![
        metric("c_inactive", "Inactivos", format!("habilitados sin contactar con el dominio en más de {n} días"), false, co, "Último inicio (replicado)",
            pick(&pcs_on, &|e| idle_days(e).filter(|d| *d > n).map(|_| when(e, "lastLogonTimestamp", "Nunca")))),
        metric("c_stale_pwd", "Contraseña de equipo sin renovar", "más de 60 días: probablemente fuera de la red o apagado", false, co, "Contraseña cambiada",
            pick(&pcs_on, &|e| ft(e, "pwdLastSet").filter(|d| decode::days_since(*d) > 60).map(|_| when(e, "pwdLastSet", "")))),
        metric("c_os_old", "Sistema operativo sin soporte", "Windows 7/8, Server 2012 o anteriores", true, co, "Sistema operativo",
            pick(&pcs_on, &|e| os_support(e.first("operatingSystem").unwrap_or("")).filter(|(_, bad)| *bad).map(|_| os_cell(e)))),
        metric("c_win10", "Windows 10", "soporte general terminado en octubre de 2025 (salvo ESU o LTSC)", false, co, "Sistema operativo",
            pick(&pcs_on, &|e| os_support(e.first("operatingSystem").unwrap_or("")).filter(|(_, bad)| !*bad).map(|_| os_cell(e)))),
    ];
    if i.has_laps_schema {
        pc_metrics.push(metric("c_no_laps", "Sin LAPS", "la contraseña del administrador local no está gestionada", true, co, "Sistema operativo",
            pick(&pcs_on, &|e| (laps::kind_and_state(e).0 == laps::LapsKind::None).then(|| os_cell(e)))));
        pc_metrics.push(metric("c_laps_expired", "LAPS caducada sin renovar", "el equipo no ha rotado su contraseña (¿apagado o sin directiva?)", false, co, "Caducó",
            pick(&pcs_on, &|e| {
                let (k, exp, _) = laps::kind_and_state(e);
                (k != laps::LapsKind::None && exp.and_then(|v| decode::filetime_to_utc(&v.to_string())).is_some_and(|d| d < now)).then(|| laps::expires_cell(exp))
            })));
    }
    pc_metrics.push(metric("c_no_bitlocker", "Puestos sin clave BitLocker en AD", "estaciones de trabajo habilitadas sin copia de la clave de recuperación", false, co, "Sistema operativo",
        pick(&pcs_on, &|e| (!is_server(e) && !i.bitlocker_pcs.contains(&e.dn.to_ascii_lowercase())).then(|| os_cell(e)))));
    pc_metrics.push(info("c_disabled", "Deshabilitados", "cuentas de equipo desactivadas que siguen en la OU", i.computers.len(), "Último inicio",
        pick(&all_pcs, &|e| (flags(e) & uac::ACCOUNTDISABLE != 0).then(|| when(e, "lastLogonTimestamp", "Nunca")))));
    let computers = HealthSection { title: "Equipos", total: i.computers.len(), metrics: pc_metrics };

    // ---------------------------------------------------------------- grupos
    let all_groups: Vec<&Entry> = i.groups.iter().collect();
    let empty: Vec<&Entry> = i.empty_groups.iter().collect();
    let groups = HealthSection {
        title: "Grupos",
        total: i.groups.len(),
        metrics: vec![
            metric("g_empty", "Vacíos", "grupos sin miembros: revisa si siguen haciendo falta", false, i.groups.len(), "Cuenta",
                pick(&empty, &|e| Some(Cell::text(e.first("sAMAccountName").unwrap_or(""))))),
            info("g_no_owner", "Sin responsable", "sin «Administrado por»: nadie revisa sus miembros", i.groups.len(), "Cuenta",
                pick(&all_groups, &|e| e.first("managedBy").is_none().then(|| Cell::text(e.first("sAMAccountName").unwrap_or(""))))),
        ],
    };
    vec![users, computers, groups]
}

/// Recuento de sistemas operativos de los equipos habilitados.
pub fn os_breakdown(computers: &[Entry]) -> Vec<(String, usize)> {
    let mut m: HashMap<String, usize> = HashMap::new();
    for e in computers.iter().filter(|e| e.int("userAccountControl").unwrap_or(0) as u32 & uac::ACCOUNTDISABLE == 0) {
        *m.entry(e.first("operatingSystem").unwrap_or("(sin dato)").to_string()).or_default() += 1;
    }
    let mut v: Vec<(String, usize)> = m.into_iter().collect();
    v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(dn: &str, kv: &[(&str, &str)]) -> Entry {
        let mut e = Entry { dn: dn.into(), ..Default::default() };
        for (k, v) in kv {
            e.attrs.entry(k.to_ascii_lowercase()).or_default().push(v.to_string());
        }
        e
    }

    #[test]
    fn indicadores() {
        let old = decode::utc_to_filetime(Utc::now() - chrono::Duration::days(200)).to_string();
        let users = vec![
            entry("CN=A,OU=X", &[("objectClass", "user"), ("cn", "A"), ("userAccountControl", "512"), ("lastLogonTimestamp", &old)]),
            entry("CN=B,OU=X", &[("objectClass", "user"), ("cn", "B"), ("userAccountControl", "66050")]),
            entry("CN=C,OU=X", &[("objectClass", "user"), ("cn", "C"), ("userAccountControl", "66048"), ("msDS-User-Account-Control-Computed", "16")]),
        ];
        let pcs = vec![
            entry("CN=PC1,OU=X", &[("objectClass", "computer"), ("cn", "PC1"), ("userAccountControl", "4096"), ("operatingSystem", "Windows 7 Professional")]),
            entry("CN=PC2,OU=X", &[("objectClass", "computer"), ("cn", "PC2"), ("userAccountControl", "4096"), ("operatingSystem", "Windows 11 Pro")]),
        ];
        let bl: HashSet<String> = ["cn=pc2,ou=x".to_string()].into();
        let s = compute(&Inputs { users: &users, computers: &pcs, groups: &[], empty_groups: &[], bitlocker_pcs: &bl, inactive_days: 90, has_laps_schema: true });
        let get = |id: &str| s.iter().flat_map(|x| &x.metrics).find(|m| m.id == id).unwrap().count;
        assert_eq!(get("u_inactive"), 1);
        assert_eq!(get("u_locked"), 1);
        assert_eq!(get("u_pwd_never"), 1);
        assert_eq!(get("u_disabled"), 1);
        assert_eq!(get("c_os_old"), 1);
        assert_eq!(get("c_no_laps"), 2);
        assert_eq!(get("c_no_bitlocker"), 1);
        assert_eq!(os_breakdown(&pcs).len(), 2);
    }
}
