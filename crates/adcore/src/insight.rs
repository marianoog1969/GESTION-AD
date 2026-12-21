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
    /// «Equipo de origen» del evento 4740.
    pub caller: String,
    pub dc: String,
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
    pub failures: Vec<DcFailures>,
    /// Equipo que más se repite en los eventos.
    pub probable: Option<String>,
}

/// El equipo de origen más repetido.
pub fn most_common(events: &[LockoutEvent]) -> Option<String> {
    let mut n: HashMap<String, usize> = HashMap::new();
    for e in events.iter().filter(|e| !e.caller.is_empty() && e.caller != "-") {
        *n.entry(e.caller.to_uppercase()).or_default() += 1;
    }
    n.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))).map(|(k, _)| k)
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
        let (pdc, events, events_error) = match self.pdc().await {
            Ok(pdc) => {
                let (p, s) = (pdc.clone(), sam.clone());
                let r = tokio::task::spawn_blocking(move || crate::eventlog::lockouts(&p, &s, 7))
                    .await
                    .map_err(|e| AdError::Query(e.to_string()))
                    .and_then(|r| r);
                match r {
                    Ok(v) => (Some(pdc), v, None),
                    Err(e) => (Some(pdc), Vec::new(), Some(e.friendly())),
                }
            }
            Err(e) => (None, Vec::new(), Some(e.friendly())),
        };
        let probable = most_common(&events);
        Ok(LockoutSource { account: sam, pdc, events, events_error, failures, probable })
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
    fn origen_y_dias() {
        let ev = |c: &str| LockoutEvent { at: String::new(), caller: c.into(), dc: "DC01".into() };
        assert_eq!(most_common(&[ev("pc-nor-007"), ev("PC-NOR-002"), ev("PC-NOR-007"), ev("-")]).as_deref(), Some("PC-NOR-007"));
        let now = xml_time("2026-12-20T12:00:00Z").unwrap();
        assert_eq!(days_left(xml_time("2026-12-21T08:00:00Z").unwrap(), now), 1);
        assert_eq!(days_left(xml_time("2026-12-20T13:00:00Z").unwrap(), now), 1);
        assert_eq!(days_left(xml_time("2026-12-18T12:00:00Z").unwrap(), now), -2);
        assert_eq!(days_left(now, now), 0);
    }
}
