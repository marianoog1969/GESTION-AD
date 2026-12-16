//! Construcción de filtros LDAP a partir de condiciones del constructor visual.

use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};

use crate::attrs::{self, FieldKind};
use crate::decode;
use crate::error::{AdError, Result};

/// Regla de coincidencia de bits de AD (AND bit a bit).
pub const MATCH_BIT_AND: &str = "1.2.840.113556.1.4.803";
/// Regla de pertenencia anidada (LDAP_MATCHING_RULE_IN_CHAIN).
pub const MATCH_IN_CHAIN: &str = "1.2.840.113556.1.4.1941";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Op {
    Equals,
    NotEquals,
    Contains,
    StartsWith,
    EndsWith,
    Present,
    Absent,
    /// Fecha: hace más de N días (o nunca, para último inicio).
    OlderThan,
    /// Fecha: hace menos de N días.
    NewerThan,
    IsTrue,
    IsFalse,
    /// Pertenencia directa.
    MemberOf,
    /// Pertenencia directa o anidada.
    MemberOfNested,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Condition {
    pub field: String,
    pub op: Op,
    #[serde(default)]
    pub value: String,
}

/// Escapa un valor para usarlo dentro de un filtro LDAP (RFC 4515).
pub fn escape(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for ch in v.chars() {
        match ch {
            '*' => out.push_str("\\2a"),
            '(' => out.push_str("\\28"),
            ')' => out.push_str("\\29"),
            '\\' => out.push_str("\\5c"),
            '\0' => out.push_str("\\00"),
            _ => out.push(ch),
        }
    }
    out
}

fn days(value: &str) -> Result<i64> {
    value
        .trim()
        .parse::<i64>()
        .ok()
        .filter(|d| *d >= 0)
        .ok_or_else(|| AdError::Query(format!("\"{value}\" no es un número de días válido")))
}

fn need_value(c: &Condition) -> Result<String> {
    let v = c.value.trim();
    if v.is_empty() {
        return Err(AdError::Query(format!("falta el valor en la condición \"{}\"", c.field)));
    }
    Ok(escape(v))
}

/// Traduce una condición a filtro LDAP.
pub fn condition_to_filter(c: &Condition) -> Result<String> {
    let f = attrs::field(&c.field).ok_or_else(|| AdError::Query(format!("campo desconocido: {}", c.field)))?;
    let out = match (f.kind, c.op) {
        (FieldKind::Text { attr }, Op::Equals) => format!("({attr}={})", need_value(c)?),
        (FieldKind::Text { attr }, Op::NotEquals) => format!("(!({attr}={}))", need_value(c)?),
        (FieldKind::Text { attr }, Op::Contains) => format!("({attr}=*{}*)", need_value(c)?),
        (FieldKind::Text { attr }, Op::StartsWith) => format!("({attr}={}*)", need_value(c)?),
        (FieldKind::Text { attr }, Op::EndsWith) => format!("({attr}=*{})", need_value(c)?),
        (FieldKind::Text { attr }, Op::Present) => format!("({attr}=*)"),
        (FieldKind::Text { attr }, Op::Absent) => format!("(!({attr}=*))"),

        (FieldKind::FileTime { attr }, Op::OlderThan) => {
            let ft = attrs::now_filetime_minus_days(days(&c.value)?);
            if attr.eq_ignore_ascii_case("lastLogonTimestamp") {
                // "Hace más de N días" incluye a quien nunca ha iniciado sesión.
                format!("(|(!({attr}=*))({attr}<={ft}))")
            } else {
                format!("(&({attr}>=1)({attr}<={ft}))")
            }
        }
        (FieldKind::FileTime { attr }, Op::NewerThan) => {
            let ft = attrs::now_filetime_minus_days(days(&c.value)?);
            format!("({attr}>={ft})")
        }
        (FieldKind::FileTime { attr }, Op::Present) => format!("({attr}>=1)"),
        (FieldKind::FileTime { attr }, Op::Absent) => format!("(|(!({attr}=*))({attr}=0))"),

        (FieldKind::GenTime { attr }, Op::OlderThan) => {
            let t = decode::utc_to_gentime(Utc::now() - Duration::days(days(&c.value)?));
            format!("({attr}<={t})")
        }
        (FieldKind::GenTime { attr }, Op::NewerThan) => {
            let t = decode::utc_to_gentime(Utc::now() - Duration::days(days(&c.value)?));
            format!("({attr}>={t})")
        }

        (FieldKind::UacFlag { bit }, Op::IsTrue) => format!("(userAccountControl:{MATCH_BIT_AND}:={bit})"),
        (FieldKind::UacFlag { bit }, Op::IsFalse) => format!("(!(userAccountControl:{MATCH_BIT_AND}:={bit}))"),

        (FieldKind::MemberOf, Op::MemberOf) => format!("(memberOf={})", need_value(c)?),
        (FieldKind::MemberOf, Op::MemberOfNested) => format!("(memberOf:{MATCH_IN_CHAIN}:={})", need_value(c)?),
        (FieldKind::MemberOf, Op::NotEquals) => format!("(!(memberOf:{MATCH_IN_CHAIN}:={}))", need_value(c)?),

        (FieldKind::HasMembers, Op::IsTrue) => "(member=*)".into(),
        (FieldKind::HasMembers, Op::IsFalse) => "(!(member=*))".into(),
        (FieldKind::GroupSecurity, Op::IsTrue) => format!("(groupType:{MATCH_BIT_AND}:=2147483648)"),
        (FieldKind::GroupSecurity, Op::IsFalse) => format!("(!(groupType:{MATCH_BIT_AND}:=2147483648))"),

        (_, op) => {
            return Err(AdError::Query(format!(
                "el operador {op:?} no se aplica al campo \"{}\"",
                f.label
            )))
        }
    };
    Ok(out)
}

/// Une varias condiciones con Y / O.
pub fn combine(parts: &[String], match_all: bool) -> Option<String> {
    match parts.len() {
        0 => None,
        1 => Some(parts[0].clone()),
        _ => Some(format!("({}{})", if match_all { "&" } else { "|" }, parts.concat())),
    }
}

/// Comprobación básica de paréntesis para filtros escritos a mano.
pub fn validate_raw(f: &str) -> Result<()> {
    let f = f.trim();
    if !f.starts_with('(') || !f.ends_with(')') {
        return Err(AdError::Query("un filtro LDAP debe ir entre paréntesis".into()));
    }
    let mut depth = 0i32;
    let mut esc = false;
    for ch in f.chars() {
        if esc {
            esc = false;
            continue;
        }
        match ch {
            '\\' => esc = true,
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth < 0 {
                    return Err(AdError::Query("paréntesis desequilibrados".into()));
                }
            }
            _ => {}
        }
    }
    if depth != 0 {
        return Err(AdError::Query("paréntesis desequilibrados".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(field: &str, op: Op, value: &str) -> Condition {
        Condition { field: field.into(), op, value: value.into() }
    }

    #[test]
    fn escapes() {
        assert_eq!(escape("a*b(c)\\"), "a\\2ab\\28c\\29\\5c");
        assert_eq!(escape("García"), "García");
    }

    #[test]
    fn text_ops() {
        assert_eq!(condition_to_filter(&c("departamento", Op::Contains, "Conta")).unwrap(), "(department=*Conta*)");
        assert_eq!(condition_to_filter(&c("correo", Op::Absent, "")).unwrap(), "(!(mail=*))");
        assert!(condition_to_filter(&c("departamento", Op::Equals, " ")).is_err());
    }

    #[test]
    fn flags_and_groups() {
        assert_eq!(
            condition_to_filter(&c("deshabilitada", Op::IsTrue, "")).unwrap(),
            "(userAccountControl:1.2.840.113556.1.4.803:=2)"
        );
        assert_eq!(
            condition_to_filter(&c("miembro_de", Op::MemberOfNested, "CN=G,DC=x")).unwrap(),
            "(memberOf:1.2.840.113556.1.4.1941:=CN=G,DC=x)"
        );
    }

    #[test]
    fn dates() {
        let f = condition_to_filter(&c("ultimo_inicio", Op::OlderThan, "90")).unwrap();
        assert!(f.starts_with("(|(!(lastLogonTimestamp=*))(lastLogonTimestamp<="));
        assert!(condition_to_filter(&c("ultimo_inicio", Op::OlderThan, "x")).is_err());
        assert!(condition_to_filter(&c("creado", Op::NewerThan, "30")).unwrap().starts_with("(whenCreated>="));
    }

    #[test]
    fn combine_and_validate() {
        assert_eq!(combine(&["(a=1)".into(), "(b=2)".into()], false).unwrap(), "(|(a=1)(b=2))");
        assert!(validate_raw("(&(a=1)(b=2))").is_ok());
        assert!(validate_raw("(&(a=1)(b=2)").is_err());
        assert!(validate_raw("a=1").is_err());
    }
}
