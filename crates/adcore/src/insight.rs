//! Cambios recientes en el ámbito, origen de los bloqueos, acceso efectivo por grupos anidados y
//! contraseñas que caducan pronto.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use chrono::{DateTime, Utc};
use ldap3::Scope as LdapScope;
use serde::Serialize;

use crate::client::AdClient;
use crate::decode::{self, uac};
use crate::error::{AdError, Result};
use crate::filter;
use crate::model::{Entry, ObjectKind};

// ---------------------------------------------------------------- metadatos de replicación

/// Una línea de `msDS-ReplAttributeMetaData`: qué atributo cambió, cuándo y en qué DC se originó.
#[derive(Debug, Clone, PartialEq)]
pub struct AttrMeta {
    pub attr: String,
    pub at: DateTime<Utc>,
    pub dc: String,
}

/// Una línea de `msDS-ReplValueMetaData` (atributos enlazados como `member`).
#[derive(Debug, Clone, PartialEq)]
pub struct ValueMeta {
    pub attr: String,
    pub object_dn: String,
    pub at: DateTime<Utc>,
    pub removed: bool,
    pub dc: String,
}

fn tag<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    let open = format!("<{name}>");
    let close = format!("</{name}>");
    let a = xml.find(&open)? + open.len();
    let b = xml[a..].find(&close)? + a;
    Some(xml[a..b].trim())
}

fn xml_time(s: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(s.trim()).ok().map(|d| d.with_timezone(&Utc))
}

/// «CN=NTDS Settings,CN=DC01,CN=Servers,…» → «DC01». Un DC borrado sale como GUID: se deja igual.
pub fn dsa_name(dn: &str) -> String {
    let parts = decode::split_dn(dn);
    parts.get(1).map(|p| decode::rdn_value(p)).unwrap_or_else(|| dn.to_string())
}

pub fn parse_attr_meta(xml: &str) -> Option<AttrMeta> {
    Some(AttrMeta {
        attr: tag(xml, "pszAttributeName")?.to_string(),
        at: xml_time(tag(xml, "ftimeLastOriginatingChange")?)?,
        dc: tag(xml, "pszLastOriginatingDsaDN").map(dsa_name).unwrap_or_default(),
    })
}

pub fn parse_value_meta(xml: &str) -> Option<ValueMeta> {
    let deleted = tag(xml, "ftimeDeleted").and_then(xml_time).filter(|d| d.timestamp() > 0);
    Some(ValueMeta {
        attr: tag(xml, "pszAttributeName")?.to_string(),
        object_dn: tag(xml, "pszObjectDn")?.to_string(),
        at: xml_time(tag(xml, "ftimeLastOriginatingChange")?)?,
        removed: deleted.is_some(),
        dc: tag(xml, "pszLastOriginatingDsaDN").map(dsa_name).unwrap_or_default(),
    })
}

/// Atributos que cambian solos y no interesan en «qué ha cambiado».
const NOISE: &[&str] = &["lastLogonTimestamp", "dSCorePropagationData", "msDS-LastKnownRDN", "msDS-KeyCredentialLink", "msDS-SupportedEncryptionTypes"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub dn: String,
    pub name: String,
    pub kind: ObjectKind,
    /// Cambio más reciente (RFC 3339).
    pub at: String,
    /// Atributos cambiados en el periodo («member (+1)» en grupos).
    pub attrs: Vec<String>,
    pub dc: String,
    /// Quién, si se hizo desde esta consola (lo rellena quien conoce el registro).
    pub by: Option<String>,
}

