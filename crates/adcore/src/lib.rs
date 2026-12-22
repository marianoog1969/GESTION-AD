//! Núcleo de Consola AD.
//!
//! Todo lo que no depende de la interfaz vive aquí: localizar el dominio,
//! conectarse por LDAP con Kerberos, construir filtros, ejecutar consultas
//! paginadas, decodificar atributos de AD y exportar resultados.

pub mod admin;
pub mod attrs;
pub mod bitlocker;
pub mod bulk;
pub mod client;
pub mod config;
pub mod decode;
pub mod discovery;
pub mod error;
pub mod eventlog;
pub mod export;
pub mod filter;
pub mod health;
pub mod insight;
pub mod laps;
pub mod model;
pub mod predefined;
pub mod query;
pub mod sessions;
pub mod store;
pub mod updates;

pub use client::AdClient;

/// Señal para cancelar una operación larga (último inicio real, sesiones, acciones masivas).
pub type Cancel = std::sync::Arc<std::sync::atomic::AtomicBool>;

/// ¿Se ha pedido cancelar?
pub fn cancelled(c: &Cancel) -> bool {
    c.load(std::sync::atomic::Ordering::Relaxed)
}
pub use error::{AdError, Result};
