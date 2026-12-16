//! Localización del dominio a partir de la sesión de Windows.

use serde::Serialize;

use crate::error::{AdError, Result};

/// Lo que sabemos del dominio antes de conectar.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Locator {
    /// Nombre DNS del dominio (corp.local).
    pub dns_domain: String,
    /// FQDN del controlador elegido (dc01.corp.local).
    pub dc_fqdn: String,
    /// Bosque DNS.
    pub forest: Option<String>,
    /// Sitio de AD del controlador.
    pub dc_site: Option<String>,
    /// Sitio de AD de este equipo.
    pub client_site: Option<String>,
    /// Usuario de la sesión en formato DOMINIO\usuario.
    pub session_user: Option<String>,
    /// Cómo se localizó: "windows", "entorno", "manual".
    pub source: String,
}

/// Localiza el dominio. Si `server_override` tiene valor se usa como controlador.
pub fn locate(server_override: Option<&str>) -> Result<Locator> {
    let mut loc = platform_locate().or_else(|e| env_locate().ok_or(e))?;
    if let Some(s) = server_override.map(str::trim).filter(|s| !s.is_empty()) {
        loc.dc_fqdn = s.to_string();
        loc.source = "manual".into();
        if loc.dns_domain.is_empty() {
            loc.dns_domain = s.split_once('.').map(|(_, d)| d.to_string()).unwrap_or_default();
        }
    }
    if loc.dc_fqdn.is_empty() {
        return Err(AdError::Discovery(
            "no se encontró ningún controlador de dominio. Indica uno en Ajustes.".into(),
        ));
    }
    Ok(loc)
}

/// Variables de entorno: útiles en Windows como reserva y en Linux para desarrollo.
fn env_locate() -> Option<Locator> {
    let get = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    let dns_domain = get("AD_DOMAIN").or_else(|| get("USERDNSDOMAIN"))?.to_lowercase();
    let dc = get("AD_SERVER").or_else(|| {
        get("LOGONSERVER").map(|s| format!("{}.{}", s.trim_start_matches('\\'), dns_domain))
    })?;
    let session_user = match (get("USERDOMAIN"), get("USERNAME")) {
        (Some(d), Some(u)) => Some(format!("{d}\\{u}")),
        _ => None,
    };
    Some(Locator {
        dns_domain,
        dc_fqdn: dc.to_lowercase(),
        session_user,
        source: "entorno".into(),
        ..Default::default()
    })
}

#[cfg(windows)]
fn platform_locate() -> Result<Locator> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Networking::ActiveDirectory::{DsGetDcNameW, DOMAIN_CONTROLLER_INFOW};
    use windows::Win32::NetworkManagement::NetManagement::NetApiBufferFree;
    use windows::Win32::Security::Authentication::Identity::{GetUserNameExW, NameSamCompatible};

    const DS_DIRECTORY_SERVICE_REQUIRED: u32 = 0x0000_0010;
    const DS_RETURN_DNS_NAME: u32 = 0x4000_0000;

    unsafe fn pw(p: PWSTR) -> Option<String> {
        if p.is_null() {
            None
        } else {
            p.to_string().ok().filter(|s| !s.is_empty())
        }
    }

    let mut info: *mut DOMAIN_CONTROLLER_INFOW = std::ptr::null_mut();
    let rc = unsafe {
        DsGetDcNameW(
            PCWSTR::null(),
            PCWSTR::null(),
            None,
            PCWSTR::null(),
            DS_DIRECTORY_SERVICE_REQUIRED | DS_RETURN_DNS_NAME,
            &mut info,
        )
    };
    if rc != 0 || info.is_null() {
        return Err(AdError::Discovery(format!(
            "DsGetDcName devolvió el código {rc}. ¿Este equipo está unido al dominio?"
        )));
    }
    let loc = unsafe {
        let i = &*info;
        let dc = pw(i.DomainControllerName).unwrap_or_default();
        let l = Locator {
            dns_domain: pw(i.DomainName).unwrap_or_default().to_lowercase(),
            dc_fqdn: dc.trim_start_matches('\\').to_lowercase(),
            forest: pw(i.DnsForestName).map(|s| s.to_lowercase()),
            dc_site: pw(i.DcSiteName),
            client_site: pw(i.ClientSiteName),
            session_user: None,
            source: "windows".into(),
        };
        NetApiBufferFree(Some(info as *const _));
        l
    };

    let mut buf = vec![0u16; 512];
    let mut len = buf.len() as u32;
    let user = unsafe {
        if GetUserNameExW(NameSamCompatible, Some(PWSTR(buf.as_mut_ptr())), &mut len) {
            Some(String::from_utf16_lossy(&buf[..len as usize]))
        } else {
            None
        }
    };
    Ok(Locator { session_user: user, ..loc })
}

#[cfg(not(windows))]
fn platform_locate() -> Result<Locator> {
    Err(AdError::Discovery(
        "fuera de Windows define AD_DOMAIN y AD_SERVER (modo desarrollo)".into(),
    ))
}
