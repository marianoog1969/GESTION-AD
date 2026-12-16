use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum AdError {
    #[error("No se pudo localizar el dominio: {0}")]
    Discovery(String),
    #[error("Error LDAP: {0}")]
    Ldap(#[from] ldap3::LdapError),
    #[error("No hay conexión con el directorio")]
    NotConnected,
    #[error("Consulta no válida: {0}")]
    Query(String),
    #[error("Error de exportación: {0}")]
    Export(String),
    #[error("Error de almacenamiento local: {0}")]
    Store(#[from] rusqlite::Error),
    #[error("E/S: {0}")]
    Io(#[from] std::io::Error),
    #[error("Permiso denegado: {0}")]
    Denied(String),
    #[error("{0}")]
    Other(String),
}

impl AdError {
    /// Mensaje en español pensado para mostrarse al usuario, con pistas para errores frecuentes.
    pub fn friendly(&self) -> String {
        let msg = self.to_string();
        let lower = msg.to_lowercase();
        if lower.contains("rc=49") || lower.contains("invalid credentials") {
            return format!("{msg}. Kerberos no aceptó la credencial: comprueba que has iniciado sesión con una cuenta del dominio.");
        }
        if lower.contains("rc=8") || lower.contains("strongerauthrequired") {
            return format!("{msg}. El controlador exige firma LDAP: activa \"Usar LDAPS (636)\" en Ajustes.");
        }
        if lower.contains("timed out") || lower.contains("timeout") {
            return format!("{msg}. El controlador no respondió a tiempo.");
        }
        msg
    }
}

impl Serialize for AdError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.friendly())
    }
}

pub type Result<T> = std::result::Result<T, AdError>;
