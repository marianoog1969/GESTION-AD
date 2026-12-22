//! Administración de cuentas: datos para la ficha, campos editables y contraseñas.

use serde::Serialize;

use crate::decode::uac;
use crate::model::{Entry, ObjectKind};

/// Campo de texto que se puede editar desde la ficha.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditField {
    pub attr: &'static str,
    pub label: &'static str,
    pub value: String,
    /// Tus permisos permiten escribirlo.
    pub writable: bool,
}

/// Lo que la ficha necesita para ofrecer acciones.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminInfo {
    pub locked: bool,
    pub disabled: bool,
    pub must_change: bool,
    pub can_unlock: bool,
    pub can_enable: bool,
    pub can_reset: bool,
    /// Borrar: AD no publica de antemano si se tiene el permiso, así que se ofrece en tu ámbito
    /// y, si falta, AD lo rechaza con un mensaje claro.
    pub can_delete: bool,
    pub fields: Vec<EditField>,
}

/// Atributos de texto editables por tipo de objeto.
pub const USER_FIELDS: &[(&str, &str)] = &[
    ("displayName", "Nombre para mostrar"),
    ("description", "Descripción"),
    ("title", "Cargo"),
    ("department", "Departamento"),
    ("company", "Empresa"),
    ("physicalDeliveryOfficeName", "Oficina"),
    ("telephoneNumber", "Teléfono"),
    ("mobile", "Móvil"),
    ("mail", "Correo"),
    ("employeeID", "Nº empleado"),
    ("info", "Notas"),
];
pub const COMPUTER_FIELDS: &[(&str, &str)] = &[("description", "Descripción"), ("location", "Ubicación"), ("info", "Notas")];
pub const GROUP_FIELDS: &[(&str, &str)] = &[("description", "Descripción"), ("mail", "Correo"), ("info", "Notas")];

pub fn fields_for(kind: ObjectKind) -> &'static [(&'static str, &'static str)] {
    match kind {
        ObjectKind::User => USER_FIELDS,
        ObjectKind::Computer => COMPUTER_FIELDS,
        ObjectKind::Group => GROUP_FIELDS,
        _ => &[],
    }
}

/// Si un atributo es editable desde la consola para ese tipo.
pub fn editable(kind: ObjectKind, attr: &str) -> Option<&'static str> {
    fields_for(kind).iter().find(|(a, _)| a.eq_ignore_ascii_case(attr)).map(|(a, _)| *a)
}

pub fn info(e: &Entry, in_managed: bool) -> AdminInfo {
    let kind = e.kind();
    let w = e.all("allowedAttributesEffective");
    let can = |a: &str| in_managed && w.iter().any(|x| x.eq_ignore_ascii_case(a));
    let flags = e.int("userAccountControl").unwrap_or(0) as u32;
    let computed = e.int("msDS-User-Account-Control-Computed").unwrap_or(0) as u32;
    AdminInfo {
        locked: computed & uac::LOCKOUT != 0,
        disabled: flags & uac::ACCOUNTDISABLE != 0,
        must_change: e.first("pwdLastSet") == Some("0"),
        can_unlock: kind == ObjectKind::User && can("lockoutTime"),
        can_enable: matches!(kind, ObjectKind::User | ObjectKind::Computer) && can("userAccountControl"),
        // Restablecer es un derecho extendido que AD no publica en allowedAttributesEffective:
        // se ofrece si se puede escribir pwdLastSet, que suele ir en la misma delegación.
        can_reset: matches!(kind, ObjectKind::User | ObjectKind::Computer) && can("pwdLastSet"),
        can_delete: in_managed && matches!(kind, ObjectKind::User | ObjectKind::Computer),
        fields: fields_for(kind)
            .iter()
            .map(|(a, l)| EditField { attr: a, label: l, value: e.all(a).join("\n"), writable: can(a) })
            .collect(),
    }
}

/// Contraseña inicial de una cuenta de equipo restablecida, como hace «Restablecer cuenta» de la consola
/// clásica: el nombre del equipo en minúsculas, sin el `$` y con 14 caracteres como mucho.
pub fn computer_reset_password(sam: &str) -> String {
    sam.trim_end_matches('$').to_lowercase().chars().take(14).collect()
}

/// Valor de `unicodePwd`: la contraseña entre comillas en UTF-16LE.
pub fn unicode_pwd(password: &str) -> Vec<u8> {
    format!("\"{password}\"").encode_utf16().flat_map(u16::to_le_bytes).collect()
}

