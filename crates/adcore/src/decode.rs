//! Conversión de los formatos propios de AD a valores legibles.

use chrono::{DateTime, Local, NaiveDateTime, TimeZone, Utc};

/// Segundos entre 1601-01-01 y 1970-01-01.
const EPOCH_DIFF_SECS: i64 = 11_644_473_600;

/// Bits de userAccountControl que usamos.
pub mod uac {
    pub const ACCOUNTDISABLE: u32 = 0x0002;
    pub const LOCKOUT: u32 = 0x0010;
    pub const PASSWD_NOTREQD: u32 = 0x0020;
    pub const PASSWD_CANT_CHANGE: u32 = 0x0040;
    pub const NORMAL_ACCOUNT: u32 = 0x0200;
    pub const WORKSTATION_TRUST_ACCOUNT: u32 = 0x1000;
    pub const SERVER_TRUST_ACCOUNT: u32 = 0x2000;
    pub const DONT_EXPIRE_PASSWORD: u32 = 0x1_0000;
    pub const SMARTCARD_REQUIRED: u32 = 0x4_0000;
    pub const TRUSTED_FOR_DELEGATION: u32 = 0x8_0000;
    pub const NOT_DELEGATED: u32 = 0x10_0000;
    pub const DONT_REQ_PREAUTH: u32 = 0x40_0000;
    pub const PASSWORD_EXPIRED: u32 = 0x80_0000;
}

/// FILETIME (intervalos de 100 ns desde 1601) → fecha UTC. 0 y "nunca" → None.
pub fn filetime_to_utc(raw: &str) -> Option<DateTime<Utc>> {
    let v: i64 = raw.trim().parse().ok()?;
    if v <= 0 || v == i64::MAX {
        return None;
    }
    let secs = v / 10_000_000 - EPOCH_DIFF_SECS;
    let nanos = ((v % 10_000_000) * 100) as u32;
    Utc.timestamp_opt(secs, nanos).single()
}

/// Fecha UTC → FILETIME, para construir filtros.
pub fn utc_to_filetime(dt: DateTime<Utc>) -> i64 {
    (dt.timestamp() + EPOCH_DIFF_SECS) * 10_000_000 + (dt.timestamp_subsec_nanos() as i64 / 100)
}

/// GeneralizedTime de AD ("20261215083012.0Z") → fecha UTC.
pub fn gentime_to_utc(raw: &str) -> Option<DateTime<Utc>> {
    let s = raw.trim().trim_end_matches('Z');
    let s = s.split('.').next()?;
    NaiveDateTime::parse_from_str(s, "%Y%m%d%H%M%S").ok().map(|n| n.and_utc())
}

/// Fecha UTC → GeneralizedTime, para filtros sobre whenCreated/whenChanged.
pub fn utc_to_gentime(dt: DateTime<Utc>) -> String {
    dt.format("%Y%m%d%H%M%S.0Z").to_string()
}

/// Formato de fecha para mostrar y exportar (hora local, estilo español).
pub fn fmt_local(dt: DateTime<Utc>) -> String {
    dt.with_timezone(&Local).format("%d/%m/%Y %H:%M").to_string()
}

/// SID binario → "S-1-5-21-…".
pub fn sid_to_string(b: &[u8]) -> Option<String> {
    if b.len() < 8 {
        return None;
    }
    let rev = b[0];
    let count = b[1] as usize;
    if b.len() < 8 + count * 4 {
        return None;
    }
    let mut auth: u64 = 0;
    for x in &b[2..8] {
        auth = (auth << 8) | *x as u64;
    }
    let mut s = format!("S-{rev}-{auth}");
    for i in 0..count {
        let o = 8 + i * 4;
        let sub = u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]);
        s.push_str(&format!("-{sub}"));
    }
    Some(s)
}

/// GUID binario (orden mixto de Windows) → texto.
pub fn guid_to_string(b: &[u8]) -> Option<String> {
    if b.len() != 16 {
        return None;
    }
    Some(format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    ))
}

/// Primer RDN de un DN ("CN=Ana García,OU=…" → "Ana García"), respetando comas escapadas.
pub fn rdn_value(dn: &str) -> String {
    let first = split_dn(dn).into_iter().next().unwrap_or_default();
    unescape_dn(first.split_once('=').map(|(_, v)| v).unwrap_or(&first))
}

/// DN del padre.
pub fn parent_dn(dn: &str) -> String {
    let parts = split_dn(dn);
    if parts.len() <= 1 {
        return String::new();
    }
    parts[1..].join(",")
}

/// Ruta legible de OUs ("Sede Norte › Usuarios") relativa al dominio.
pub fn ou_path(dn: &str) -> String {
    let parts = split_dn(&parent_dn(dn));
    let mut names: Vec<String> = parts
        .iter()
        .filter(|p| !p.to_ascii_uppercase().starts_with("DC="))
        .map(|p| unescape_dn(p.split_once('=').map(|(_, v)| v).unwrap_or(p)))
        .collect();
    names.reverse();
    names.join(" › ")
}

/// ¿`dn` está dentro de `base` (o es `base`)?
/// ¿Está el DN dentro de alguna de las OUs?
pub fn dn_is_under_any(dn: &str, bases: &[String]) -> bool {
    bases.iter().any(|b| dn_is_under(dn, b))
}

pub fn dn_is_under(dn: &str, base: &str) -> bool {
    if base.is_empty() {
        return false;
    }
    let d = dn.to_ascii_lowercase();
    let b = base.to_ascii_lowercase();
    d == b || d.ends_with(&format!(",{b}"))
}

pub fn split_dn(dn: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut esc = false;
    for ch in dn.chars() {
        if esc {
            cur.push(ch);
            esc = false;
        } else if ch == '\\' {
            cur.push(ch);
            esc = true;
        } else if ch == ',' {
            out.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(ch);
        }
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

fn unescape_dn(v: &str) -> String {
    let mut out = String::new();
    let mut it = v.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\\' {
            if let Some(n) = it.next() {
                out.push(n);
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Días transcurridos desde una fecha.
pub fn days_since(dt: DateTime<Utc>) -> i64 {
    (Utc::now() - dt).num_days()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filetime_roundtrip() {
        let dt = Utc.with_ymd_and_hms(2026, 12, 15, 8, 30, 0).unwrap();
        let ft = utc_to_filetime(dt);
        assert_eq!(filetime_to_utc(&ft.to_string()), Some(dt));
        assert_eq!(filetime_to_utc("0"), None);
        assert_eq!(filetime_to_utc("9223372036854775807"), None);
    }

    #[test]
    fn gentime() {
        let dt = gentime_to_utc("20261215083012.0Z").unwrap();
        assert_eq!(utc_to_gentime(dt), "20261215083012.0Z");
    }

    #[test]
    fn sid() {
        let b = [1u8, 2, 0, 0, 0, 0, 0, 5, 32, 0, 0, 0, 32, 2, 0, 0];
        assert_eq!(sid_to_string(&b).unwrap(), "S-1-5-32-544");
    }

    #[test]
    fn dn_helpers() {
        let dn = r"CN=García\, Ana,OU=Usuarios,OU=Sede Norte,DC=corp,DC=local";
        assert_eq!(rdn_value(dn), "García, Ana");
        assert_eq!(parent_dn(dn), "OU=Usuarios,OU=Sede Norte,DC=corp,DC=local");
        assert_eq!(ou_path(dn), "Sede Norte › Usuarios");
        assert!(dn_is_under(dn, "ou=sede norte,dc=corp,dc=local"));
        assert!(!dn_is_under(dn, "OU=Norte,DC=corp,DC=local"));
    }
}