/// Resume los metadatos de una entrada: atributos cambiados desde `since`, el más reciente primero.
pub fn change_of(e: &Entry, since: DateTime<Utc>) -> Option<Change> {
    let mut items: Vec<(DateTime<Utc>, String, String)> = Vec::new();
    for x in e.all("msDS-ReplAttributeMetaData").iter().filter_map(|x| parse_attr_meta(x)) {
        if x.at >= since && !NOISE.iter().any(|n| n.eq_ignore_ascii_case(&x.attr)) {
            items.push((x.at, x.attr, x.dc));
        }
    }
    let (vals, _) = e.ranged("msDS-ReplValueMetaData");
    let mut members: HashMap<(String, bool), (usize, DateTime<Utc>, String)> = HashMap::new();
    for v in vals.iter().filter_map(|x| parse_value_meta(x)).filter(|v| v.at >= since) {
        let k = members.entry((v.attr.clone(), v.removed)).or_insert((0, v.at, v.dc.clone()));
        k.0 += 1;
        if v.at > k.1 {
            k.1 = v.at;
            k.2 = v.dc;
        }
    }
    for ((attr, removed), (n, at, dc)) in members {
        items.push((at, format!("{attr} ({}{n})", if removed { "−" } else { "+" }), dc));
    }
    if items.is_empty() {
        return None;
    }
    items.sort_by(|a, b| b.0.cmp(&a.0));
    let (at, _, dc) = items[0].clone();
    Some(Change {
        dn: e.dn.clone(),
        name: e.first("displayName").or_else(|| e.first("cn")).unwrap_or(&e.dn).to_string(),
        kind: e.kind(),
        at: at.to_rfc3339(),
        attrs: items.into_iter().map(|(_, a, _)| a).fold(Vec::new(), |mut v, a| {
            if !v.contains(&a) {
                v.push(a);
            }
            v
        }),
        dc,
        by: None,
    })
}

// ---------------------------------------------------------------- origen del bloqueo

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockoutEvent {
    pub at: String,
    /// Cuenta bloqueada (sAMAccountName).
    pub account: String,
    /// «Equipo de origen» del evento 4740.
    pub caller: String,
    pub dc: String,
}

/// Un inicio de sesión erróneo leído del registro de seguridad.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogonFailure {
    pub at: String,
    /// Nombre del equipo desde el que se intentó (vacío si el evento solo trae la IP y no se pudo traducir).
    pub from: String,
    pub ip: String,
    /// Kerberos, NTLM o el tipo de inicio de sesión en el propio equipo.
    pub via: String,
    pub reason: String,
    /// Equipo o controlador que anotó el evento.
    pub dc: String,
}

/// Bloqueos recientes de todo el dominio leídos en el PDC.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockoutLog {
    pub pdc: Option<String>,
    pub events: Vec<LockoutEvent>,
    pub error: Option<String>,
    /// `false`: el registro es muy grande y no se llegó hasta el final.
    pub complete: bool,
}

/// Usuario del ámbito con inicios de sesión erróneos recientes o bloqueado.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BadLogon {
    pub dn: String,
    pub name: String,
    pub sam: String,
    pub locked: bool,
    pub locked_at: Option<String>,
    pub disabled: bool,
    /// Último intento erróneo en cualquier controlador, y en cuál fue.
    pub last_bad: Option<String>,
    pub last_bad_dc: String,
    /// Fallos seguidos (el contador más alto de todos los controladores; se pone a cero al acertar).
    pub count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BadLogons {
    pub rows: Vec<BadLogon>,
    pub dcs: usize,
    /// Controladores que no respondieron.
    pub silent: Vec<String>,
}

/// Resultado de buscar inicios erróneos en el registro de un equipo concreto.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostFailures {
    pub dn: String,
    pub name: String,
    pub failures: Vec<LogonFailure>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DcFailures {
    pub dc: String,
    pub bad_pwd_count: Option<i64>,
    pub last_bad: Option<String>,
    pub locked_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockoutSource {
    pub account: String,
    pub pdc: Option<String>,
    pub events: Vec<LockoutEvent>,
    pub events_error: Option<String>,
    pub events_complete: bool,
    pub failures: Vec<DcFailures>,
    /// Inicios de sesión erróneos anotados en los controladores, el más reciente primero.
    pub attempts: Vec<LogonFailure>,
    /// Controladores cuyo registro no se pudo leer.
    pub attempts_errors: Vec<String>,
    /// Equipo que más se repite en los bloqueos o, si no hay, en los inicios erróneos.
    pub probable: Option<String>,
}

/// El nombre más repetido (sin distinguir mayúsculas; se ignoran los vacíos y «-»).
pub fn most_common<'a>(names: impl Iterator<Item = &'a str>) -> Option<String> {
    let mut n: HashMap<String, usize> = HashMap::new();
    for e in names.filter(|e| !e.is_empty() && *e != "-") {
        *n.entry(e.to_uppercase()).or_default() += 1;
    }
    n.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))).map(|(k, _)| k)
}

fn short_host(h: &str) -> String {
    h.split('.').next().unwrap_or(h).to_uppercase()
}

/// Junta lo que dice cada controlador (badPasswordTime y badPwdCount no se replican).
#[derive(Default)]
struct BadAgg {
    last: Option<DateTime<Utc>>,
    dc: String,
    count: i64,
}

