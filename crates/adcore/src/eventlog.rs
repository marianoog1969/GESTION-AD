//! Eventos del registro de seguridad: 4740 («se bloqueó una cuenta de usuario») en el PDC y los
//! inicios de sesión erróneos (4771, 4776 y 4625) en controladores y equipos.
//!
//! Se leen en remoto con la API de registros de eventos de Windows (wevtapi) usando la sesión
//! del usuario. Hace falta permiso para leer el registro de seguridad del equipo consultado
//! (grupo «Lectores del registro de eventos», administrador o equivalente).

use std::time::Duration;

use crate::error::{AdError, Result};
use crate::insight::{LockoutEvent, LogonFailure};

/// Saca `<TimeCreated SystemTime='…'/>`, `<Computer>` y el dato TargetDomainName
/// (en el 4740 es el «Nombre del equipo autor de la llamada») del XML de un evento.
pub fn parse_4740(xml: &str) -> Option<LockoutEvent> {
    Some(LockoutEvent {
        at: event_time(xml)?,
        account: data(xml, "TargetUserName").unwrap_or_default(),
        caller: data(xml, "TargetDomainName").unwrap_or_default().trim_start_matches('\\').to_string(),
        dc: event_host(xml),
    })
}

/// Inicio de sesión erróneo: 4771 (Kerberos), 4776 (NTLM) o 4625 (en el propio equipo).
/// Devuelve `None` si el evento es de otro tipo o no es un fallo.
pub fn parse_failure(xml: &str) -> Option<LogonFailure> {
    let id = event_id(xml)?;
    let clean = |s: Option<String>| s.map(|v| v.trim().trim_start_matches('\\').to_string()).filter(|v| !v.is_empty() && v != "-").unwrap_or_default();
    let ip = clean(data(xml, "IpAddress")).trim_start_matches("::ffff:").to_string();
    let ip = if matches!(ip.as_str(), "::1" | "127.0.0.1") { String::new() } else { ip };
    let (from, via, code) = match id {
        4771 => (String::new(), "Kerberos".to_string(), data(xml, "Status")),
        4776 => (clean(data(xml, "Workstation")), "NTLM".to_string(), data(xml, "Status")),
        4625 => {
            let sub = data(xml, "SubStatus").filter(|s| code_of(s) != Some(0));
            (clean(data(xml, "WorkstationName")), logon_type(&data(xml, "LogonType").unwrap_or_default()), sub.or_else(|| data(xml, "Status")))
        }
        _ => return None,
    };
    let code = code.unwrap_or_default();
    if code_of(&code) == Some(0) {
        return None;
    }
    Some(LogonFailure {
        at: event_time(xml)?,
        from: from.to_uppercase(),
        ip,
        via,
        reason: reason(id, &code),
        dc: event_host(xml),
    })
}

fn code_of(s: &str) -> Option<u32> {
    let t = s.trim();
    u32::from_str_radix(t.trim_start_matches("0x").trim_start_matches("0X"), 16).ok()
}

fn reason(id: u32, code: &str) -> String {
    let c = code_of(code).unwrap_or(0);
    let known = if id == 4771 {
        match c {
            0x18 => Some("contraseña incorrecta"),
            0x12 => Some("cuenta bloqueada o deshabilitada"),
            0x17 => Some("contraseña caducada"),
            _ => None,
        }
    } else {
        match c {
            0xC000_006A | 0xC000_006D => Some("contraseña incorrecta"),
            0xC000_0064 => Some("el usuario no existe"),
            0xC000_0234 => Some("cuenta bloqueada"),
            0xC000_0072 => Some("cuenta deshabilitada"),
            0xC000_0071 | 0xC000_0224 => Some("contraseña caducada o por cambiar"),
            0xC000_0193 => Some("cuenta caducada"),
            0xC000_006F => Some("fuera del horario permitido"),
            0xC000_0070 => Some("equipo no permitido para esta cuenta"),
            _ => None,
        }
    };
    known.map(str::to_string).unwrap_or_else(|| format!("código {code}"))
}

fn logon_type(t: &str) -> String {
    match t.trim() {
        "2" => "Inicio en el equipo",
        "3" => "Red (carpeta o impresora)",
        "4" => "Tarea programada",
        "5" => "Servicio",
        "7" => "Desbloqueo de pantalla",
        "10" => "Escritorio remoto",
        "11" => "Inicio en el equipo (en caché)",
        _ => "Inicio de sesión",
    }
    .to_string()
}

