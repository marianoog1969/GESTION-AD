//! Eventos 4740 («se bloqueó una cuenta de usuario») del registro de seguridad del PDC.
//!
//! Se leen en remoto con la API de registros de eventos de Windows (wevtapi) usando la sesión
//! del usuario. Hace falta permiso para leer el registro de seguridad del controlador
//! (grupo «Lectores del registro de eventos» o equivalente).

use crate::error::{AdError, Result};
use crate::insight::LockoutEvent;

/// Saca `<TimeCreated SystemTime='…'/>`, `<Computer>` y el dato TargetDomainName
/// (en el 4740 es el «Nombre del equipo autor de la llamada») del XML de un evento.
pub fn parse_4740(xml: &str) -> Option<LockoutEvent> {
    let at = attr_after(xml, "<TimeCreated", "SystemTime")?;
    let dc = between(xml, "<Computer>", "</Computer>").unwrap_or_default();
    let caller = data(xml, "TargetDomainName").unwrap_or_default();
    let at = chrono::DateTime::parse_from_rfc3339(&at).ok()?.with_timezone(&chrono::Utc).to_rfc3339();
    Some(LockoutEvent { at, caller: caller.trim_start_matches('\\').to_string(), dc: dc.split('.').next().unwrap_or(&dc).to_uppercase() })
}

fn between(s: &str, a: &str, b: &str) -> Option<String> {
    let i = s.find(a)? + a.len();
    let j = s[i..].find(b)? + i;
    Some(s[i..j].trim().to_string())
}

fn attr_after(s: &str, tag: &str, attr: &str) -> Option<String> {
    let i = s.find(tag)?;
    let rest = &s[i..];
    let k = rest.find(&format!("{attr}="))? + attr.len() + 1;
    let q = rest[k..].chars().next()?;
    let end = rest[k + 1..].find(q)? + k + 1;
    Some(rest[k + 1..end].to_string())
}

fn data(s: &str, name: &str) -> Option<String> {
    for q in ['\'', '"'] {
        let a = format!("<Data Name={q}{name}{q}>");
        if let Some(v) = between(s, &a, "</Data>") {
            return Some(v);
        }
    }
    None
}

/// Eventos 4740 de `sam` en los últimos `days` días, del más reciente al más antiguo.
#[cfg(windows)]
pub fn lockouts(server: &str, sam: &str, days: u32) -> Result<Vec<LockoutEvent>> {
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::System::EventLog::*;

    let ms = u64::from(days) * 86_400_000;
    let safe: String = sam.chars().filter(|c| !matches!(c, '\'' | '"' | '<' | '>' | '&')).collect();
    let query = HSTRING::from(format!(
        "*[System[(EventID=4740) and TimeCreated[timediff(@SystemTime) <= {ms}]]] and *[EventData[Data[@Name='TargetUserName']='{safe}']]"
    ));
    let channel = HSTRING::from("Security");
    let mut srv: Vec<u16> = server.encode_utf16().chain(std::iter::once(0)).collect();
    let deny = |e: windows::core::Error| {
        let code = e.code().0 as u32;
        if code == 0x8007_0005 {
            AdError::Denied(format!("no tienes permiso para leer el registro de seguridad de {server}"))
        } else {
            AdError::Query(format!("no se pudo leer el registro de eventos de {server}: {}", e.message()))
        }
    };
    unsafe {
        let login = EVT_RPC_LOGIN { Server: PWSTR(srv.as_mut_ptr()), User: PWSTR::null(), Domain: PWSTR::null(), Password: PWSTR::null(), Flags: EvtRpcLoginAuthNegotiate.0 as u32 };
        let session = EvtOpenSession(EvtRpcLogin, &login as *const _ as *const _, None, None).map_err(deny)?;
        let results = EvtQuery(Some(session), &channel, &query, (EvtQueryChannelPath.0 | EvtQueryReverseDirection.0) as u32);
        let results = match results {
            Ok(r) => r,
            Err(e) => {
                let _ = EvtClose(session);
                return Err(deny(e));
            }
        };
        let mut out = Vec::new();
        let mut buf: Vec<u16> = vec![0; 16 * 1024];
        'outer: loop {
            let mut handles = [0isize; 16];
            let mut got = 0u32;
            if EvtNext(results, &mut handles, 5000, 0, &mut got).is_err() {
                break;
            }
            for h in handles.iter().take(got as usize).map(|v| EVT_HANDLE(*v)) {
                let mut used = 0u32;
                let mut props = 0u32;
                let mut ok = EvtRender(None, h, EvtRenderEventXml.0 as u32, (buf.len() * 2) as u32, Some(buf.as_mut_ptr() as *mut _), &mut used, &mut props);
                if ok.is_err() && (used as usize) > buf.len() * 2 {
                    buf.resize(used as usize / 2 + 1, 0);
                    ok = EvtRender(None, h, EvtRenderEventXml.0 as u32, (buf.len() * 2) as u32, Some(buf.as_mut_ptr() as *mut _), &mut used, &mut props);
                }
                if ok.is_ok() {
                    let n = (used as usize / 2).saturating_sub(1);
                    let xml = String::from_utf16_lossy(&buf[..n.min(buf.len())]);
                    if let Some(ev) = parse_4740(&xml) {
                        out.push(ev);
                    }
                }
                let _ = EvtClose(h);
                if out.len() >= 200 {
                    break 'outer;
                }
            }
        }
        let _ = EvtClose(results);
        let _ = EvtClose(session);
        Ok(out)
    }
}

#[cfg(not(windows))]
pub fn lockouts(_server: &str, _sam: &str, _days: u32) -> Result<Vec<LockoutEvent>> {
    Err(AdError::Query("leer el registro de eventos solo es posible en Windows".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evento_4740() {
        let xml = "<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='Microsoft-Windows-Security-Auditing'/><EventID>4740</EventID><TimeCreated SystemTime='2026-12-20T14:05:00.1234567Z'/><Computer>DC01.corp.local</Computer></System><EventData><Data Name='TargetUserName'>agarcia</Data><Data Name='TargetDomainName'>PC-NOR-007</Data><Data Name='TargetSid'>S-1-5-21-1</Data></EventData></Event>";
        let e = parse_4740(xml).unwrap();
        assert_eq!(e.caller, "PC-NOR-007");
        assert_eq!(e.dc, "DC01");
        assert!(e.at.starts_with("2026-12-20T14:05:00"));
    }
}