impl BadAgg {
    fn add(&mut self, dc: &str, last: Option<DateTime<Utc>>, count: i64) {
        self.count = self.count.max(count);
        if last > self.last {
            self.last = last;
            self.dc = short_host(dc);
        }
    }
}

// ---------------------------------------------------------------- acceso efectivo

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessNode {
    pub name: String,
    pub dn: String,
    pub note: Option<String>,
    pub direct: bool,
    /// Ya aparece más arriba en esta rama (anidamiento circular): no se repite.
    pub cycle: bool,
    pub children: Vec<AccessNode>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveAccess {
    pub primary: Option<String>,
    pub groups: Vec<AccessNode>,
    /// Grupos distintos en total (directos, heredados y principal).
    pub total: usize,
    pub truncated: bool,
}

// ---------------------------------------------------------------- caducidades

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Expiring {
    pub dn: String,
    pub name: String,
    pub sam: String,
    pub mail: String,
    /// Días que faltan (0 o menos: ya ha caducado).
    pub days: i64,
    pub expires: String,
}

/// Días que faltan, redondeando hacia arriba (mañana a cualquier hora = 1).
pub fn days_left(expires: DateTime<Utc>, now: DateTime<Utc>) -> i64 {
    let secs = (expires - now).num_seconds();
    if secs <= 0 {
        secs / 86_400
    } else {
        (secs + 86_399) / 86_400
    }
}

/// Lee en segundo plano los inicios erróneos de una cuenta en un controlador o equipo.
async fn logon_failures(server: String, sam: String, hours: u32) -> Result<Vec<LogonFailure>> {
    let s = server.clone();
    let run = tokio::task::spawn_blocking(move || crate::eventlog::failures(&s, &sam, hours));
    match tokio::time::timeout(Duration::from_secs(45), run).await {
        Ok(Ok(r)) => r.map(|p| p.items),
        Ok(Err(e)) => Err(AdError::Query(e.to_string())),
        Err(_) => Err(AdError::Query(format!("{server} no respondió en 45 s"))),
    }
}

/// Los eventos de Kerberos solo traen la IP: se busca su nombre en el DNS.
async fn name_ips(list: &mut [LogonFailure]) {
    let mut ips: Vec<String> = list.iter().filter(|a| a.from.is_empty() && !a.ip.is_empty()).map(|a| a.ip.clone()).collect();
    ips.sort();
    ips.dedup();
    ips.truncate(20);
    let runs = ips.into_iter().map(|ip| async move {
        let addr: std::net::IpAddr = ip.parse().ok()?;
        let run = tokio::task::spawn_blocking(move || dns_lookup::lookup_addr(&addr).ok());
        let name = tokio::time::timeout(Duration::from_secs(5), run).await.ok()?.ok()??;
        // Sin registro inverso, el sistema devuelve la propia IP.
        (name.parse::<std::net::IpAddr>().is_err()).then(|| (ip, short_host(&name)))
    });
    let names: HashMap<String, String> = futures::future::join_all(runs).await.into_iter().flatten().collect();
    for a in list.iter_mut().filter(|a| a.from.is_empty()) {
        if let Some(n) = names.get(&a.ip) {
            a.from = n.clone();
        }
    }
}

impl AdClient {
    /// Objetos del ámbito cambiados en las últimas `hours` horas, lo más reciente primero.
    pub async fn recent_changes(&self, managed: &[String], hours: i64) -> Result<Vec<Change>> {
        if managed.is_empty() {
            return Err(AdError::Query("todavía no has elegido la OU que administras".into()));
        }
        let since = Utc::now() - chrono::Duration::hours(hours);
        // Los metadatos de replicación son atributos construidos: el DC los calcula objeto a objeto. Los de
        // valores (altas y bajas en `member`) solo interesan en grupos y pueden ser enormes, así que se piden
        // aparte y solo para grupos. Todas las búsquedas van a la vez.
        let f_obj = format!(
            "(&(whenChanged>={})(|(objectCategory=person)(objectCategory=computer)))",
            decode::utc_to_gentime(since)
        );
        let f_grp = format!("(&(whenChanged>={})(objectCategory=group))", decode::utc_to_gentime(since));
        let a_obj: &[&str] = &["objectClass", "cn", "displayName", "whenChanged", "msDS-ReplAttributeMetaData"];
        let a_grp: &[&str] = &["objectClass", "cn", "displayName", "whenChanged", "msDS-ReplAttributeMetaData", "msDS-ReplValueMetaData"];
        let runs = managed
            .iter()
            .flat_map(|base| [(base, f_obj.as_str(), a_obj), (base, f_grp.as_str(), a_grp)])
            .map(|(base, f, a)| self.search_entries(base, LdapScope::Subtree, f, a, 500));
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for r in futures::future::join_all(runs).await {
            for e in r?.0 {
                if seen.insert(e.dn.to_lowercase()) {
                    if let Some(c) = change_of(&e, since) {
                        out.push(c);
                    }
                }
            }
        }
        out.sort_by(|a, b| b.at.cmp(&a.at));
        out.truncate(200);
        Ok(out)
    }

    /// DNS del emulador de PDC (donde se registran los bloqueos de todo el dominio).
    pub async fn pdc(&self) -> Result<String> {
        let nc = self.read(&self.info.default_nc, &["fSMORoleOwner"]).await?.ok_or_else(|| AdError::Query("no se pudo leer el dominio".into()))?;
        let ntds = nc.first("fSMORoleOwner").ok_or_else(|| AdError::Query("no se encontró el PDC".into()))?.to_string();
        let server = decode::parent_dn(&ntds);
        let s = self.read(&server, &["dNSHostName"]).await?.ok_or_else(|| AdError::Query("no se encontró el PDC".into()))?;
        s.first("dNSHostName").map(str::to_lowercase).ok_or_else(|| AdError::Query("el PDC no tiene nombre DNS".into()))
    }

    /// Por qué se bloquea una cuenta: eventos 4740 del PDC (últimos 7 días) y fallos en cada DC.
    pub async fn lockout_source(&self, dn: &str) -> Result<LockoutSource> {
        let e = self.read(dn, &["sAMAccountName"]).await?.ok_or_else(|| AdError::Query("el objeto ya no existe".into()))?;
        let sam = e.first("sAMAccountName").unwrap_or_default().to_string();
        let dcs = self.domain_controllers().await?;
        let mut set = tokio::task::JoinSet::new();
        for dc in dcs {
            let me = self.clone();
            let dn = dn.to_string();
            set.spawn(async move {
                let r = async {
                    let c = me.connect_to(&dc).await?;
                    c.read(&dn, &["badPwdCount", "badPasswordTime", "lockoutTime"]).await
                };
                let r = tokio::time::timeout(Duration::from_secs(20), r).await;
                (dc, r)
            });
        }
        let ft = |e: &Entry, a: &str| e.first(a).and_then(decode::filetime_to_utc).map(|d| d.to_rfc3339());
        let mut failures = Vec::new();
        while let Some(Ok((dc, r))) = set.join_next().await {
            failures.push(match r {
                Ok(Ok(Some(e))) => DcFailures { dc, bad_pwd_count: e.int("badPwdCount"), last_bad: ft(&e, "badPasswordTime"), locked_at: ft(&e, "lockoutTime"), error: None },
                Ok(Ok(None)) => DcFailures { dc, bad_pwd_count: None, last_bad: None, locked_at: None, error: Some("el objeto no existe en este DC".into()) },
                Ok(Err(e)) => DcFailures { dc, bad_pwd_count: None, last_bad: None, locked_at: None, error: Some(e.friendly()) },
                Err(_) => DcFailures { dc, bad_pwd_count: None, last_bad: None, locked_at: None, error: Some("sin respuesta en 20 s".into()) },
            });
        }
        failures.sort_by(|a, b| b.bad_pwd_count.unwrap_or(-1).cmp(&a.bad_pwd_count.unwrap_or(-1)).then(a.dc.cmp(&b.dc)));
        let log = self.lockout_log(Some(sam.clone()), 7).await;

        // Qué equipo falla: el registro de los controladores que han visto fallos esta semana y el del PDC.
        let recent = Utc::now() - chrono::Duration::days(7);
        let mut ask: Vec<String> = log.pdc.iter().cloned().collect();
        let mut seen: Vec<(&DcFailures, DateTime<Utc>)> = failures.iter().filter_map(|f| Some((f, xml_time(f.last_bad.as_deref()?)?))).filter(|(_, t)| *t >= recent).collect();
        seen.sort_by(|a, b| b.1.cmp(&a.1));
        for (f, _) in seen {
            if ask.len() < 6 && !ask.iter().any(|a| a.eq_ignore_ascii_case(&f.dc)) {
                ask.push(f.dc.clone());
            }
        }
        let mut attempts = Vec::new();
        let mut attempts_errors = Vec::new();
        let runs = ask.into_iter().map(|dc| logon_failures(dc, sam.clone(), 7 * 24));
        for r in futures::future::join_all(runs).await {
            match r {
                Ok(v) => attempts.extend(v),
                Err(e) => attempts_errors.push(e.friendly()),
            }
        }
        attempts.sort_by(|a, b| b.at.cmp(&a.at));
        name_ips(&mut attempts).await;
        // Los demás controladores reenvían los fallos al PDC: no son el origen.
        let dc_names: HashSet<String> = failures.iter().map(|f| short_host(&f.dc)).collect();
        let probable = most_common(log.events.iter().map(|e| e.caller.as_str()))
            .or_else(|| most_common(attempts.iter().map(|a| if a.from.is_empty() { a.ip.as_str() } else { a.from.as_str() }).filter(|n| !dc_names.contains(&n.to_uppercase()))));
        Ok(LockoutSource { account: sam, pdc: log.pdc, events: log.events, events_error: log.error, events_complete: log.complete, failures, attempts, attempts_errors, probable })
    }

    /// Eventos 4740 del PDC en los últimos `days` días: los de una cuenta o los de todo el dominio.
    pub async fn lockout_log(&self, sam: Option<String>, days: u32) -> LockoutLog {
        let pdc = match self.pdc().await {
            Ok(p) => p,
            Err(e) => return LockoutLog { pdc: None, events: Vec::new(), error: Some(e.friendly()), complete: false },
        };
        let p = pdc.clone();
        let run = tokio::task::spawn_blocking(move || crate::eventlog::lockouts(&p, sam.as_deref(), days));
        let r = match tokio::time::timeout(Duration::from_secs(90), run).await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => Err(AdError::Query(e.to_string())),
            Err(_) => Err(AdError::Query(format!("{pdc} no respondió en 90 s"))),
        };
        match r {
            Ok(v) => LockoutLog { pdc: Some(pdc), events: v.items, error: None, complete: v.complete },
            Err(e) => LockoutLog { pdc: Some(pdc), events: Vec::new(), error: Some(e.friendly()), complete: false },
        }
    }

    /// Usuarios del ámbito con inicios de sesión erróneos en las últimas `hours` horas, y los bloqueados.
    /// Ni la hora del último fallo ni el contador se replican: se pregunta a todos los controladores.
    pub async fn bad_logons(&self, managed: &[String], hours: i64) -> Result<BadLogons> {
        if managed.is_empty() {
            return Err(AdError::Query("todavía no has elegido la OU que administras".into()));
        }
        const USERS: &str = "(objectCategory=person)(objectClass=user)";
        let since = decode::utc_to_filetime(Utc::now() - chrono::Duration::hours(hours));
        let f_bad = format!("(&{USERS}(badPasswordTime>={since}))");
        let dcs = self.domain_controllers().await?;
        let total = dcs.len();
        let mut set = tokio::task::JoinSet::new();
        for dc in dcs {
            let (me, f, bases) = (self.clone(), f_bad.clone(), managed.to_vec());
            set.spawn(async move {
                let run = async {
                    let c = me.connect_to(&dc).await?;
                    let mut v = Vec::new();
                    for b in &bases {
                        v.extend(c.search_entries(b, LdapScope::Subtree, &f, &["badPasswordTime", "badPwdCount"], 20_000).await?.0);
                    }
                    Ok::<_, AdError>(v)
                };
                let r = tokio::time::timeout(Duration::from_secs(30), run).await;
                (dc, r)
            });
        }
        let mut agg: HashMap<String, BadAgg> = HashMap::new();
        let mut silent = Vec::new();
        while let Some(j) = set.join_next().await {
            let Ok((dc, r)) = j else { continue };
            let Ok(Ok(entries)) = r else {
                silent.push(short_host(&dc));
                continue;
            };
            for e in entries {
                agg.entry(e.dn.to_lowercase()).or_default().add(&dc, e.first("badPasswordTime").and_then(decode::filetime_to_utc), e.int("badPwdCount").unwrap_or(0));
            }
        }
        silent.sort();
        if total > 0 && silent.len() == total {
            return Err(AdError::Other("no se pudo consultar ningún controlador de dominio".into()));
        }

        // Nombre y estado de cada uno, y las cuentas bloqueadas aunque su último fallo sea anterior.
        let attrs = ["cn", "displayName", "sAMAccountName", "userAccountControl", "msDS-User-Account-Control-Computed", "lockoutTime", "badPasswordTime", "badPwdCount"];
        let mut entries = Vec::new();
        let f_locked = format!("(&{USERS}(lockoutTime>=1))");
        for r in futures::future::join_all(managed.iter().map(|b| self.search_entries(b, LdapScope::Subtree, &f_locked, &attrs, 20_000))).await {
            entries.extend(r?.0);
        }
        let mut have: HashSet<String> = HashSet::new();
        entries.retain(|e| have.insert(e.dn.to_lowercase()));
        let missing: Vec<String> = agg.keys().filter(|k| !have.contains(*k)).cloned().collect();
        for chunk in missing.chunks(50) {
            let or: String = chunk.iter().map(|dn| format!("(distinguishedName={})", filter::escape(dn))).collect();
            let (v, _) = self.search_entries(&self.info.default_nc, LdapScope::Subtree, &format!("(|{or})"), &attrs, 100).await?;
            entries.extend(v);
        }
        let mut rows = Vec::new();
        for e in entries {
            let computed = e.int("msDS-User-Account-Control-Computed").unwrap_or(0) as u32;
            let locked = computed & uac::LOCKOUT != 0;
            let own = agg.get(&e.dn.to_lowercase());
            if own.is_none() && !locked {
                continue;
            }
            let fallback = e.first("badPasswordTime").and_then(decode::filetime_to_utc);
            let last = own.and_then(|a| a.last).or(fallback);
            rows.push(BadLogon {
                name: e.first("displayName").or_else(|| e.first("cn")).unwrap_or(&e.dn).to_string(),
                sam: e.first("sAMAccountName").unwrap_or_default().to_string(),
                locked,
                locked_at: if locked { e.first("lockoutTime").and_then(decode::filetime_to_utc).map(|d| d.to_rfc3339()) } else { None },
                disabled: e.int("userAccountControl").unwrap_or(0) as u32 & uac::ACCOUNTDISABLE != 0,
                last_bad: last.map(|d| d.to_rfc3339()),
                last_bad_dc: own.map(|a| a.dc.clone()).filter(|d| !d.is_empty()).unwrap_or_else(|| short_host(&self.info.server)),
                count: own.map(|a| a.count).unwrap_or(0).max(e.int("badPwdCount").unwrap_or(0)),
                dn: e.dn,
            });
        }
        rows.sort_by(|a, b| b.locked.cmp(&a.locked).then(b.last_bad.cmp(&a.last_bad)));
        Ok(BadLogons { rows, dcs: total, silent })
    }

    /// Busca inicios erróneos de la cuenta en el registro de seguridad de esos equipos (últimos 7 días).
    pub async fn failures_on_hosts(&self, dn: &str, computers: Vec<(String, String)>) -> Result<Vec<HostFailures>> {
        let e = self.read(dn, &["sAMAccountName"]).await?.ok_or_else(|| AdError::Query("el objeto ya no existe".into()))?;
        let sam = e.first("sAMAccountName").unwrap_or_default().to_string();
        let runs = computers.into_iter().map(|(cdn, name)| {
            let sam = sam.clone();
            async move {
                let run = async {
                    let c = self.read(&cdn, &["dNSHostName"]).await?.ok_or_else(|| AdError::Query("el equipo ya no está en AD".into()))?;
                    let host = c.first("dNSHostName").unwrap_or(&name).to_string();
                    if !crate::sessions::reachable(&host).await {
                        return Err(AdError::Query("no responde (apagado o fuera de la red)".into()));
                    }
                    logon_failures(host, sam, 7 * 24).await
                };
                match run.await {
                    Ok(failures) => HostFailures { dn: cdn, name, failures, error: None },
                    Err(e) => HostFailures { dn: cdn, name, failures: Vec::new(), error: Some(e.friendly()) },
                }
            }
        });
        Ok(futures::future::join_all(runs).await)
    }

    /// Grupos de un objeto: directos, heredados por anidamiento (con su descripción) y el principal.
    pub async fn effective_access(&self, dn: &str) -> Result<EffectiveAccess> {
        let e = self.read(dn, &["memberOf", "primaryGroupID", "objectSid"]).await?.ok_or_else(|| AdError::Query("el objeto ya no existe".into()))?;
        let mut cache: HashMap<String, (String, Option<String>, Vec<String>)> = HashMap::new();
        let mut truncated = false;
        // Lee los grupos por capas, sin repetir.
        let mut pending: Vec<String> = e.all("memberOf").to_vec();
        while let Some(g) = pending.pop() {
            let k = g.to_lowercase();
            if cache.contains_key(&k) {
                continue;
            }
            if cache.len() >= 500 {
                truncated = true;
                break;
            }
            let info = match self.read(&g, &["cn", "description", "memberOf"]).await {
                Ok(Some(x)) => (x.first("cn").unwrap_or(&decode::rdn_value(&g)).to_string(), x.first("description").map(str::to_string), x.all("memberOf").to_vec()),
                _ => (decode::rdn_value(&g), None, Vec::new()),
            };
            pending.extend(info.2.iter().cloned());
            cache.insert(k, info);
        }
        fn build(dn: &str, direct: bool, path: &mut Vec<String>, cache: &HashMap<String, (String, Option<String>, Vec<String>)>) -> AccessNode {
            let k = dn.to_lowercase();
            let (name, note, parents) = cache.get(&k).cloned().unwrap_or_else(|| (decode::rdn_value(dn), None, Vec::new()));
            if path.contains(&k) || path.len() > 12 {
                return AccessNode { name, dn: dn.to_string(), note, direct, cycle: true, children: Vec::new() };
            }
            path.push(k);
            let mut children: Vec<AccessNode> = parents.iter().map(|p| build(p, false, path, cache)).collect();
            children.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
            path.pop();
            AccessNode { name, dn: dn.to_string(), note, direct, cycle: false, children }
        }
        let mut groups: Vec<AccessNode> = e.all("memberOf").iter().map(|g| build(g, true, &mut Vec::new(), &cache)).collect();
        groups.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        // Grupo principal: el SID del dominio más el RID de primaryGroupID.
        let mut primary = None;
        if let (Some(rid), Some(sid)) = (e.int("primaryGroupID"), e.bin_first("objectSid").and_then(decode::sid_to_string)) {
            if let Some((domain, _)) = sid.rsplit_once('-') {
                let f = format!("(objectSid={domain}-{rid})");
                if let Ok((v, _)) = self.search_entries(&self.info.default_nc, LdapScope::Subtree, &f, &["cn"], 1).await {
                    primary = v.first().and_then(|g| g.first("cn").map(str::to_string));
                }
            }
        }
        let total = cache.len() + usize::from(primary.is_some());
        Ok(EffectiveAccess { primary, groups, total, truncated })
    }

    /// Usuarios habilitados del ámbito cuya contraseña caduca en los próximos `days` días
    /// (o caducó hace menos de 30).
    pub async fn pwd_expiring(&self, managed: &[String], days: i64) -> Result<Vec<Expiring>> {
        if managed.is_empty() {
            return Err(AdError::Query("todavía no has elegido la OU que administras".into()));
        }
        let f = format!(
            "(&(objectCategory=person)(objectClass=user)(!(userAccountControl:{b}:={d}))(!(userAccountControl:{b}:={n})))",
            b = filter::MATCH_BIT_AND,
            d = uac::ACCOUNTDISABLE,
            n = uac::DONT_EXPIRE_PASSWORD
        );
        let attrs = ["cn", "displayName", "sAMAccountName", "mail", "msDS-UserPasswordExpiryTimeComputed"];
        let runs = managed.iter().map(|base| self.search_entries(base, LdapScope::Subtree, &f, &attrs, 20_000));
        let mut all = Vec::new();
        let mut seen = HashSet::new();
        for r in futures::future::join_all(runs).await {
            all.extend(r?.0.into_iter().filter(|e| seen.insert(e.dn.to_lowercase())));
        }
        Ok(expiring_from(&all, days, Utc::now()))
    }
}

