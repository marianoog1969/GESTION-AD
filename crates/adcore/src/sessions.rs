//! Usuarios con sesión abierta en los equipos (NetWkstaUserEnum).
//!
//! Se pregunta directamente a cada equipo por RPC (SMB, puerto 445), así que hace falta que
//! esté encendido, accesible y que tu cuenta sea administradora en él. Antes de preguntar se
//! comprueba que el puerto 445 responde, para no esperar a los equipos apagados.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUser {
    /// DOMINIO\cuenta tal como lo devuelve el equipo.
    pub account: String,
    /// DN de la cuenta en AD, si se encontró.
    pub dn: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostSessions {
    pub dn: String,
    pub name: String,
    pub host: String,
    pub users: Vec<SessionUser>,
    /// Motivo si no se pudo preguntar.
    pub error: Option<String>,
    pub ms: u128,
}

const PROBE_TIMEOUT: Duration = Duration::from_millis(1500);
const QUERY_TIMEOUT: Duration = Duration::from_secs(12);

/// Mensaje claro para los errores de red y de permisos más comunes.
pub fn explain(code: u32) -> String {
    match code {
        5 => "acceso denegado: tu cuenta no es administradora en ese equipo".into(),
        53 | 1722 | 1727 => "el equipo no responde por RPC (apagado o cortafuegos)".into(),
        1311 => "no hay servidor de inicio de sesión disponible".into(),
        2114 => "el servicio Estación de trabajo no está iniciado en el equipo".into(),
        c => format!("error de Windows {c}"),
    }
}

/// Cuentas con sesión en el equipo (sin cuentas de equipo ni repetidos).
#[cfg(windows)]
pub fn query_host(host: &str) -> std::result::Result<Vec<String>, String> {
    use windows::core::PCWSTR;
    use windows::Win32::NetworkManagement::NetManagement::{NetApiBufferFree, NetWkstaUserEnum, WKSTA_USER_INFO_1};

    let server: Vec<u16> = format!("\\\\{host}").encode_utf16().chain(std::iter::once(0)).collect();
    let mut out: Vec<String> = Vec::new();
    let mut resume = 0u32;
    loop {
        let mut buf: *mut u8 = std::ptr::null_mut();
        let mut read = 0u32;
        let mut total = 0u32;
        let rc = unsafe { NetWkstaUserEnum(PCWSTR(server.as_ptr()), 1, Some(&mut buf as *mut *mut u8), u32::MAX, Some(&mut read as *mut u32), &mut total, Some(&mut resume as *mut u32)) };
        if rc != 0 && rc != 234 {
            if !buf.is_null() {
                unsafe { NetApiBufferFree(Some(buf as _)) };
            }
            return Err(explain(rc));
        }
        if !buf.is_null() {
            let items = unsafe { std::slice::from_raw_parts(buf as *const WKSTA_USER_INFO_1, read as usize) };
            for it in items {
                let user = unsafe { it.wkui1_username.to_string() }.unwrap_or_default();
                let dom = unsafe { it.wkui1_logon_domain.to_string() }.unwrap_or_default();
                if user.is_empty() || user.ends_with('$') {
                    continue;
                }
                out.push(if dom.is_empty() { user } else { format!("{dom}\\{user}") });
            }
            unsafe { NetApiBufferFree(Some(buf as _)) };
        }
        if rc != 234 {
            break;
        }
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|u| seen.insert(u.to_lowercase()));
    out.sort_by_key(|u| u.to_lowercase());
    Ok(out)
}

#[cfg(not(windows))]
pub fn query_host(_host: &str) -> std::result::Result<Vec<String>, String> {
    Err("consultar sesiones solo está disponible en Windows".into())
}

/// ¿Responde el puerto 445?
pub(crate) async fn reachable(host: &str) -> bool {
    matches!(tokio::time::timeout(PROBE_TIMEOUT, tokio::net::TcpStream::connect((host, 445))).await, Ok(Ok(_)))
}

/// Pregunta a un equipo (con sondeo previo y tiempo máximo).
pub async fn ask(host: String) -> (std::result::Result<Vec<String>, String>, u128) {
    let started = Instant::now();
    if host.is_empty() {
        return (Err("el equipo no tiene nombre DNS en AD".into()), 0);
    }
    if !reachable(&host).await {
        return (Err("no responde en el puerto 445 (apagado, fuera de la red o cortafuegos)".into()), started.elapsed().as_millis());
    }
    let h = host.clone();
    let r = match tokio::time::timeout(QUERY_TIMEOUT, tokio::task::spawn_blocking(move || query_host(&h))).await {
        Ok(Ok(r)) => r,
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("sin respuesta en 12 s".into()),
    };
    (r, started.elapsed().as_millis())
}

/// Pregunta a muchos equipos a la vez (como mucho `parallel`), avisando del progreso.
pub async fn scan<F>(hosts: Vec<(String, String, String)>, parallel: usize, cancel: Option<crate::Cancel>, progress: F) -> Vec<HostSessions>
where
    F: Fn(usize, usize) + Send + Sync + 'static,
{
    let total = hosts.len();
    let done = Arc::new(AtomicUsize::new(0));
    let progress = Arc::new(progress);
    let sem = Arc::new(tokio::sync::Semaphore::new(parallel.max(1)));
    let mut set = tokio::task::JoinSet::new();
    for (dn, name, host) in hosts {
        let (sem, done, progress, cancel) = (sem.clone(), done.clone(), progress.clone(), cancel.clone());
        set.spawn(async move {
            let _permit = sem.acquire_owned().await;
            let (r, ms) = if cancel.as_ref().is_some_and(crate::cancelled) {
                (Err("Cancelado: no se ha consultado".to_string()), 0)
            } else {
                ask(host.clone()).await
            };
            let n = done.fetch_add(1, Ordering::Relaxed) + 1;
            progress(n, total);
            let (users, error) = match r {
                Ok(u) => (u.into_iter().map(|account| SessionUser { account, dn: None, name: None }).collect(), None),
                Err(e) => (vec![], Some(e)),
            };
            HostSessions { dn, name, host, users, error, ms }
        });
    }
    let mut out = Vec::with_capacity(total);
    while let Some(r) = set.join_next().await {
        if let Ok(h) = r {
            out.push(h);
        }
    }
    out.sort_by_key(|h| h.name.to_lowercase());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn equipo_inexistente() {
        let r = scan(vec![("CN=X".into(), "X".into(), "no-existe.invalid".into()), ("CN=Y".into(), "Y".into(), String::new())], 4, None, |_, _| {}).await;
        assert_eq!(r.len(), 2);
        assert!(r.iter().all(|h| h.error.is_some() && h.users.is_empty()));
    }
}
