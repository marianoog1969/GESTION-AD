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
}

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
        serde_json::from_str(&txt).map_err(|e| AdError::Other(format!("config.json dañado: {e}")))
    }

    pub fn save(&self) -> Result<()> {
        let p = Self::path()?;
        let tmp = p.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).expect("config serializable"))?;
        std::fs::rename(tmp, p)?;
        Ok(())
    }

    pub fn is_configured(&self) -> bool {
        self.managed_ou.as_deref().is_some_and(|s| !s.is_empty())
    }
}