/// Usuarios cuya contraseña caduca en `days` días o caducó hace menos de 30, el más urgente primero.
pub fn expiring_from(entries: &[Entry], days: i64, now: DateTime<Utc>) -> Vec<Expiring> {
    let mut out: Vec<Expiring> = entries
        .iter()
        .filter_map(|e| {
            let exp = e.first("msDS-UserPasswordExpiryTimeComputed").and_then(decode::filetime_to_utc)?;
            let left = days_left(exp, now);
            (left <= days && left > -30).then(|| Expiring {
                dn: e.dn.clone(),
                name: e.first("displayName").or_else(|| e.first("cn")).unwrap_or(&e.dn).to_string(),
                sam: e.first("sAMAccountName").unwrap_or_default().to_string(),
                mail: e.first("mail").unwrap_or_default().to_string(),
                days: left,
                expires: exp.to_rfc3339(),
            })
        })
        .collect();
    out.sort_by(|a, b| a.days.cmp(&b.days).then(a.name.cmp(&b.name)));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const ATTR: &str = "<DS_REPL_ATTR_META_DATA>\n\t<pszAttributeName>department</pszAttributeName>\n\t<dwVersion>3</dwVersion>\n\t<ftimeLastOriginatingChange>2026-12-20T14:05:10Z</ftimeLastOriginatingChange>\n\t<uuidLastOriginatingDsaInvocationID>4a5b</uuidLastOriginatingDsaInvocationID>\n\t<usnOriginatingChange>81234</usnOriginatingChange>\n\t<usnLocalChange>81234</usnLocalChange>\n\t<pszLastOriginatingDsaDN>CN=NTDS Settings,CN=DC01,CN=Servers,CN=Murcia,CN=Sites,CN=Configuration,DC=corp,DC=local</pszLastOriginatingDsaDN>\n</DS_REPL_ATTR_META_DATA>\n\0";

    #[test]
    fn metadatos() {
        let m = parse_attr_meta(ATTR).unwrap();
        assert_eq!(m.attr, "department");
        assert_eq!(m.dc, "DC01");
        assert_eq!(m.at.to_rfc3339(), "2026-12-20T14:05:10+00:00");
        let v = "<DS_REPL_VALUE_META_DATA><pszAttributeName>member</pszAttributeName><pszObjectDn>CN=Ana,OU=U,DC=corp,DC=local</pszObjectDn><ftimeDeleted>1601-01-01T00:00:00Z</ftimeDeleted><ftimeCreated>2026-12-20T10:00:00Z</ftimeCreated><ftimeLastOriginatingChange>2026-12-20T10:00:00Z</ftimeLastOriginatingChange><pszLastOriginatingDsaDN>CN=NTDS Settings,CN=DC02,CN=Servers,CN=S,CN=Sites,CN=Configuration,DC=corp,DC=local</pszLastOriginatingDsaDN></DS_REPL_VALUE_META_DATA>";
        let vm = parse_value_meta(v).unwrap();
        assert!(!vm.removed);
        assert_eq!(vm.dc, "DC02");
        let mut e = Entry { dn: "CN=GG-VPN,OU=G,DC=corp,DC=local".into(), ..Default::default() };
        e.attrs.insert("objectclass".into(), vec!["top".into(), "group".into()]);
        e.attrs.insert("cn".into(), vec!["GG-VPN".into()]);
        e.attrs.insert("msds-replattributemetadata".into(), vec![ATTR.into(), ATTR.replace("department", "lastLogonTimestamp")]);
        e.attrs.insert("msds-replvaluemetadata".into(), vec![v.into()]);
        let since = xml_time("2026-12-20T00:00:00Z").unwrap();
        let c = change_of(&e, since).unwrap();
        assert_eq!(c.attrs, vec!["department".to_string(), "member (+1)".to_string()]);
        assert_eq!(c.dc, "DC01");
        assert!(change_of(&e, xml_time("2026-12-21T00:00:00Z").unwrap()).is_none());
    }

    #[test]
    fn ultimo_fallo_entre_controladores() {
        let t = |s: &str| xml_time(s);
        let mut a = BadAgg::default();
        a.add("dc01.corp.local", t("2026-12-20T10:00:00Z"), 5);
        a.add("dc02.corp.local", t("2026-12-20T11:00:00Z"), 1);
        a.add("dc03.corp.local", None, 0);
        assert_eq!((a.dc.as_str(), a.count), ("DC02", 5));
        assert_eq!(a.last, t("2026-12-20T11:00:00Z"));
    }

    #[test]
    fn origen_y_dias() {
        assert_eq!(most_common(["pc-nor-007", "PC-NOR-002", "PC-NOR-007", "-", "-", "-"].into_iter()).as_deref(), Some("PC-NOR-007"));
        assert_eq!(most_common(["", "-"].into_iter()), None);
        let now = xml_time("2026-12-20T12:00:00Z").unwrap();
        assert_eq!(days_left(xml_time("2026-12-21T08:00:00Z").unwrap(), now), 1);
        assert_eq!(days_left(xml_time("2026-12-20T13:00:00Z").unwrap(), now), 1);
        assert_eq!(days_left(xml_time("2026-12-18T12:00:00Z").unwrap(), now), -2);
        assert_eq!(days_left(now, now), 0);
    }
}