fn event_id(xml: &str) -> Option<u32> {
    // Puede llevar atributos: <EventID Qualifiers='0'>4771</EventID>
    let i = xml.find("<EventID")?;
    let a = xml[i..].find('>')? + i + 1;
    let b = xml[a..].find('<')? + a;
    xml[a..b].trim().parse().ok()
}

fn event_time(xml: &str) -> Option<String> {
    let at = attr_after(xml, "<TimeCreated", "SystemTime")?;
    Some(chrono::DateTime::parse_from_rfc3339(&at).ok()?.with_timezone(&chrono::Utc).to_rfc3339())
}

fn event_host(xml: &str) -> String {
    let dc = between(xml, "<Computer>", "</Computer>").unwrap_or_default();
    dc.split('.').next().unwrap_or(&dc).to_uppercase()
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

/// Condición XPath sobre TargetUserName. La comparación distingue mayúsculas y los eventos guardan la
/// cuenta como se escribió, así que se prueban las formas habituales.
fn user_clause(sam: &str) -> String {
    let safe: String = sam.chars().filter(|c| !matches!(c, '\'' | '"' | '<' | '>' | '&')).collect();
    let mut forms = vec![safe.clone(), safe.to_lowercase(), safe.to_uppercase()];
    forms.dedup();
    let or = forms.iter().map(|f| format!("Data[@Name='TargetUserName']='{f}'")).collect::<Vec<_>>().join(" or ");
    format!("*[EventData[{or}]]")
}

fn time_clause(ids: &str, hours: u32) -> String {
    format!("*[System[({ids}) and TimeCreated[timediff(@SystemTime) <= {}]]]", u64::from(hours) * 3_600_000)
}

/// Lo leído de un registro y si se llegó hasta el final (`false`: se acabó el tiempo o el máximo).
#[derive(Debug)]
pub struct EventPage<T> {
    pub items: Vec<T>,
    pub complete: bool,
}

/// Eventos 4740 de los últimos `days` días, del más reciente al más antiguo: los de `sam` o, sin él, todos.
pub fn lockouts(server: &str, sam: Option<&str>, days: u32) -> Result<EventPage<LockoutEvent>> {
    let mut q = time_clause("EventID=4740", days * 24);
    if let Some(s) = sam {
        q = format!("{q} and {}", user_clause(s));
    }
    read_events(server, &q, if sam.is_some() { 200 } else { 5000 }, Duration::from_secs(60), parse_4740)
}

/// Inicios de sesión erróneos de `sam` en un controlador o equipo en las últimas `hours` horas.
pub fn failures(server: &str, sam: &str, hours: u32) -> Result<EventPage<LogonFailure>> {
    // band(Keywords, …) deja solo los eventos de auditoría de error: el 4776 también se anota al acertar.
    let q = format!(
        "{} and *[System[band(Keywords,4503599627370496)]] and {}",
        time_clause("EventID=4771 or EventID=4776 or EventID=4625", hours),
        user_clause(sam)
    );
    read_events(server, &q, 100, Duration::from_secs(30), parse_failure)
}

/// Recorre la consulta y convierte cada evento con `parse`.
#[cfg(windows)]
fn read_events<T>(server: &str, query: &str, cap: usize, budget: Duration, parse: fn(&str) -> Option<T>) -> Result<EventPage<T>> {
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::System::EventLog::*;

    const NO_MORE_ITEMS: u32 = 0x8007_0103;
    const TIMEOUT: u32 = 0x8007_05B4;

    let started = std::time::Instant::now();
    let query = HSTRING::from(query);
    let channel = HSTRING::from("Security");
    let mut srv: Vec<u16> = server.encode_utf16().chain(std::iter::once(0)).collect();
    let deny = |e: windows::core::Error| match e.code().0 as u32 {
        0x8007_0005 => AdError::Denied(format!("no tienes permiso para leer el registro de seguridad de {server}")),
        0x8007_06BA => AdError::Query(format!("{server} no deja leer su registro de eventos por la red (apagado o cortafuegos)")),
        _ => AdError::Query(format!("no se pudo leer el registro de eventos de {server}: {}", e.message())),
    };
    unsafe {
        let login = EVT_RPC_LOGIN { Server: PWSTR(srv.as_mut_ptr()), User: PWSTR::null(), Domain: PWSTR::null(), Password: PWSTR::null(), Flags: EvtRpcLoginAuthNegotiate.0 as u32 };
        let session = EvtOpenSession(EvtRpcLogin, &login as *const _ as *const _, None, None).map_err(deny)?;
        let results = match EvtQuery(Some(session), &channel, &query, (EvtQueryChannelPath.0 | EvtQueryReverseDirection.0) as u32) {
            Ok(r) => r,
            Err(e) => {
                let _ = EvtClose(session);
                return Err(deny(e));
            }
        };
        let mut out = Vec::new();
        let mut complete = true;
        let mut failed = None;
        let mut buf: Vec<u16> = vec![0; 16 * 1024];
        'outer: loop {
            let mut handles = [0isize; 16];
            let mut got = 0u32;
            if let Err(e) = EvtNext(results, &mut handles, 5000, 0, &mut got) {
                match e.code().0 as u32 {
                    NO_MORE_ITEMS => break,
                    // El servidor sigue buscando (registros grandes con pocas coincidencias): se espera más.
                    TIMEOUT if started.elapsed() < budget => continue,
                    TIMEOUT => complete = false,
                    _ => {
                        complete = false;
                        failed = Some(e);
                    }
                }
                break;
            }
            for (i, h) in handles.iter().take(got as usize).map(|v| EVT_HANDLE(*v)).enumerate() {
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
                    out.extend(parse(&xml));
                }
                let _ = EvtClose(h);
                if out.len() >= cap {
                    for rest in handles.iter().take(got as usize).skip(i + 1) {
                        let _ = EvtClose(EVT_HANDLE(*rest));
                    }
                    complete = false;
                    break 'outer;
                }
            }
            if started.elapsed() >= budget {
                complete = false;
                break;
            }
        }
        let _ = EvtClose(results);
        let _ = EvtClose(session);
        match failed {
            Some(e) if out.is_empty() => Err(deny(e)),
            _ => Ok(EventPage { items: out, complete }),
        }
    }
}

