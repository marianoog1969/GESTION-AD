//! Especificación de una consulta y su resultado.

use serde::{Deserialize, Serialize};

use crate::attrs::{self, RenderCtx};
use crate::decode::{self, uac};
use crate::error::Result;
use crate::filter::{self, Condition};
use crate::model::{Cell, Entry, ObjectKind};

/// Dónde se busca.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Scope {
    /// La OU administrada y sus subOU.
    #[default]
    Managed,
    /// Todo el dominio (solo lectura fuera de la OU administrada).
    Domain,
    /// Una OU concreta.
    Custom { dn: String, #[serde(default = "yes")] subtree: bool },
}

fn yes() -> bool {
    true
}

/// Filtros especiales: unos se aplican tras la búsqueda (AD no permite expresarlos en LDAP) y otros
/// se calculan en el momento de consultar (fechas relativas a hoy) o usan atributos sin campo propio.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PostFilter {
    /// Bloqueada ahora mismo (msDS-User-Account-Control-Computed).
    LockedNow,
    /// Contraseña caducada ahora mismo.
    PasswordExpired,
    /// La cuenta caduca en los próximos 30 días.
    AccountExpiringSoon,
    /// La cuenta ya ha caducado (accountExpires en el pasado).
    AccountExpired,
    /// Marcada para cambiar la contraseña en el próximo inicio (pwdLastSet = 0).
    MustChangePassword,
    /// Cuentas protegidas por AdminSDHolder (adminCount = 1): son o han sido de grupos privilegiados.
    Privileged,
    /// Sin más grupos que el principal (Domain Users): memberOf vacío.
    OnlyPrimaryGroup,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuerySpec {
    pub kind: ObjectKind,
    #[serde(default)]
    pub scope: Scope,
    #[serde(default = "yes")]
    pub match_all: bool,
    #[serde(default)]
    pub conditions: Vec<Condition>,
    /// Filtro LDAP escrito a mano (modo avanzado). Se combina con Y.
    #[serde(default)]
    pub raw_filter: Option<String>,
    /// Columnas a devolver. Vacío = las de por defecto.
    #[serde(default)]
    pub columns: Vec<String>,
    #[serde(default)]
    pub post: Option<PostFilter>,
}

impl QuerySpec {
    pub fn new(kind: ObjectKind) -> Self {
        Self {
            kind,
            scope: Scope::Managed,
            match_all: true,
            conditions: vec![],
            raw_filter: None,
            columns: vec![],
            post: None,
        }
    }

    pub fn effective_columns(&self) -> Vec<String> {
        let cols: Vec<String> = self
            .columns
            .iter()
            .filter(|c| attrs::column(c).is_some())
            .cloned()
            .collect();
        if cols.is_empty() {
            attrs::default_columns(self.kind).into_iter().map(String::from).collect()
        } else {
            cols
        }
    }

