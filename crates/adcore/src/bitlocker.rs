//! Claves de recuperación de BitLocker guardadas en AD (`msFVE-RecoveryInformation`).
//!
//! Cada clave es un objeto hijo del equipo. Su nombre (cn) empieza por la fecha de creación y
//! termina con el ID de la clave entre llaves: `2025-03-04T10:22:33-01:00{1A2B3C4D-…}`.
//! La clave en sí (`msFVE-RecoveryPassword`) es confidencial: solo la ve quien tenga permiso.

use chrono::{DateTime, Utc};
use serde::Serialize;

use crate::decode;
use crate::model::{Cell, Entry};

pub const CLASS_FILTER: &str = "(objectClass=msFVE-RecoveryInformation)";
pub const A_PASSWORD: &str = "msFVE-RecoveryPassword";
/// Atributos sin la clave.
pub const KEY_ATTRS: &[&str] = &["cn", "msFVE-RecoveryGuid", "msFVE-VolumeGuid", "whenCreated"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryKey {
    pub dn: String,
    pub computer_dn: String,
    pub computer: String,
    /// ID de la clave (el que muestra la pantalla de recuperación), en mayúsculas.
    pub key_id: String,
    pub volume_id: String,
    pub created: Cell,
    pub in_managed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryPassword {
    pub dn: String,
    pub key_id: String,
    pub computer: String,
    pub password: Option<String>,
    pub note: Option<String>,
}

/// Equipo del ámbito con sus claves.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BitlockerComputer {
    pub dn: String,
    pub name: String,
    pub os: String,
    pub keys: usize,
    pub latest: Cell,
    pub state: Cell,
    pub in_managed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BitlockerList {
    pub computers: Vec<BitlockerComputer>,
    pub keys: Vec<RecoveryKey>,
    pub truncated: bool,
    pub base: String,
}

/// Fecha al principio del cn: `2025-03-04T10:22:33-01:00{…}`.
pub fn created_from_cn(cn: &str) -> Option<DateTime<Utc>> {
    let d = cn.split('{').next()?.trim();
    DateTime::parse_from_rfc3339(d).ok().map(|x| x.with_timezone(&Utc))
}

/// ID de la clave tomado del cn (entre llaves).
pub fn id_from_cn(cn: &str) -> Option<String> {
    let s = cn.split_once('{')?.1;
    Some(s.trim_end_matches('}').to_ascii_uppercase())
}

pub fn key_from_entry(e: &Entry, managed: &[String]) -> RecoveryKey {
    let cn = e.first("cn").map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn));
    let key_id = e
        .bin_first("msFVE-RecoveryGuid")
        .and_then(decode::guid_to_string)
        .map(|s| s.to_ascii_uppercase())
        .or_else(|| id_from_cn(&cn))
        .unwrap_or_default();
    let created = created_from_cn(&cn).or_else(|| e.first("whenCreated").and_then(decode::gentime_to_utc));
    let computer_dn = decode::parent_dn(&e.dn);
    RecoveryKey {
        dn: e.dn.clone(),
        computer: decode::rdn_value(&computer_dn),
        in_managed: decode::dn_is_under_any(&computer_dn, managed),
        computer_dn,
        key_id,
        volume_id: e.bin_first("msFVE-VolumeGuid").and_then(decode::guid_to_string).map(|s| s.to_ascii_uppercase()).unwrap_or_default(),
        created: created.map(|d| Cell::keyed(decode::fmt_local(d), d.to_rfc3339())).unwrap_or_else(|| Cell::keyed("", "0")),
    }
}

/// Lo escrito parece (parte de) un ID de clave: solo hexadecimal y guiones, al menos 4 cifras.
pub fn looks_like_key_id(s: &str) -> bool {
    let t = s.trim().trim_matches(|c| c == '{' || c == '}');
    let hex = t.chars().filter(|c| c.is_ascii_hexdigit()).count();
    hex >= 4 && t.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// GUID en texto → bytes en el orden en que AD lo guarda (mixto). Solo si está completo.
pub fn guid_bytes(s: &str) -> Option<[u8; 16]> {
    let h: String = s.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if h.len() != 32 {
        return None;
    }
    let b: Vec<u8> = (0..16).map(|i| u8::from_str_radix(&h[i * 2..i * 2 + 2], 16)).collect::<Result<_, _>>().ok()?;
    let order = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
    let mut out = [0u8; 16];
    for (i, o) in order.iter().enumerate() {
        out[i] = b[*o];
    }
    Some(out)
}

/// Filtro LDAP para buscar por ID de clave (completo o primeros caracteres).
pub fn key_id_filter(s: &str) -> String {
    let t = s.trim().trim_matches(|c| c == '{' || c == '}').to_ascii_uppercase();
    match guid_bytes(&t) {
        Some(b) => {
            let esc: String = b.iter().map(|x| format!("\\{x:02x}")).collect();
            format!("(&{CLASS_FILTER}(msFVE-RecoveryGuid={esc}))")
        }
        None => format!("(&{CLASS_FILTER}(cn=*{{{}*))", crate::filter::escape(&t)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nombre_de_la_clave() {
        let cn = "2025-03-04T10:22:33-01:00{1a2b3c4d-1111-2222-3333-444455556666}";
        assert_eq!(id_from_cn(cn).unwrap(), "1A2B3C4D-1111-2222-3333-444455556666");
        assert_eq!(created_from_cn(cn).unwrap().to_rfc3339(), "2025-03-04T11:22:33+00:00");
    }

    #[test]
    fn guid_ida_y_vuelta() {
        let g = "1A2B3C4D-1111-2222-3333-444455556666";
        let b = guid_bytes(g).unwrap();
        assert_eq!(decode::guid_to_string(&b).unwrap().to_ascii_uppercase(), g);
    }

    #[test]
    fn filtros() {
        assert!(looks_like_key_id("1A2B3C4D"));
        assert!(looks_like_key_id("{1a2b"));
        assert!(!looks_like_key_id("PC-NOR-001"));
        assert!(key_id_filter("1a2b3c4d").contains("(cn=*{1A2B3C4D*)"));
        assert!(key_id_filter("1A2B3C4D-1111-2222-3333-444455556666").contains("msFVE-RecoveryGuid=\\4d\\3c\\2b\\1a"));
    }
}
