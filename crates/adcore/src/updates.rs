//! Aviso de versiones nuevas publicadas en GitHub Releases.
//!
//! La consulta a la API la hace la interfaz (WebView2 ya usa el proxy y los certificados de Windows).
//! Aquí solo se guarda el token de lectura opcional (por si el repositorio es privado), en el Administrador de
//! credenciales de Windows (nunca en `config.json`), y se valida la página que se abre.

/// Página de versiones publicadas. Es la única dirección que la consola abre en el navegador.
pub const RELEASES_URL: &str = "https://github.com/marianoog1969/gestion-ad/releases";

/// Devuelve la dirección si es la página de versiones o una de sus versiones; si no, `None`.
pub fn release_url(url: &str) -> Option<String> {
    let base = url.get(..RELEASES_URL.len())?;
    let rest = &url[RELEASES_URL.len()..];
    let tag = rest.strip_prefix("/tag/");
    let ok = base.eq_ignore_ascii_case(RELEASES_URL)
        && (rest.is_empty() || tag.is_some_and(|t| !t.is_empty() && t.chars().all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c))));
    ok.then(|| url.to_string())
}

#[cfg(windows)]
mod cred {
    use windows::core::{w, PCWSTR, PWSTR};
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    };

    use crate::error::{AdError, Result};

    const TARGET: PCWSTR = w!("ConsolaAD/github-releases");

    fn err(e: windows::core::Error) -> AdError {
        AdError::Other(format!("Administrador de credenciales de Windows: {e}"))
    }

    pub fn load() -> Result<Option<String>> {
        let mut p: *mut CREDENTIALW = std::ptr::null_mut();
        if let Err(e) = unsafe { CredReadW(TARGET, CRED_TYPE_GENERIC, None, &mut p) } {
            return if e.code() == ERROR_NOT_FOUND.to_hresult() { Ok(None) } else { Err(err(e)) };
        }
        // SAFETY: CredReadW ha tenido éxito: `p` apunta a una credencial válida hasta CredFree.
        let token = unsafe {
            let c = &*p;
            let bytes = if c.CredentialBlob.is_null() { &[][..] } else { std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize) };
            let s = String::from_utf8_lossy(bytes).into_owned();
            CredFree(p as _);
            s
        };
        Ok(Some(token).filter(|t| !t.is_empty()))
    }

    pub fn save(token: &str) -> Result<()> {
        let mut target: Vec<u16> = unsafe { TARGET.as_wide() }.iter().copied().chain([0]).collect();
        let mut blob = token.as_bytes().to_vec();
        let c = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        unsafe { CredWriteW(&c, 0) }.map_err(err)
    }

    pub fn delete() -> Result<()> {
        match unsafe { CredDeleteW(TARGET, CRED_TYPE_GENERIC, None) } {
            Err(e) if e.code() != ERROR_NOT_FOUND.to_hresult() => Err(err(e)),
            _ => Ok(()),
        }
    }
}

#[cfg(not(windows))]
mod cred {
    use crate::error::{AdError, Result};

    pub fn load() -> Result<Option<String>> {
        Ok(None)
    }
    pub fn save(_token: &str) -> Result<()> {
        Err(AdError::Other("el token solo se puede guardar en Windows".into()))
    }
    pub fn delete() -> Result<()> {
        Ok(())
    }
}

/// Token de lectura guardado, si lo hay.
pub use cred::load as load_token;

/// Guarda el token; vacío lo borra.
pub fn save_token(token: &str) -> crate::Result<()> {
    match token.trim() {
        "" => cred::delete(),
        t => cred::save(t),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_se_abren_paginas_de_versiones_del_repositorio() {
        assert!(release_url(RELEASES_URL).is_some());
        assert!(release_url("https://github.com/marianoog1969/GESTION-AD/releases/tag/v1.7.0").is_some());
        for bad in [
            "",
            "https://github.com/marianoog1969/gestion-ad",
            "https://github.com/otro/gestion-ad/releases/tag/v1.7.0",
            "https://github.com/marianoog1969/gestion-ad/releases/tag/",
            "https://github.com/marianoog1969/gestion-ad/releases/tag/../../x",
            "https://github.com/marianoog1969/gestion-ad/releases/tag/v1\" & calc",
            "https://github.com/marianoog1969/gestion-ad/releasesx",
            "file:///C:/Windows/System32/calc.exe",
        ] {
            assert!(release_url(bad).is_none(), "{bad}");
        }
    }
}
