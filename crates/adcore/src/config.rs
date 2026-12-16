use std::collections::BTreeMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::{AdError, Result};

/// Ajustes de la aplicación, guardados en `%APPDATA%\ConsolaAD\config.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppConfig {
    /// DN de la OU que administra el usuario (permisos delegados). `None` = primer arranque pendiente.
    pub managed_ou: Option<String>,
    /// Nombre corto de la OU para mostrar.
    pub managed_ou_label: Option<String>,
    /// Controlador de dominio fijo. Vacío = el que devuelva Windows (DsGetDcName).
    pub server_override: Option<String>,
    /// Usar LDAPS (636) en lugar de LDAP con sellado Kerberos (389).
    pub use_ldaps: bool,
    /// Tamaño de página LDAP.
    pub page_size: i32,
    /// Máximo de filas que se traen en una consulta (protección de memoria).
    pub max_results: usize,
    /// Días sin iniciar sesión para considerar una cuenta inactiva.
    pub inactive_days: i64,
    /// "light" | "dark" | "system"
    pub theme: String,
    /// Estilo de PDF: "sencillo" (y más adelante "cis").
    pub pdf_style: String,
    /// Columnas visibles elegidas por tipo de objeto.
    pub columns: BTreeMap<String, Vec<String>>,
    /// OUs usadas recientemente (la actual incluida), para cambiar de una a otra con un clic.
    pub recent_ous: Vec<OuRef>,
}

/// Una OU recordada: DN y nombre corto.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OuRef {
    pub dn: String,
    pub label: String,
}

/// Cuántas OUs recientes se recuerdan.
pub const MAX_RECENT_OUS: usize = 12;

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            managed_ou: None,
            managed_ou_label: None,
            server_override: None,
            use_ldaps: false,
            page_size: 500,
            max_results: 20_000,
            inactive_days: 90,
            theme: "system".into(),
            pdf_style: "sencillo".into(),
            columns: BTreeMap::new(),
            recent_ous: Vec::new(),
        }
    }
}

/// Carpeta de datos de la aplicación.
pub fn data_dir() -> Result<PathBuf> {
    if let Ok(p) = std::env::var("CONSOLA_AD_DATA") {
        let p = PathBuf::from(p);
        std::fs::create_dir_all(&p)?;
        return Ok(p);
    }
    let dirs = directories::ProjectDirs::from("es", "ConsolaAD", "ConsolaAD")
        .ok_or_else(|| AdError::Other("No se encontró la carpeta de datos del usuario".into()))?;
    let p = dirs.data_dir().to_path_buf();
    std::fs::create_dir_all(&p)?;
    Ok(p)
}

impl AppConfig {
    fn path() -> Result<PathBuf> {
        Ok(data_dir()?.join("config.json"))
    }

    pub fn load() -> Result<Self> {
        let p = Self::path()?;
        if !p.exists() {
            return Ok(Self::default());
        }
        let txt = std::fs::read_to_string(&p)?;
        let mut c: Self = serde_json::from_str(&txt).map_err(|e| AdError::Other(format!("config.json dañado: {e}")))?;
        c.ensure_recent();
        Ok(c)
    }

    pub fn save(&self) -> Result<()> {
        let p = Self::path()?;
        let tmp = p.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).expect("config serializable"))?;
        std::fs::rename(tmp, p)?;
        Ok(())
    }

    /// Cambia la OU administrada y la pone la primera en la lista de recientes.
    pub fn set_managed_ou(&mut self, dn: &str, label: &str) {
        self.managed_ou = Some(dn.to_string());
        self.managed_ou_label = Some(label.to_string());
        self.recent_ous.retain(|o| !o.dn.eq_ignore_ascii_case(dn));
        self.recent_ous.insert(0, OuRef { dn: dn.to_string(), label: label.to_string() });
        self.recent_ous.truncate(MAX_RECENT_OUS);
    }

    /// Quita una OU de la lista de recientes (la actual no se puede quitar).
    pub fn forget_ou(&mut self, dn: &str) {
        let current = self.managed_ou.as_deref().unwrap_or("");
        if dn.eq_ignore_ascii_case(current) {
            return;
        }
        self.recent_ous.retain(|o| !o.dn.eq_ignore_ascii_case(dn));
    }

    /// Asegura que la OU actual aparece en recientes (configuraciones de la 0.1.0).
    pub fn ensure_recent(&mut self) {
        if let Some(dn) = self.managed_ou.clone().filter(|s| !s.is_empty()) {
            if !self.recent_ous.iter().any(|o| o.dn.eq_ignore_ascii_case(&dn)) {
                let label = self.managed_ou_label.clone().unwrap_or_else(|| dn.clone());
                self.recent_ous.insert(0, OuRef { dn, label });
            }
        }
    }

    pub fn is_configured(&self) -> bool {
        self.managed_ou.as_deref().is_some_and(|s| !s.is_empty())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recientes_sin_duplicados_y_actual_primero() {
        let mut c = AppConfig::default();
        c.set_managed_ou("OU=A,DC=x", "A");
        c.set_managed_ou("OU=B,DC=x", "B");
        c.set_managed_ou("ou=a,dc=x", "A");
        assert_eq!(c.recent_ous.len(), 2);
        assert_eq!(c.recent_ous[0].dn, "ou=a,dc=x");
        c.forget_ou("OU=A,DC=x");
        assert_eq!(c.recent_ous.len(), 2, "la actual no se olvida");
        c.forget_ou("OU=B,DC=x");
        assert_eq!(c.recent_ous.len(), 1);
    }

    #[test]
    fn config_antigua_incluye_la_ou_actual() {
        let mut c: AppConfig = serde_json::from_str(r#"{"managedOu":"OU=A,DC=x","managedOuLabel":"A"}"#).unwrap();
        c.ensure_recent();
        assert_eq!(c.recent_ous, vec![OuRef { dn: "OU=A,DC=x".into(), label: "A".into() }]);
    }
}
