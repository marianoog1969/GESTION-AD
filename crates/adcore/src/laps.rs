//! LAPS: contraseña del administrador local de cada equipo.
//!
//! Se admiten las dos variantes que conviven en muchos dominios:
//! - **Windows LAPS** (`msLAPS-*`): contraseña en claro (`msLAPS-Password`, JSON) o cifrada con
//!   DPAPI-NG (`msLAPS-EncryptedPassword`), con historial opcional.
//! - **LAPS heredado** (`ms-Mcs-AdmPwd`): contraseña en claro en un atributo confidencial.
//!
//! El descifrado de DPAPI-NG lo hace Windows (`NCryptUnprotectSecret`) con la cuenta de la
//! sesión: solo funciona si esa cuenta está en el grupo autorizado por la directiva de LAPS.

use chrono::Utc;
use serde::Serialize;

use crate::decode;
use crate::model::{Cell, Entry};

pub const A_LEGACY_PWD: &str = "ms-Mcs-AdmPwd";
pub const A_LEGACY_EXP: &str = "ms-Mcs-AdmPwdExpirationTime";
pub const A_WIN_PWD: &str = "msLAPS-Password";
pub const A_WIN_ENC: &str = "msLAPS-EncryptedPassword";
pub const A_WIN_HIST: &str = "msLAPS-EncryptedPasswordHistory";
pub const A_WIN_EXP: &str = "msLAPS-PasswordExpirationTime";

/// Atributos para los listados (sin contraseñas).
pub const LIST_ATTRS: &[&str] = &[
    "objectClass", "cn", "dNSHostName", "operatingSystem", "userAccountControl", "lastLogonTimestamp", A_LEGACY_EXP, A_WIN_EXP,
];

/// Atributos para la ficha sin revelar la contraseña.
pub const STATUS_ATTRS: &[&str] = &["objectClass", "cn", "dNSHostName", "allowedAttributesEffective", A_LEGACY_EXP, A_WIN_EXP];

/// Atributos para la ficha (con contraseñas).
pub const SECRET_ATTRS: &[&str] = &[
    "objectClass", "cn", "dNSHostName", "allowedAttributesEffective", A_LEGACY_EXP, A_WIN_EXP, A_LEGACY_PWD, A_WIN_PWD, A_WIN_ENC, A_WIN_HIST,
];

/// Variante de LAPS que gestiona un equipo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LapsKind {
    Windows,
    Legacy,
    None,
}