    /// Filtro LDAP completo.
    pub fn build_filter(&self) -> Result<String> {
        let mut parts = vec![self.kind.base_filter().to_string()];
        let conds = self
            .conditions
            .iter()
            .map(filter::condition_to_filter)
            .collect::<Result<Vec<_>>>()?;
        if let Some(c) = filter::combine(&conds, self.match_all) {
            parts.push(c);
        }
        if let Some(raw) = self.raw_filter.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            filter::validate_raw(raw)?;
            parts.push(raw.to_string());
        }
        match self.post {
            Some(PostFilter::LockedNow) => parts.push("(lockoutTime>=1)".into()),
            Some(PostFilter::PasswordExpired) => parts.push(format!(
                "(!(userAccountControl:{}:={}))",
                filter::MATCH_BIT_AND,
                uac::DONT_EXPIRE_PASSWORD | uac::ACCOUNTDISABLE
            )),
            Some(PostFilter::AccountExpiringSoon) => parts.push(format!(
                "(&(accountExpires>={})(accountExpires<={}))",
                attrs::now_filetime_minus_days(0),
                attrs::now_filetime_minus_days(-30)
            )),
            Some(PostFilter::AccountExpired) => parts.push(format!("(&(accountExpires>=1)(accountExpires<={}))", attrs::now_filetime_minus_days(0))),
            Some(PostFilter::MustChangePassword) => parts.push("(pwdLastSet=0)".into()),
            Some(PostFilter::Privileged) => parts.push("(adminCount=1)".into()),
            Some(PostFilter::OnlyPrimaryGroup) => parts.push("(!(memberOf=*))".into()),
            None => {}
        }
        Ok(filter::combine(&parts, true).unwrap_or_default())
    }

    /// Atributos que hay que pedir al servidor.
    pub fn attrs(&self) -> Vec<String> {
        let mut a = attrs::attrs_for_columns(&self.effective_columns());
        for extra in ["userAccountControl", "msDS-User-Account-Control-Computed"] {
            if matches!(self.post, Some(PostFilter::LockedNow | PostFilter::PasswordExpired)) && !a.iter().any(|x| x.eq_ignore_ascii_case(extra)) {
                a.push(extra.into());
            }
        }
        a
    }

    pub fn post_filter_keeps(&self, e: &Entry) -> bool {
        let computed = e.int("msDS-User-Account-Control-Computed").unwrap_or(0) as u32;
        match self.post {
            None | Some(PostFilter::AccountExpiringSoon | PostFilter::AccountExpired | PostFilter::MustChangePassword | PostFilter::Privileged | PostFilter::OnlyPrimaryGroup) => true,
            Some(PostFilter::LockedNow) => computed & uac::LOCKOUT != 0,
            Some(PostFilter::PasswordExpired) => computed & uac::PASSWORD_EXPIRED != 0,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnOut {
    pub id: String,
    pub label: String,
    pub mono: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub dn: String,
    pub kind: ObjectKind,
    /// Está dentro de la OU administrada (se podrá modificar).
    pub in_managed: bool,
    pub cells: Vec<Cell>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<ColumnOut>,
    pub rows: Vec<Row>,
    pub truncated: bool,
    pub elapsed_ms: u128,
    pub filter: String,
    pub base: String,
}

/// Convierte entradas LDAP en filas.
pub fn to_rows(spec: &QuerySpec, entries: &[Entry], managed: &[String], ctx: &RenderCtx) -> (Vec<ColumnOut>, Vec<Row>) {
    let cols: Vec<&attrs::ColumnDef> = spec.effective_columns().iter().filter_map(|c| attrs::column(c)).collect();
    let columns = cols
        .iter()
        .map(|c| ColumnOut { id: c.id.into(), label: c.label.into(), mono: c.mono })
        .collect();
    let rows = entries
        .iter()
        .filter(|e| spec.post_filter_keeps(e))
        .map(|e| Row {
            dn: e.dn.clone(),
            kind: e.kind(),
            in_managed: decode::dn_is_under_any(&e.dn, managed),
            cells: cols.iter().map(|c| attrs::render(c, e, ctx)).collect(),
        })
        .collect();
    (columns, rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::filter::Op;

    #[test]
    fn filter_build() {
        let mut q = QuerySpec::new(ObjectKind::User);
        q.conditions.push(Condition { field: "departamento".into(), op: Op::Equals, value: "Compras".into() });
        q.conditions.push(Condition { field: "departamento".into(), op: Op::Equals, value: "Contabilidad".into() });
        q.match_all = false;
        assert_eq!(
            q.build_filter().unwrap(),
            "(&(&(objectCategory=person)(objectClass=user))(|(department=Compras)(department=Contabilidad)))"
        );
        q.raw_filter = Some("(title=Jefe*)".into());
        let mut p = QuerySpec::new(ObjectKind::User);
        p.post = Some(PostFilter::AccountExpiringSoon);
        let f = p.build_filter().unwrap();
        assert!(f.contains("(accountExpires>=") && f.contains("(accountExpires<="), "{f}");
        p.post = Some(PostFilter::OnlyPrimaryGroup);
        assert!(p.build_filter().unwrap().contains("(!(memberOf=*))"));
        assert!(q.build_filter().unwrap().ends_with("(title=Jefe*))"));
    }

    #[test]
    fn default_cols() {
        let q = QuerySpec::new(ObjectKind::Computer);
        let cols = q.effective_columns();
        assert!(cols.contains(&"so".to_string()));
        assert!(q.attrs().iter().any(|a| a == "operatingSystem"));
    }
}
