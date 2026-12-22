//! Catálogo de columnas (qué se muestra) y campos de filtro (qué se puede buscar).

use chrono::Utc;
use serde::Serialize;

use crate::decode::{self, uac};
use crate::model::{Cell, Entry, ObjectKind};

use ObjectKind::{Computer as C, Contact as K, Group as G, Ou as O, User as U};

/// Cómo se calcula una columna.
#[derive(Debug, Clone, Copy)]
pub enum Render {
    Text(&'static str),
    /// Nombre visible: displayName o, si falta, cn/name.
    DisplayName,
    Multi(&'static str),
    FileTime(&'static str),
    GenTime(&'static str),
    /// Primer RDN del DN que contiene el atributo (manager, managedBy).
    DnName(&'static str),
    Count(&'static str),
    Status,
    PwdAge,
    /// Caducidad de la contraseña LAPS (Windows LAPS o la antigua).
    LapsExpiry,
    GroupType,
    OuPath,
    Dn,
    Sid,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnDef {
    pub id: &'static str,
    pub label: &'static str,
    #[serde(skip)]
    pub kinds: &'static [ObjectKind],
    #[serde(skip)]
    pub attrs: &'static [&'static str],
    #[serde(skip)]
    pub render: Render,
    /// Visible por defecto.
    pub default: bool,
    /// Se muestra en monoespaciada.
    pub mono: bool,
}

macro_rules! col {
    ($id:expr, $label:expr, [$($k:expr),*], [$($a:expr),*], $r:expr, $def:expr, $mono:expr) => {
        ColumnDef { id: $id, label: $label, kinds: &[$($k),*], attrs: &[$($a),*], render: $r, default: $def, mono: $mono }
    };
}

pub static COLUMNS: &[ColumnDef] = &[
    col!("nombre", "Nombre", [U, C, G, K, O], ["displayName", "cn", "name"], Render::DisplayName, true, false),
    col!("cuenta", "Cuenta", [U, C, G], ["sAMAccountName"], Render::Text("sAMAccountName"), true, true),
    col!("upn", "Inicio de sesión (UPN)", [U], ["userPrincipalName"], Render::Text("userPrincipalName"), false, true),
    col!("correo", "Correo", [U, G, K], ["mail"], Render::Text("mail"), false, false),
    col!("departamento", "Departamento", [U, K], ["department"], Render::Text("department"), true, false),
    col!("cargo", "Cargo", [U, K], ["title"], Render::Text("title"), false, false),
    col!("empresa", "Empresa", [U, K], ["company"], Render::Text("company"), false, false),
    col!("oficina", "Oficina", [U, K], ["physicalDeliveryOfficeName"], Render::Text("physicalDeliveryOfficeName"), false, false),
    col!("telefono", "Teléfono", [U, K], ["telephoneNumber"], Render::Text("telephoneNumber"), false, false),
    col!("movil", "Móvil", [U, K], ["mobile"], Render::Text("mobile"), false, false),
    col!("empleado", "Nº empleado", [U], ["employeeID"], Render::Text("employeeID"), false, true),
    col!("responsable", "Responsable", [U, K], ["manager"], Render::DnName("manager"), false, false),
    col!("gestor", "Administrado por", [C, G, O], ["managedBy"], Render::DnName("managedBy"), false, false),
    col!("so", "Sistema operativo", [C], ["operatingSystem"], Render::Text("operatingSystem"), true, false),
    col!("so_version", "Versión SO", [C], ["operatingSystemVersion"], Render::Text("operatingSystemVersion"), false, true),
    col!("dns", "Nombre DNS", [C], ["dNSHostName"], Render::Text("dNSHostName"), false, true),
    col!("ubicacion", "Ubicación", [C], ["location"], Render::Text("location"), false, false),
    col!("laps_caduca", "LAPS caduca", [C], ["msLAPS-PasswordExpirationTime", "ms-Mcs-AdmPwdExpirationTime"], Render::LapsExpiry, false, false),
    col!("tipo_grupo", "Tipo de grupo", [G], ["groupType"], Render::GroupType, true, false),
    col!("miembros", "Miembros", [G], ["member"], Render::Count("member"), true, false),
    col!("descripcion", "Descripción", [U, C, G, K, O], ["description"], Render::Multi("description"), false, false),
    col!("estado", "Estado", [U, C], ["userAccountControl", "msDS-User-Account-Control-Computed", "lastLogonTimestamp", "whenCreated", "lockoutTime"], Render::Status, true, false),
    col!("ultimo_inicio", "Último inicio (replicado)", [U, C], ["lastLogonTimestamp"], Render::FileTime("lastLogonTimestamp"), true, false),
    col!("pwd_cambiada", "Contraseña cambiada", [U, C], ["pwdLastSet"], Render::FileTime("pwdLastSet"), false, false),
    col!("pwd_edad", "Edad contraseña", [U], ["pwdLastSet", "userAccountControl"], Render::PwdAge, true, false),
    col!("pwd_caduca", "Caducidad contraseña", [U], ["msDS-UserPasswordExpiryTimeComputed"], Render::FileTime("msDS-UserPasswordExpiryTimeComputed"), false, false),
    col!("cuenta_caduca", "Caducidad cuenta", [U], ["accountExpires"], Render::FileTime("accountExpires"), false, false),
    col!("bloqueo", "Bloqueada desde", [U], ["lockoutTime"], Render::FileTime("lockoutTime"), false, false),
    col!("fallos", "Intentos fallidos (DC actual)", [U], ["badPwdCount"], Render::Text("badPwdCount"), false, false),
    col!("grupos", "Nº grupos", [U, C], ["memberOf"], Render::Count("memberOf"), false, false),
    col!("carpeta", "Carpeta personal", [U], ["homeDirectory"], Render::Text("homeDirectory"), false, true),
    col!("creado", "Creado", [U, C, G, K, O], ["whenCreated"], Render::GenTime("whenCreated"), false, false),
    col!("modificado", "Modificado", [U, C, G, K, O], ["whenChanged"], Render::GenTime("whenChanged"), false, false),
    col!("ou", "OU", [U, C, G, K, O], [], Render::OuPath, true, false),
    col!("sid", "SID", [U, C, G], ["objectSid"], Render::Sid, false, true),
    col!("dn", "DN", [U, C, G, K, O], [], Render::Dn, false, true),
];

pub fn columns_for(kind: ObjectKind) -> Vec<&'static ColumnDef> {
    COLUMNS
        .iter()
        .filter(|c| kind == ObjectKind::Any || c.kinds.contains(&kind))
        .collect()
}

pub fn column(id: &str) -> Option<&'static ColumnDef> {
    COLUMNS.iter().find(|c| c.id == id)
}

pub fn default_columns(kind: ObjectKind) -> Vec<&'static str> {
    if kind == ObjectKind::Any {
        return vec!["nombre", "cuenta", "descripcion", "ou"];
    }
    columns_for(kind).into_iter().filter(|c| c.default).map(|c| c.id).collect()
}

/// Contexto para calcular celdas.
pub struct RenderCtx {
    pub inactive_days: i64,
}

pub fn render(col: &ColumnDef, e: &Entry, ctx: &RenderCtx) -> Cell {
    match col.render {
        Render::Text(a) => e.first(a).map(Cell::text).unwrap_or_default(),
        Render::DisplayName => Cell::text(
            e.first("displayName")
                .or_else(|| e.first("cn"))
                .or_else(|| e.first("name"))
                .map(str::to_string)
                .unwrap_or_else(|| decode::rdn_value(&e.dn)),
        ),
        Render::Multi(a) => Cell::text(e.all(a).join("; ")),
        Render::FileTime(a) => filetime_cell(e, a),
        Render::LapsExpiry => {
            let a = ["msLAPS-PasswordExpirationTime", "ms-Mcs-AdmPwdExpirationTime"].into_iter().find(|a| e.first(a).is_some());
            match a {
                Some(a) => filetime_cell(e, a),
                None => Cell::text("Sin LAPS"),
            }
        }
        Render::GenTime(a) => match e.first(a).and_then(decode::gentime_to_utc) {
            Some(dt) => Cell::keyed(decode::fmt_local(dt), dt.to_rfc3339()),
            None => Cell::empty(),
        },
        Render::DnName(a) => e.first(a).map(|dn| Cell::text(decode::rdn_value(dn))).unwrap_or_default(),
        Render::Count(a) => {
            let (vals, partial) = e.ranged(a);
            let n = vals.len();
            Cell::keyed(if partial { format!("{n}+") } else { n.to_string() }, format!("{n:08}"))
        }
        Render::Status => status(e, ctx),
        Render::PwdAge => {
            let flags = e.int("userAccountControl").unwrap_or(0) as u32;
            if flags & uac::DONT_EXPIRE_PASSWORD != 0 {
                return Cell::chip("No caduca", "warn");
            }
            match e.first("pwdLastSet") {
                Some("0") => Cell::chip("Debe cambiarla", "warn"),
                Some(v) => match decode::filetime_to_utc(v) {
                    Some(dt) => {
                        let d = decode::days_since(dt);
                        Cell::keyed(format!("{d} días"), format!("{d:08}"))
                    }
                    None => Cell::empty(),
                },
                None => Cell::empty(),
            }
        }
        Render::GroupType => Cell::text(group_type(e.int("groupType").unwrap_or(0))),
        Render::OuPath => Cell::text(decode::ou_path(&e.dn)),
        Render::Dn => Cell::text(e.dn.clone()),
        Render::Sid => e.bin_first("objectSid").and_then(decode::sid_to_string).map(Cell::text).unwrap_or_default(),
    }
}

/// Celda para un atributo FILETIME, con los valores especiales de AD.
pub fn filetime_cell(e: &Entry, a: &str) -> Cell {
    match e.first(a).and_then(decode::filetime_to_utc) {
        Some(dt) => Cell::keyed(decode::fmt_local(dt), dt.to_rfc3339()),
        None => match e.first(a) {
            Some("0") if a.eq_ignore_ascii_case("pwdLastSet") => Cell::chip("Debe cambiarla", "warn"),
            Some(v) if a.eq_ignore_ascii_case("accountExpires") && (v == "0" || v == "9223372036854775807") => {
                Cell::text("Nunca")
            }
            Some(v) if a.eq_ignore_ascii_case("msDS-UserPasswordExpiryTimeComputed") && v == "9223372036854775807" => {
                Cell::text("No caduca")
            }
            _ if a.eq_ignore_ascii_case("lastLogonTimestamp") || a.eq_ignore_ascii_case("lastLogon") => {
                Cell::keyed("Nunca", "0")
            }
            _ => Cell::empty(),
        },
    }
}

/// Texto de una fecha FILETIME (para fichas).
pub fn column_like_filetime(e: &Entry, a: &str) -> String {
    if e.first(a).is_none() && !a.eq_ignore_ascii_case("lastLogonTimestamp") {
        return String::new();
    }
    filetime_cell(e, a).t
}

/// Estado resumido de una cuenta de usuario o equipo.
pub fn status(e: &Entry, ctx: &RenderCtx) -> Cell {
    let flags = e.int("userAccountControl").unwrap_or(0) as u32;
    let computed = e.int("msDS-User-Account-Control-Computed").unwrap_or(0) as u32;
    let is_computer = e.kind() == ObjectKind::Computer;
    if flags & uac::ACCOUNTDISABLE != 0 {
        return Cell::chip(if is_computer { "Deshabilitado" } else { "Deshabilitada" }, "neu");
    }
    if computed & uac::LOCKOUT != 0 {
        return Cell::chip("Bloqueada", "bad");
    }
    if !is_computer && computed & uac::PASSWORD_EXPIRED != 0 {
        return Cell::chip("Contraseña caducada", "warn");
    }
    let last = e.first("lastLogonTimestamp").and_then(decode::filetime_to_utc);
    let created = e.first("whenCreated").and_then(decode::gentime_to_utc);
    let idle = match (last, created) {
        (Some(l), _) => Some(decode::days_since(l)),
        (None, Some(c)) if decode::days_since(c) > ctx.inactive_days => Some(-1),
        _ => None,
    };
    match idle {
        Some(-1) => return Cell::chip("Nunca ha iniciado sesión", "warn"),
        Some(d) if d > ctx.inactive_days => {
            return Cell::chip(
                format!("{} · {d} días", if is_computer { "Inactivo" } else { "Inactiva" }),
                "warn",
            )
        }
        _ => {}
    }
    if !is_computer && flags & uac::DONT_EXPIRE_PASSWORD != 0 {
        return Cell::chip("Contraseña no caduca", "warn");
    }
    Cell::chip(if is_computer { "Activo" } else { "Activa" }, "ok")
}

pub fn group_type(gt: i64) -> String {
    let gt = gt as i32;
    let security = gt & (0x8000_0000u32 as i32) != 0;
    let scope = if gt & 0x2 != 0 {
        "Global"
    } else if gt & 0x4 != 0 {
        "Dominio local"
    } else if gt & 0x8 != 0 {
        "Universal"
    } else if gt & 0x1 != 0 {
        "Integrado"
    } else {
        "?"
    };
    format!("{} · {scope}", if security { "Seguridad" } else { "Distribución" })
}

// ---------------------------------------------------------------------------
// Campos para el constructor de filtros
// ---------------------------------------------------------------------------

/// Tipo de campo, que decide qué operadores tiene sentido ofrecer.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum FieldKind {
    /// Texto: igual, contiene, empieza, termina, presente, vacío.
    Text { attr: &'static str },
    /// Fecha FILETIME: hace más / menos de N días, nunca.
    FileTime { attr: &'static str },
    /// Fecha GeneralizedTime.
    GenTime { attr: &'static str },
    /// Bit de userAccountControl: sí / no.
    UacFlag { bit: u32 },
    /// Pertenencia a un grupo (DN), con anidamiento opcional.
    MemberOf,
    /// Grupo sin miembros / con miembros.
    HasMembers,
    /// Tipo de grupo (seguridad / distribución).
    GroupSecurity,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldDef {
    pub id: &'static str,
    pub label: &'static str,
    #[serde(skip)]
    pub kinds: &'static [ObjectKind],
    pub kind: FieldKind,
}

macro_rules! field {
    ($id:expr, $label:expr, [$($k:expr),*], $kind:expr) => {
        FieldDef { id: $id, label: $label, kinds: &[$($k),*], kind: $kind }
    };
}

pub static FIELDS: &[FieldDef] = &[
    field!("nombre", "Nombre", [U, C, G, K, O], FieldKind::Text { attr: "name" }),
    field!("nombre_mostrar", "Nombre para mostrar", [U, G, K], FieldKind::Text { attr: "displayName" }),
    field!("cuenta", "Cuenta (sAMAccountName)", [U, C, G], FieldKind::Text { attr: "sAMAccountName" }),
    field!("upn", "UPN", [U], FieldKind::Text { attr: "userPrincipalName" }),
    field!("nombre_pila", "Nombre de pila", [U, K], FieldKind::Text { attr: "givenName" }),
    field!("apellidos", "Apellidos", [U, K], FieldKind::Text { attr: "sn" }),
    field!("correo", "Correo", [U, G, K], FieldKind::Text { attr: "mail" }),
    field!("departamento", "Departamento", [U, K], FieldKind::Text { attr: "department" }),
    field!("cargo", "Cargo", [U, K], FieldKind::Text { attr: "title" }),
    field!("empresa", "Empresa", [U, K], FieldKind::Text { attr: "company" }),
    field!("oficina", "Oficina", [U, K], FieldKind::Text { attr: "physicalDeliveryOfficeName" }),
    field!("telefono", "Teléfono", [U, K], FieldKind::Text { attr: "telephoneNumber" }),
    field!("empleado", "Nº empleado", [U], FieldKind::Text { attr: "employeeID" }),
    field!("descripcion", "Descripción", [U, C, G, K, O], FieldKind::Text { attr: "description" }),
    field!("so", "Sistema operativo", [C], FieldKind::Text { attr: "operatingSystem" }),
    field!("so_version", "Versión SO", [C], FieldKind::Text { attr: "operatingSystemVersion" }),
    field!("dns", "Nombre DNS", [C], FieldKind::Text { attr: "dNSHostName" }),
    field!("ubicacion", "Ubicación", [C], FieldKind::Text { attr: "location" }),
    field!("deshabilitada", "Deshabilitada", [U, C], FieldKind::UacFlag { bit: uac::ACCOUNTDISABLE }),
    field!("pwd_no_caduca", "Contraseña no caduca", [U], FieldKind::UacFlag { bit: uac::DONT_EXPIRE_PASSWORD }),
    field!("pwd_no_requerida", "Contraseña no requerida", [U, C], FieldKind::UacFlag { bit: uac::PASSWD_NOTREQD }),
    field!("tarjeta", "Requiere tarjeta inteligente", [U], FieldKind::UacFlag { bit: uac::SMARTCARD_REQUIRED }),
    field!("delegacion", "De confianza para delegación", [U, C], FieldKind::UacFlag { bit: uac::TRUSTED_FOR_DELEGATION }),
    field!("sin_preauth", "Sin preautenticación Kerberos", [U], FieldKind::UacFlag { bit: uac::DONT_REQ_PREAUTH }),
    field!("ultimo_inicio", "Último inicio (replicado)", [U, C], FieldKind::FileTime { attr: "lastLogonTimestamp" }),
    field!("pwd_cambiada", "Contraseña cambiada", [U, C], FieldKind::FileTime { attr: "pwdLastSet" }),
    field!("cuenta_caduca", "Caducidad de la cuenta", [U], FieldKind::FileTime { attr: "accountExpires" }),
    field!("bloqueo", "Bloqueada (lockoutTime)", [U], FieldKind::FileTime { attr: "lockoutTime" }),
    field!("creado", "Creado", [U, C, G, K, O], FieldKind::GenTime { attr: "whenCreated" }),
    field!("modificado", "Modificado", [U, C, G, K, O], FieldKind::GenTime { attr: "whenChanged" }),
    field!("gestor", "Administrado por (DN)", [C, G, O], FieldKind::Text { attr: "managedBy" }),
    field!("miembro_de", "Miembro del grupo", [U, C, G], FieldKind::MemberOf),
    field!("tiene_miembros", "Tiene miembros", [G], FieldKind::HasMembers),
    field!("seguridad", "Grupo de seguridad", [G], FieldKind::GroupSecurity),
];

pub fn fields_for(kind: ObjectKind) -> Vec<&'static FieldDef> {
    FIELDS
        .iter()
        .filter(|f| kind == ObjectKind::Any || f.kinds.contains(&kind))
        .collect()
}

pub fn field(id: &str) -> Option<&'static FieldDef> {
    FIELDS.iter().find(|f| f.id == id)
}

/// Atributos LDAP necesarios para pintar las columnas indicadas.
pub fn attrs_for_columns(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = vec!["objectClass".into()];
    for id in ids {
        if let Some(c) = column(id) {
            for a in c.attrs {
                if !out.iter().any(|x| x.eq_ignore_ascii_case(a)) {
                    out.push((*a).to_string());
                }
            }
        }
    }
    out
}

pub fn now_filetime_minus_days(days: i64) -> i64 {
    decode::utc_to_filetime(Utc::now() - chrono::Duration::days(days))
}