#[cfg(not(windows))]
fn read_events<T>(_server: &str, _query: &str, _cap: usize, _budget: Duration, _parse: fn(&str) -> Option<T>) -> Result<EventPage<T>> {
    Err(AdError::Query("leer el registro de eventos solo es posible en Windows".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(id: u32, fields: &[(&str, &str)]) -> String {
        let d: String = fields.iter().map(|(k, v)| format!("<Data Name='{k}'>{v}</Data>")).collect();
        format!("<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='Microsoft-Windows-Security-Auditing'/><EventID>{id}</EventID><TimeCreated SystemTime='2026-12-20T14:05:00.1234567Z'/><Computer>DC01.corp.local</Computer></System><EventData>{d}</EventData></Event>")
    }

    #[test]
    fn evento_4740() {
        let e = parse_4740(&event(4740, &[("TargetUserName", "agarcia"), ("TargetDomainName", "PC-NOR-007"), ("TargetSid", "S-1-5-21-1")])).unwrap();
        assert_eq!(e.caller, "PC-NOR-007");
        assert_eq!(e.account, "agarcia");
        assert_eq!(e.dc, "DC01");
        assert!(e.at.starts_with("2026-12-20T14:05:00"));
    }

    #[test]
    fn inicios_erroneos() {
        let k = parse_failure(&event(4771, &[("TargetUserName", "agarcia"), ("Status", "0x18"), ("IpAddress", "::ffff:10.1.2.3")])).unwrap();
        assert_eq!((k.ip.as_str(), k.via.as_str(), k.reason.as_str()), ("10.1.2.3", "Kerberos", "contraseña incorrecta"));
        let n = parse_failure(&event(4776, &[("TargetUserName", "agarcia"), ("Workstation", "\\\\pc-nor-007"), ("Status", "0xc000006a")])).unwrap();
        assert_eq!((n.from.as_str(), n.reason.as_str()), ("PC-NOR-007", "contraseña incorrecta"));
        // Un 4776 con estado 0 es un acierto, no un fallo.
        assert!(parse_failure(&event(4776, &[("Workstation", "PC1"), ("Status", "0x0")])).is_none());
        let w = parse_failure(&event(4625, &[("Status", "0xc000006d"), ("SubStatus", "0xc0000234"), ("LogonType", "4"), ("WorkstationName", "-"), ("IpAddress", "127.0.0.1")])).unwrap();
        assert_eq!((w.from.as_str(), w.ip.as_str(), w.via.as_str(), w.reason.as_str()), ("", "", "Tarea programada", "cuenta bloqueada"));
        assert!(parse_failure(&event(4624, &[])).is_none());
    }

    #[test]
    fn filtro_por_cuenta() {
        let c = user_clause("AGarcia'");
        assert!(c.contains("='AGarcia'") && c.contains("='agarcia'") && c.contains("='AGARCIA'"));
        assert_eq!(c.matches('\'').count(), 12);
    }
}
