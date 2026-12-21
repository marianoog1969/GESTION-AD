//! Papelera de reciclaje de AD: si está activada, qué usuarios y equipos de tu ámbito se han borrado
//! y restaurarlos a su OU (o a otra de tu ámbito).
//!
//! Los objetos borrados viven en `CN=Deleted Objects,<dominio>` y solo se ven con el control
//! «mostrar borrados». Restaurar es quitar `isDeleted` y devolverle un DN normal, en una sola
//! modificación con ese mismo control. Hace falta el derecho «Reanimar marcas de exclusión»
//! (Reanimate Tombstones) en el dominio, poder escribir en el objeto y crear hijos en la OU de destino.

use std::collections::HashMap;

use chrono::{DateTime, Duration, Utc};
use ldap3::controls::RawControl;
use ldap3::{Mod, Scope as LdapScope};
use serde::Serialize;

use crate::admin::escape_rdn;
use crate::client::{ad_reason, AdClient};
use crate::decode;
use crate::error::{AdError, Result};
use crate::model::{Entry, ObjectKind};

/// LDAP_SERVER_SHOW_DELETED_OID.
pub const SHOW_DELETED_OID: &str = "1.2.840.113556.1.4.417";

fn show_deleted() -> Vec<RawControl> {
    vec![RawControl { ctype: SHOW_DELETED_OID.into(), crit: true, val: None }]
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecycleStatus {
    /// `Some(true)` activada, `Some(false)` desactivada, `None` no se pudo saber.
    pub enabled: Option<bool>,
    /// Puedes ver el contenedor de objetos borrados.
    pub can_list: bool,
    /// Días que se conserva un objeto borrado antes de purgarse.
    pub lifetime_days: i64,
    pub container: String,
    /// Explicación cuando algo falta (papelera desactivada, sin permiso…).
    pub message: Option<String>,
    /// Objetos que AD dice que hay en «Deleted Objects» (aproximado), aunque no puedas verlos.
    pub approx_children: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedObject {
    /// DN actual en «Deleted Objects».
    pub dn: String,
    pub name: String,
    pub kind: ObjectKind,
    pub sam: Option<String>,
    pub display_name: Option<String>,
    pub description: Option<String>,
    pub deleted: Option<String>,
    /// Fecha de borrado en ISO, para ordenar.
    pub deleted_iso: Option<String>,
    pub purge: Option<String>,
    pub days_left: Option<i64>,
    /// Su OU de origen está en tu ámbito (si no, solo se puede restaurar en una OU tuya).
    pub in_scope: bool,
    /// OU donde estaba.
    pub last_parent: String,
    pub last_parent_path: String,
    /// La OU de origen también está borrada o ya no existe: hay que elegir otra.
    pub parent_missing: bool,
    /// DN que tendrá al restaurarlo en su OU.
    pub original_dn: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecycleList {
    pub status: RecycleStatus,
    pub items: Vec<DeletedObject>,
    pub truncated: bool,
    /// Borrados de fuera de tu ámbito que no se muestran.
    pub hidden_outside: usize,
    /// Usuarios y equipos borrados que tu cuenta ve en todo el dominio.
    pub total_seen: usize,
}

/// «…\0ADEL:guid» marca un objeto borrado; en la OU de origen indica que la OU también lo está.
pub fn is_deleted_dn(dn: &str) -> bool {
    let u = dn.to_ascii_uppercase();
    u.contains("\\0ADEL:") || u.contains("\nDEL:") || u.contains(",CN=DELETED OBJECTS,")
}

/// DN con el que vuelve a la vida: `CN=<último nombre>,<OU>`.
pub fn restored_dn(last_rdn: &str, parent: &str) -> String {
    format!("CN={},{}", escape_rdn(last_rdn), parent)
}

const ATTRS: &[&str] = &[
    "msDS-LastKnownRDN", "lastKnownParent", "sAMAccountName", "objectClass", "whenChanged", "displayName", "description", "isRecycled",
];

impl AdClient {
    fn deleted_container(&self) -> String {
        format!("CN=Deleted Objects,{}", self.info.default_nc)
    }

    /// ¿Está activada la papelera? ¿Puedes ver lo borrado? ¿Cuántos días se guarda?
    pub async fn recycle_status(&self) -> RecycleStatus {
        let cfg = &self.info.config_nc;
        let ds = format!("CN=Directory Service,CN=Windows NT,CN=Services,{cfg}");
        let feature = format!("CN=Recycle Bin Feature,CN=Optional Features,{ds}");
        let enabled = match self.read(&feature, &["msDS-EnabledFeatureBL"]).await {
            Ok(Some(e)) => Some(!e.all("msDS-EnabledFeatureBL").is_empty()),
            // Sin el objeto de la característica (bosque anterior a 2008 R2): no hay papelera.
            Ok(None) => Some(false),
            Err(_) => None,
        };
        let lifetime_days = match self.read(&ds, &["msDS-deletedObjectLifetime", "tombstoneLifetime"]).await {
            Ok(Some(e)) => e
                .first("msDS-deletedObjectLifetime")
                .or_else(|| e.first("tombstoneLifetime"))
                .and_then(|v| v.trim().parse().ok())
                .unwrap_or(60),
            _ => 180,
        };
        let container = self.deleted_container();
        // Sin «Leer propiedades» en el contenedor, AD lo devuelve igualmente pero sin atributos: por eso se
        // pide objectClass. Ver los objetos de dentro exige además «Listar contenido».
        let probe = self
            .search_with_controls(&container, LdapScope::Base, "(objectClass=*)", &["objectClass", "msDS-Approx-Immed-Subordinates"], 1, show_deleted())
            .await
            .ok()
            .and_then(|(v, _)| v.into_iter().next());
        let can_list = probe.as_ref().is_some_and(|e| !e.all("objectClass").is_empty());
        let approx = probe.as_ref().and_then(|e| e.first("msDS-Approx-Immed-Subordinates")).and_then(|v| v.parse().ok());
        let message = match (enabled, can_list) {
            (Some(false), _) => Some(
                "La papelera de reciclaje de AD no está activada en este dominio. Sin ella, lo borrado queda solo como marca de exclusión, sin sus datos ni sus grupos, y no se restaura desde aquí. La activa un administrador del dominio (Centro de administración de Active Directory › Habilitar papelera de reciclaje, o Enable-ADOptionalFeature). Activarla no se puede deshacer y no recupera lo borrado antes.".into(),
            ),
            (_, false) => Some(
                "Tu cuenta no puede ver el contenedor de objetos borrados (Deleted Objects). Por defecto solo pueden los administradores del dominio. Un administrador puede darte lectura con: dsacls \"CN=Deleted Objects,…\" /takeownership y después dsacls … /G \"DOMINIO\\tu-grupo:LCRP\". Para restaurar hace falta además el derecho «Reanimar marcas de exclusión» en el dominio.".into(),
            ),
            (None, true) => Some("No se pudo comprobar si la papelera está activada; se muestra lo que hay en Deleted Objects.".into()),
            _ => None,
        };
        RecycleStatus { enabled, can_list, lifetime_days, container, message, approx_children: approx }
    }

    /// Usuarios y equipos borrados cuya OU de origen está en tu ámbito (con `all`, los de todo el dominio).
    pub async fn recycle_list(&self, managed: &[String], all: bool) -> Result<RecycleList> {
        let status = self.recycle_status().await;
        if !status.can_list {
            return Ok(RecycleList { status, items: Vec::new(), truncated: false, hidden_outside: 0, total_seen: 0 });
        }
        let f = "(&(isDeleted=TRUE)(!(isRecycled=TRUE))(|(objectClass=user)(objectClass=computer))(lastKnownParent=*))";
        let limit = self.max_results().max(5000);
        let (entries, truncated) =
            self.search_with_controls(&status.container, LdapScope::OneLevel, f, ATTRS, limit, show_deleted()).await?;
        let mut parents: HashMap<String, bool> = HashMap::new();
        let mut items = Vec::new();
        let mut hidden = 0;
        let total_seen = entries.len();
        let mut status = status;
        if total_seen == 0 {
            status.message = Some(match status.approx_children {
                Some(n) if n > 0 => format!(
                    "AD dice que hay unos {n} objetos en Deleted Objects, pero tu cuenta no puede ver ninguno: falta el permiso «Listar contenido» y «Leer todas las propiedades» sobre CN=Deleted Objects. Por defecto solo lo tienen los administradores del dominio; un administrador te lo puede dar con dsacls (ver el manual, F1)."
                ),
                _ => "Tu cuenta no ve ningún usuario ni equipo en Deleted Objects. Si acabas de borrar uno, lo más probable es que te falte el permiso «Listar contenido» y «Leer todas las propiedades» sobre CN=Deleted Objects, que por defecto solo tienen los administradores del dominio (ver el manual, F1).".into(),
            });
        }
        for e in entries {
            let parent = e.first("lastKnownParent").unwrap_or_default().to_string();
            let parent_deleted = is_deleted_dn(&parent);
            // Una OU borrada no está «en» el ámbito por su DN: no se puede saber de quién era.
            let in_scope = !parent_deleted && decode::dn_is_under_any(&parent, managed);
            if !in_scope && !all {
                hidden += 1;
                continue;
            }
            let exists = !parent_deleted
                && match parents.get(&parent.to_ascii_lowercase()) {
                    Some(v) => *v,
                    None => {
                        let v = matches!(self.read(&parent, &["1.1"]).await, Ok(Some(_)));
                        parents.insert(parent.to_ascii_lowercase(), v);
                        v
                    }
                };
            items.push(to_item(&e, parent, !exists, in_scope, status.lifetime_days));
        }
        items.sort_by(|a, b| b.deleted_iso.cmp(&a.deleted_iso));
        Ok(RecycleList { status, items, truncated, hidden_outside: hidden, total_seen })
    }

    /// Restaura un objeto borrado en su OU de origen o en `target`. Devuelve el DN nuevo.
    pub async fn recycle_restore(&self, dn: &str, target: Option<&str>) -> Result<String> {
        let (v, _) = self
            .search_with_controls(dn, LdapScope::Base, "(isDeleted=TRUE)", ATTRS, 1, show_deleted())
            .await
            .map_err(|_| AdError::Query("ese objeto ya no está en la papelera".into()))?;
        let e = v.into_iter().next().ok_or_else(|| AdError::Query("ese objeto ya no está en la papelera".into()))?;
        if e.first("isRecycled").is_some_and(|v| v.eq_ignore_ascii_case("TRUE")) {
            return Err(AdError::Denied("ya se ha purgado de la papelera: no se puede restaurar".into()));
        }
        if !matches!(e.kind(), ObjectKind::User | ObjectKind::Computer) {
            return Err(AdError::Query("solo se pueden restaurar usuarios y equipos".into()));
        }
        let rdn = e
            .first("msDS-LastKnownRDN")
            .map(str::to_string)
            .unwrap_or_else(|| decode::rdn_value(dn).split('\n').next().unwrap_or_default().to_string());
        let parent = target.map(str::to_string).or_else(|| e.first("lastKnownParent").map(str::to_string)).unwrap_or_default();
        if parent.is_empty() || is_deleted_dn(&parent) {
            return Err(AdError::Query("su OU de origen también está borrada: elige otra OU de destino".into()));
        }
        let new_dn = restored_dn(&rdn, &parent);
        let mods = vec![
            Mod::Delete(b"isDeleted".to_vec(), Default::default()),
            Mod::Replace(b"distinguishedName".to_vec(), [new_dn.as_bytes().to_vec()].into()),
        ];
        let res = self.modify_with_controls(dn, mods, show_deleted()).await?;
        match res.rc {
            0 => Ok(new_dn),
            50 => Err(AdError::Denied(
                "no tienes permiso para restaurar: hace falta el derecho «Reanimar marcas de exclusión» (Reanimate Tombstones) en el dominio, poder escribir en el objeto borrado y crear usuarios o equipos en la OU de destino".into(),
            )),
            68 => Err(AdError::Denied("ya existe un objeto con ese nombre en la OU de destino: restáuralo en otra OU o cambia el nombre del que existe".into())),
            32 => Err(AdError::Query("la OU de destino ya no existe: elige otra".into())),
            19 | 53 => Err(AdError::Denied(format!(
                "AD no deja restaurarlo (¿hay ya otra cuenta con el mismo nombre de inicio de sesión?){}",
                ad_reason(&res.text)
            ))),
            _ => {
                res.success()?;
                Ok(new_dn)
            }
        }
    }
}

fn to_item(e: &Entry, parent: String, parent_missing: bool, in_scope: bool, lifetime: i64) -> DeletedObject {
    let deleted: Option<DateTime<Utc>> = e.first("whenChanged").and_then(decode::gentime_to_utc);
    let purge = deleted.map(|d| d + Duration::days(lifetime));
    let name = e
        .first("msDS-LastKnownRDN")
        .map(str::to_string)
        .unwrap_or_else(|| decode::rdn_value(&e.dn).split('\n').next().unwrap_or_default().to_string());
    DeletedObject {
        dn: e.dn.clone(),
        original_dn: restored_dn(&name, &parent),
        kind: e.kind(),
        sam: e.first("sAMAccountName").map(str::to_string),
        display_name: e.first("displayName").map(str::to_string),
        description: e.first("description").map(str::to_string),
        deleted: deleted.map(decode::fmt_local),
        deleted_iso: deleted.map(|d| d.to_rfc3339()),
        purge: purge.map(decode::fmt_local),
        days_left: purge.map(|p| (p - Utc::now()).num_days().max(0)),
        last_parent_path: if is_deleted_dn(&parent) { "OU borrada".into() } else { decode::ou_path(&format!("CN=x,{parent}")) },
        in_scope,
        last_parent: parent,
        parent_missing,
        name,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deleted_dn() {
        assert!(is_deleted_dn("OU=Bajas\\0ADEL:1234,CN=Deleted Objects,DC=x,DC=y"));
        assert!(!is_deleted_dn("OU=Usuarios,OU=Sede,DC=x,DC=y"));
    }

    #[test]
    fn restored() {
        assert_eq!(restored_dn("Pérez, Juan", "OU=U,DC=x"), "CN=Pérez\\, Juan,OU=U,DC=x");
    }
}