/// Contraseña aleatoria con mayúsculas, minúsculas, cifras y símbolos (sin caracteres ambiguos).
pub fn generate_password(len: usize) -> String {
    const SETS: [&[u8]; 4] = [b"ABCDEFGHJKLMNPQRSTUVWXYZ", b"abcdefghijkmnopqrstuvwxyz", b"23456789", b"!#$%&*+-=?@"];
    let len = len.clamp(12, 64);
    let all: Vec<u8> = SETS.concat();
    // 256 no es múltiplo del alfabeto: se descartan los bytes que sesgarían el reparto.
    let limit = 256 / all.len() * all.len();
    loop {
        let mut out = Vec::with_capacity(len);
        while out.len() < len {
            let mut rnd = [0u8; 64];
            getrandom::fill(&mut rnd).expect("generador aleatorio del sistema");
            out.extend(rnd.iter().filter(|b| (**b as usize) < limit).map(|b| all[*b as usize % all.len()]).take(len - out.len()));
        }
        if SETS.iter().all(|s| out.iter().any(|c| s.contains(c))) {
            return String::from_utf8(out).expect("ASCII");
        }
    }
}

/// Datos de un usuario nuevo.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewUser {
    pub parent: String,
    pub given_name: String,
    pub surname: String,
    #[serde(default)]
    pub display_name: String,
    pub sam: String,
    #[serde(default)]
    pub upn_suffix: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub mail: String,
    #[serde(default)]
    pub department: String,
    #[serde(default)]
    pub title: String,
    /// Vacía = generar una.
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default = "yes")]
    pub must_change: bool,
    #[serde(default = "yes")]
    pub enabled: bool,
}

/// Datos de un equipo nuevo (cuenta preparada para unirlo al dominio).
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewComputer {
    pub parent: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub location: String,
}

fn yes() -> bool {
    true
}

/// Escapa un valor para usarlo en un RDN (`CN=…`).
pub fn escape_rdn(v: &str) -> String {
    let mut out = String::new();
    for (i, c) in v.chars().enumerate() {
        match c {
            ',' | '+' | '"' | '\\' | '<' | '>' | ';' | '=' => {
                out.push('\\');
                out.push(c);
            }
            '#' if i == 0 => out.push_str("\\#"),
            ' ' if i == 0 || i == v.chars().count() - 1 => out.push_str("\\ "),
            _ => out.push(c),
        }
    }
    out
}

/// Comprueba un sAMAccountName de usuario.
pub fn check_sam(sam: &str) -> Result<(), String> {
    if sam.is_empty() || sam.chars().count() > 20 {
        return Err("la cuenta debe tener entre 1 y 20 caracteres".into());
    }
    if sam.chars().any(|c| "\"/\\[]:;|=,+*?<>@".contains(c) || c.is_control()) || sam.ends_with('.') {
        return Err("la cuenta tiene caracteres no permitidos (\" / \\ [ ] : ; | = , + * ? < > @)".into());
    }
    Ok(())
}

/// Comprueba un nombre de equipo (NetBIOS: hasta 15 caracteres).
pub fn check_computer_name(name: &str) -> Result<String, String> {
    let n = name.trim().to_uppercase();
    if n.is_empty() || n.chars().count() > 15 {
        return Err("el nombre del equipo debe tener entre 1 y 15 caracteres".into());
    }
    if !n.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') || n.starts_with('-') || n.chars().all(|c| c.is_ascii_digit()) {
        return Err("usa solo letras, cifras y guiones (sin empezar por guion ni ser solo cifras)".into());
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contrasenas() {
        for _ in 0..200 {
            let p = generate_password(16);
            assert_eq!(p.len(), 16);
            assert!(p.chars().any(|c| c.is_ascii_uppercase()) && p.chars().any(|c| c.is_ascii_lowercase()));
            assert!(p.chars().any(|c| c.is_ascii_digit()) && p.chars().any(|c| !c.is_ascii_alphanumeric()));
        }
        assert_eq!(unicode_pwd("ab"), vec![0x22, 0, b'a', 0, b'b', 0, 0x22, 0]);
    }

    #[test]
    fn nombres() {
        assert_eq!(escape_rdn("García, Ana"), "García\\, Ana");
        assert!(check_sam("agarcia").is_ok());
        assert!(check_sam("a/b").is_err());
        assert_eq!(check_computer_name("pc-nor-015").unwrap(), "PC-NOR-015");
        assert!(check_computer_name("NOMBRE-DEMASIADO-LARGO").is_err());
        assert!(check_computer_name("PC_01").is_err());
    }

    #[test]
    fn campos() {
        assert_eq!(editable(ObjectKind::User, "DESCRIPTION"), Some("description"));
        assert_eq!(editable(ObjectKind::User, "unicodePwd"), None);
        assert_eq!(editable(ObjectKind::Computer, "title"), None);
    }

    #[test]
    fn computer_reset() {
        assert_eq!(computer_reset_password("PC-NOR-001$"), "pc-nor-001");
        assert_eq!(computer_reset_password("EQUIPOMUYLARGO123$"), "equipomuylargo");
    }
}