impl LapsKind {
    pub fn label(self) -> &'static str {
        match self {
            LapsKind::Windows => "Windows LAPS",
            LapsKind::Legacy => "LAPS heredado",
            LapsKind::None => "Sin LAPS",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LapsPassword {
    pub account: Option<String>,
    pub password: String,
    /// Cuándo se fijó (solo Windows LAPS).
    pub updated: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LapsDetail {
    pub dn: String,
    pub name: String,
    pub kind: LapsKind,
    pub kind_label: String,
    /// La contraseña actual viene cifrada en AD (DPAPI-NG).
    pub encrypted: bool,
    pub current: Option<LapsPassword>,
    pub history: Vec<LapsPassword>,
    pub expires: Option<String>,
    pub state: Cell,
    /// Explicación cuando no hay contraseña que mostrar.
    pub note: Option<String>,
    /// Podemos forzar el cambio (escribir la fecha de caducidad).
    pub can_rotate: bool,
}

/// Fila del listado LAPS.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LapsRow {
    pub dn: String,
    pub name: String,
    pub dns: String,
    pub os: String,
    pub kind: LapsKind,
    pub kind_label: String,
    pub expires: Cell,
    pub state: Cell,
    pub in_managed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LapsList {
    pub rows: Vec<LapsRow>,
    /// El esquema tiene los atributos de cada variante.
    pub schema_windows: bool,
    pub schema_legacy: bool,
    pub truncated: bool,
    pub base: String,
}

/// Fechas de caducidad (FILETIME) de cada variante.
fn expirations(e: &Entry) -> (Option<i64>, Option<i64>) {
    let get = |a: &str| e.int(a).filter(|v| *v > 0);
    (get(A_WIN_EXP), get(A_LEGACY_EXP))
}

/// Variante y estado a partir de las fechas de caducidad.
pub fn kind_and_state(e: &Entry) -> (LapsKind, Option<i64>, Cell) {
    let (win, legacy) = expirations(e);
    let (kind, exp) = match (win, legacy) {
        (Some(w), _) => (LapsKind::Windows, Some(w)),
        (None, Some(l)) => (LapsKind::Legacy, Some(l)),
        _ => (LapsKind::None, None),
    };
    let state = match exp.and_then(|v| decode::filetime_to_utc(&v.to_string())) {
        None => Cell::chip("Sin LAPS", "bad"),
        Some(dt) if dt < Utc::now() => {
            let d = decode::days_since(dt);
            Cell::chip(if d > 0 { format!("Caducada hace {d} días") } else { "Caducada".into() }, "warn")
        }
        Some(_) => Cell::chip("Vigente", "ok"),
    };
    (kind, exp, state)
}

pub fn expires_cell(exp: Option<i64>) -> Cell {
    match exp.and_then(|v| decode::filetime_to_utc(&v.to_string())) {
        Some(dt) => Cell::keyed(decode::fmt_local(dt), dt.to_rfc3339()),
        None => Cell::keyed("", "0"),
    }
}

/// Contenido JSON de Windows LAPS: `{"n":"Administrador","t":"1d9…","p":"…"}`.
pub fn parse_windows_json(s: &str) -> Option<LapsPassword> {
    let v: serde_json::Value = serde_json::from_str(s.trim_matches(char::from(0)).trim()).ok()?;
    let password = v.get("p")?.as_str()?.to_string();
    let account = v.get("n").and_then(|x| x.as_str()).map(str::to_string);
    let updated = v
        .get("t")
        .and_then(|x| x.as_str())
        .and_then(|t| i64::from_str_radix(t, 16).ok())
        .and_then(|ft| decode::filetime_to_utc(&ft.to_string()))
        .map(decode::fmt_local);
    Some(LapsPassword { account, password, updated })
}

/// Separa la cabecera de 16 bytes de `msLAPS-EncryptedPassword` del blob DPAPI-NG.
/// Devuelve la fecha de actualización (FILETIME) y el blob.
pub fn split_encrypted(v: &[u8]) -> Option<(i64, &[u8])> {
    if v.len() < 17 {
        return None;
    }
    let u = |i: usize| u32::from_le_bytes([v[i], v[i + 1], v[i + 2], v[i + 3]]);
    let ft = ((u(0) as i64) << 32) | u(4) as i64;
    let size = u(8) as usize;
    let blob = &v[16..];
    let blob = if size > 0 && size <= blob.len() { &blob[..size] } else { blob };
    Some((ft, blob))
}

/// Texto UTF-16LE (con o sin NUL final) → String.
pub fn utf16le(b: &[u8]) -> String {
    let w: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    String::from_utf16_lossy(&w).trim_end_matches('\0').to_string()
}

/// Descifra un blob DPAPI-NG con la identidad de la sesión de Windows.
#[cfg(windows)]
pub fn unprotect(blob: &[u8]) -> std::result::Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{NCryptUnprotectSecret, NCRYPT_SILENT_FLAG};
    let mut out: *mut u8 = std::ptr::null_mut();
    let mut len = 0u32;
    unsafe { NCryptUnprotectSecret(None, NCRYPT_SILENT_FLAG, blob, None, None, &mut out, &mut len) }.map_err(|e| {
        format!("Windows no pudo descifrarla ({e}). Tu cuenta debe estar en el grupo autorizado para descifrar contraseñas LAPS")
    })?;
    if out.is_null() {
        return Err("Windows devolvió un resultado vacío".into());
    }
    let v = unsafe { std::slice::from_raw_parts(out, len as usize) }.to_vec();
    unsafe {
        LocalFree(Some(HLOCAL(out as _)));
    }
    Ok(v)
}

#[cfg(not(windows))]
pub fn unprotect(_blob: &[u8]) -> std::result::Result<Vec<u8>, String> {
    Err("el descifrado de Windows LAPS solo está disponible en Windows".into())
}

/// Descifra un valor de `msLAPS-EncryptedPassword(History)`.
pub fn decrypt_value(v: &[u8]) -> std::result::Result<LapsPassword, String> {
    let (ft, blob) = split_encrypted(v).ok_or("valor cifrado con formato desconocido")?;
    let plain = unprotect(blob)?;
    let mut p = parse_windows_json(&utf16le(&plain)).ok_or("el contenido descifrado no tiene el formato esperado")?;
    if p.updated.is_none() {
        p.updated = decode::filetime_to_utc(&ft.to_string()).map(decode::fmt_local);
    }
    Ok(p)
}

/// Ficha LAPS a partir de la entrada leída con `SECRET_ATTRS`. Descifra si hace falta (bloqueante).
pub fn detail(e: &Entry) -> LapsDetail {
    let (kind, exp, state) = kind_and_state(e);
    let writable = e.all("allowedAttributesEffective");
    let can = |a: &str| writable.iter().any(|x| x.eq_ignore_ascii_case(a));
    let mut d = LapsDetail {
        dn: e.dn.clone(),
        name: e.first("cn").map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn)),
        kind,
        kind_label: kind.label().into(),
        encrypted: false,
        current: None,
        history: vec![],
        expires: exp.and_then(|v| decode::filetime_to_utc(&v.to_string())).map(decode::fmt_local),
        state,
        note: None,
        can_rotate: match kind {
            LapsKind::Windows => can(A_WIN_EXP),
            LapsKind::Legacy => can(A_LEGACY_EXP),
            LapsKind::None => false,
        },
    };
    let mut errors = Vec::new();
    if let Some(enc) = e.bin_first(A_WIN_ENC) {
        d.encrypted = true;
        match decrypt_value(enc) {
            Ok(p) => d.current = Some(p),
            Err(err) => errors.push(err),
        }
        if let Some(hist) = e.bin.get(&A_WIN_HIST.to_ascii_lowercase()) {
            for h in hist {
                if let Ok(p) = decrypt_value(h) {
                    d.history.push(p);
                }
            }
        }
    }
    if d.current.is_none() {
        if let Some(p) = e.first(A_WIN_PWD).and_then(parse_windows_json) {
            d.current = Some(p);
        } else if let Some(p) = e.first(A_LEGACY_PWD) {
            d.current = Some(LapsPassword { account: None, password: p.to_string(), updated: None });
        }
    }
    if d.current.is_none() {
        d.note = Some(if let Some(err) = errors.into_iter().next() {
            err
        } else if kind == LapsKind::None {
            "Este equipo no tiene contraseña LAPS en el directorio: la directiva no se aplica o el equipo nunca la ha publicado.".into()
        } else {
            "No tienes permiso para leer la contraseña de este equipo (el atributo es confidencial y la delegación no lo incluye).".into()
        });
    }
    d.history.sort_by(|a, b| b.updated.cmp(&a.updated));
    d
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_windows() {
        let p = parse_windows_json(r#"{"n":"Administrador","t":"1d8f0a6e5c3b2a0","p":"Xy7#pQ!"}"#).unwrap();
        assert_eq!(p.account.as_deref(), Some("Administrador"));
        assert_eq!(p.password, "Xy7#pQ!");
        assert!(p.updated.is_some());
    }

    #[test]
    fn cabecera_cifrada() {
        let mut v = vec![0u8; 16];
        v[0..4].copy_from_slice(&0x01d8_f0a6u32.to_le_bytes());
        v[4..8].copy_from_slice(&0xe5c3_b2a0u32.to_le_bytes());
        v[8..12].copy_from_slice(&3u32.to_le_bytes());
        v.extend([1, 2, 3, 4]);
        let (ft, blob) = split_encrypted(&v).unwrap();
        assert_eq!(ft, 0x01d8_f0a6_e5c3_b2a0);
        assert_eq!(blob, &[1, 2, 3]);
    }

    #[test]
    fn texto_utf16() {
        let b: Vec<u8> = "hola\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(utf16le(&b), "hola");
    }

    #[test]
    fn estados() {
        let mut e = Entry::default();
        e.attrs.insert("objectclass".into(), vec!["computer".into()]);
        assert_eq!(kind_and_state(&e).0, LapsKind::None);
        let future = decode::utc_to_filetime(Utc::now() + chrono::Duration::days(10));
        e.attrs.insert(A_LEGACY_EXP.to_ascii_lowercase(), vec![future.to_string()]);
        let (k, _, s) = kind_and_state(&e);
        assert_eq!((k, s.tone), (LapsKind::Legacy, Some("ok")));
        let past = decode::utc_to_filetime(Utc::now() - chrono::Duration::days(5));
        e.attrs.insert(A_WIN_EXP.to_ascii_lowercase(), vec![past.to_string()]);
        let (k, _, s) = kind_and_state(&e);
        assert_eq!((k, s.tone), (LapsKind::Windows, Some("warn")));
        let d = detail(&e);
        assert!(d.current.is_none() && d.note.is_some());
    }
}
