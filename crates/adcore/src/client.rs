//! Conexión con Active Directory y operaciones de lectura.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use ldap3::adapters::{Adapter, EntriesOnly, PagedResults};
use ldap3::exop::{WhoAmI, WhoAmIResp};
use ldap3::{Ldap, LdapConnAsync, LdapConnSettings, Mod, Scope as LdapScope, SearchEntry, SearchOptions};
use serde::Serialize;

use crate::attrs::{self, RenderCtx};
use crate::config::AppConfig;
use crate::decode::{self, uac};
use crate::discovery::{self, Locator};
use crate::error::{AdError, Result};
use crate::admin::{self, AdminInfo, NewComputer, NewUser};
use crate::bitlocker::{self, BitlockerComputer, BitlockerList, RecoveryKey, RecoveryPassword};
use crate::filter;
use crate::health::{self, HealthReport};
use crate::sessions::{self, HostSessions};
use crate::laps::{self, LapsDetail, LapsList, LapsRow};
use crate::model::{Cell, Entry, ObjectKind};
use crate::query::{self, QueryResult, QuerySpec, Scope};

/// Datos del dominio tras conectar.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainInfo {
    pub locator: Locator,
    pub default_nc: String,
    pub config_nc: String,
    pub netbios: Option<String>,
    /// Servidor al que estamos conectados (dnsHostName del rootDSE).
    pub server: String,
    /// Identidad con la que nos ha reconocido el DC (WhoAmI).
    pub identity: String,
    /// DN de nuestra cuenta.
    pub user_dn: Option<String>,
    /// Descripción del canal: "Kerberos · LDAP sellado", "Kerberos · LDAPS"…
    pub channel: String,
    pub connect_ms: u128,
}

/// Resultado de una parte del resumen de Inicio.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomePart {
    pub metrics: Vec<health::Metric>,
    /// Solo en la parte «pwd»: contraseñas que caducan en 14 días (o caducadas hace menos de 30).
    pub expiring: Option<Vec<crate::insight::Expiring>>,
    pub truncated: bool,
}

#[derive(Clone)]
pub struct AdClient {
    ldap: Ldap,
    pub info: DomainInfo,
    use_ldaps: bool,
    page_size: i32,
    max_results: usize,
}

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Control LDAP de borrado de árbol (LDAP_SERVER_TREE_DELETE_OID).
const TREE_DELETE_OID: &str = "1.2.840.113556.1.4.805";
const OP_TIMEOUT: Duration = Duration::from_secs(120);

/// Abre y autentica una conexión con un servidor concreto.
async fn open(server: &str, use_ldaps: bool) -> Result<(Ldap, String)> {
    let url = if use_ldaps { format!("ldaps://{server}:636") } else { format!("ldap://{server}:389") };
    let settings = LdapConnSettings::new().set_conn_timeout(CONNECT_TIMEOUT);
    let (conn, mut ldap) = LdapConnAsync::with_settings(settings, &url).await?;
    ldap3::drive!(conn);
    let channel = bind(&mut ldap, server, use_ldaps).await?;
    Ok((ldap, channel))
}

#[cfg(windows)]
async fn bind(ldap: &mut Ldap, server: &str, use_ldaps: bool) -> Result<String> {
    // Credencial de la sesión de Windows (SSPI). En LDAP sin TLS se negocia sellado.
    ldap.sasl_gssapi_bind(server).await?.success()?;
    Ok(if use_ldaps { "Kerberos · LDAPS".into() } else { "Kerberos · LDAP sellado".into() })
}

#[cfg(not(windows))]
async fn bind(ldap: &mut Ldap, _server: &str, use_ldaps: bool) -> Result<String> {
    // Modo desarrollo fuera de Windows: bind simple con variables de entorno.
    match (std::env::var("AD_BIND_DN"), std::env::var("AD_BIND_PW")) {
        (Ok(dn), Ok(pw)) => {
            ldap.simple_bind(&dn, &pw).await?.success()?;
            Ok(format!("Bind simple (desarrollo){}", if use_ldaps { " · LDAPS" } else { "" }))
        }
        _ => Ok("Anónimo (desarrollo)".into()),
    }
}

/// Resultado de una búsqueda global (Ctrl+K).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub dn: String,
    pub kind: ObjectKind,
    pub name: String,
    pub account: Option<String>,
    pub detail: String,
    pub in_managed: bool,
    pub status: Option<Cell>,
}

/// Una OU del árbol del primer arranque.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OuNode {
    pub dn: String,
    pub name: String,
    pub path: String,
    pub depth: usize,
    pub description: Option<String>,
    /// Clases que podemos crear dentro (user, computer, group…).
    pub create_classes: Vec<String>,
    /// Nº de atributos de la propia OU que podemos escribir.
    pub writable_attrs: usize,
    pub writable: bool,
    /// Contiene nuestra propia cuenta.
    pub has_me: bool,
}

/// Comprobación de la OU elegida.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OuCheck {
    pub dn: String,
    pub users: usize,
    pub computers: usize,
    pub groups: usize,
    pub create_classes: Vec<String>,
    /// Atributos que podemos escribir en un usuario de muestra.
    pub user_writable: Vec<String>,
    /// Atributos que podemos escribir en un equipo de muestra.
    pub computer_writable: Vec<String>,
    pub can_reset_password: bool,
    pub can_unlock: bool,
    pub can_enable_disable: bool,
    pub domain_controllers: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailItem {
    pub label: String,
    pub value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<&'static str>,
    pub mono: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailSection {
    pub title: String,
    pub items: Vec<DetailItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedObject {
    pub dn: String,
    pub name: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectDetail {
    pub dn: String,
    pub kind: ObjectKind,
    pub kind_label: String,
    pub name: String,
    pub subtitle: String,
    pub status: Option<Cell>,
    pub ou_path: String,
    pub in_managed: bool,
    pub sections: Vec<DetailSection>,
    pub member_of: Vec<LinkedObject>,
    pub members: Vec<LinkedObject>,
    pub members_truncated: bool,
    pub writable_attrs: Vec<String>,
    pub raw: Vec<DetailItem>,
    /// Estado y permisos para las acciones de administración.
    pub admin: Option<AdminInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DcLogon {
    pub dc: String,
    pub value: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RealLastLogon {
    pub best: Option<String>,
    pub best_dc: Option<String>,
    pub per_dc: Vec<DcLogon>,
}

const BINARY_ATTRS: &[&str] = &["mslaps-encryptedpassword", "mslaps-encryptedpasswordhistory", "msfve-recoveryguid", "msfve-volumeguid", "objectsid", "objectguid", "msexchmailboxguid", "thumbnailphoto", "usercertificate", "msds-generationid", "logonhours", "jpegphoto", "mS-DS-CreatorSID"];
const FILETIME_ATTRS: &[&str] = &["lastlogon", "lastlogontimestamp", "pwdlastset", "accountexpires", "lockouttime", "badpasswordtime", "lastlogoff", "msds-userpasswordexpirytimecomputed", "ms-mcs-admpwdexpirationtime", "mslaps-passwordexpirationtime"];

impl AdClient {
    /// Localiza el dominio y conecta con Kerberos.
    pub async fn connect(cfg: &AppConfig) -> Result<Self> {
        let started = Instant::now();
        let locator = discovery::locate(cfg.server_override.as_deref())?;
        let (mut ldap, channel) = open(&locator.dc_fqdn, cfg.use_ldaps).await?;

        let rs = ldap
            .search("", LdapScope::Base, "(objectClass=*)", vec!["defaultNamingContext", "configurationNamingContext", "dnsHostName"])
            .await?
            .success()?;
        let root = rs.0.into_iter().next().map(|e| Entry::from_ldap(SearchEntry::construct(e))).unwrap_or_default();
        let default_nc = root.first("defaultNamingContext").unwrap_or_default().to_string();
        if default_nc.is_empty() {
            return Err(AdError::Other("El servidor no devolvió defaultNamingContext: ¿es un controlador de AD?".into()));
        }
        let config_nc = root.first("configurationNamingContext").unwrap_or_default().to_string();
        let server = root.first("dnsHostName").unwrap_or(&locator.dc_fqdn).to_string();

        let identity = match ldap.extended(WhoAmI).await.and_then(|r| r.success()) {
            Ok((exop, _)) => {
                let r: WhoAmIResp = exop.parse();
                r.authzid.trim_start_matches("u:").to_string()
            }
            Err(_) => locator.session_user.clone().unwrap_or_default(),
        };

        let mut client = Self {
            ldap,
            info: DomainInfo {
                locator,
                default_nc,
                config_nc,
                netbios: None,
                server,
                identity,
                user_dn: None,
                channel,
                connect_ms: 0,
            },
            use_ldaps: cfg.use_ldaps,
            page_size: cfg.page_size.clamp(50, 1000),
            max_results: cfg.max_results.max(100),
        };

        if !client.info.config_nc.is_empty() {
            let f = format!("(&(objectClass=crossRef)(nCName={}))", filter::escape(&client.info.default_nc));
            let base = format!("CN=Partitions,{}", client.info.config_nc);
            if let Ok((v, _)) = client.search_entries(&base, LdapScope::OneLevel, &f, &["nETBIOSName"], 5).await {
                client.info.netbios = v.first().and_then(|e| e.first("nETBIOSName")).map(str::to_string);
            }
        }
        if let Some(sam) = client.info.identity.rsplit('\\').next().filter(|s| !s.is_empty()) {
            let f = format!("(&(objectCategory=person)(sAMAccountName={}))", filter::escape(sam));
            let base = client.info.default_nc.clone();
            if let Ok((v, _)) = client.search_entries(&base, LdapScope::Subtree, &f, &["cn"], 2).await {
                client.info.user_dn = v.first().map(|e| e.dn.clone());
            }
        }
        client.info.connect_ms = started.elapsed().as_millis();
        Ok(client)
    }

    /// Búsqueda paginada. Devuelve las entradas y si se cortó por el límite.
    pub async fn search_entries(
        &self,
        base: &str,
        scope: LdapScope,
        filter: &str,
        attrs: &[&str],
        limit: usize,
    ) -> Result<(Vec<Entry>, bool)> {
        let attrs: Vec<String> = attrs.iter().map(|s| s.to_string()).collect();
        search_on(&self.ldap, base, scope, filter, attrs, self.page_size, limit, Vec::new()).await
    }

    /// Como `search_entries`, con controles LDAP añadidos (p. ej. ver objetos borrados).
    pub(crate) async fn search_with_controls(
        &self,
        base: &str,
        scope: LdapScope,
        filter: &str,
        attrs: &[&str],
        limit: usize,
        ctrls: Vec<ldap3::controls::RawControl>,
    ) -> Result<(Vec<Entry>, bool)> {
        let attrs: Vec<String> = attrs.iter().map(|s| s.to_string()).collect();
        search_on(&self.ldap, base, scope, filter, attrs, self.page_size, limit, ctrls).await
    }

    /// Modificación con controles LDAP. Devuelve el resultado sin interpretar el código.
    pub(crate) async fn modify_with_controls(
        &self,
        dn: &str,
        mods: Vec<Mod<Vec<u8>>>,
        ctrls: Vec<ldap3::controls::RawControl>,
    ) -> Result<ldap3::LdapResult> {
        let mut ldap = self.ldap.clone();
        Ok(ldap.with_controls(ctrls).with_timeout(OP_TIMEOUT).modify(dn, mods).await?)
    }

    pub(crate) fn max_results(&self) -> usize {
        self.max_results
    }

    /// Lee un objeto por DN.
    pub async fn read(&self, dn: &str, attrs: &[&str]) -> Result<Option<Entry>> {
        let mut ldap = self.ldap.clone();
        let res = ldap
            .with_timeout(OP_TIMEOUT)
            .search(dn, LdapScope::Base, "(objectClass=*)", attrs.to_vec())
            .await?;
        if res.1.rc == 32 {
            return Ok(None);
        }
        let (entries, _) = res.success()?;
        Ok(entries.into_iter().next().map(|e| fix_binary(Entry::from_ldap(SearchEntry::construct(e)))))
    }

    /// Bases de búsqueda del ámbito. «Mi ámbito» puede tener varias OUs (p. ej. usuarios y equipos).
    fn bases_for(&self, scope: &Scope, managed: &[String]) -> Result<Vec<(String, LdapScope)>> {
        Ok(match scope {
            Scope::Managed => {
                if managed.is_empty() {
                    return Err(AdError::Query("todavía no has elegido la OU que administras".into()));
                }
                // Si una OU está dentro de otra del ámbito, basta con buscar en la de fuera.
                managed
                    .iter()
                    .filter(|d| !managed.iter().any(|o| !o.eq_ignore_ascii_case(d) && decode::dn_is_under(d, o)))
                    .map(|d| (d.clone(), LdapScope::Subtree))
                    .collect()
            }
            Scope::Domain => vec![(self.info.default_nc.clone(), LdapScope::Subtree)],
            Scope::Custom { dn, subtree } => {
                vec![(dn.clone(), if *subtree { LdapScope::Subtree } else { LdapScope::OneLevel })]
            }
        })
    }

    /// Busca en todas las bases a la vez (una petición paginada por base sobre la misma conexión)
    /// y junta los resultados sin repetir.
    async fn search_bases(&self, bases: &[(String, LdapScope)], filter: &str, attrs: Vec<String>, limit: usize) -> Result<(Vec<Entry>, bool)> {
        let runs = bases.iter().map(|(base, scope)| search_on(&self.ldap, base, *scope, filter, attrs.clone(), self.page_size, limit, Vec::new()));
        let mut out: Vec<Entry> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut truncated = false;
        for r in futures::future::join_all(runs).await {
            let (v, t) = r?;
            truncated |= t;
            for e in v {
                if out.len() >= limit {
                    truncated = true;
                    break;
                }
                if seen.insert(e.dn.to_ascii_lowercase()) {
                    out.push(e);
                }
            }
        }
        Ok((out, truncated))
    }

    /// Ejecuta una consulta del constructor o predefinida.
    pub async fn run_query(&self, spec: &QuerySpec, managed: &[String], ctx: &RenderCtx) -> Result<QueryResult> {
        let started = Instant::now();
        let filter = spec.build_filter()?;
        let bases = self.bases_for(&spec.scope, managed)?;
        let base = bases.iter().map(|(b, _)| b.as_str()).collect::<Vec<_>>().join(" + ");
        let (mut entries, truncated) = self.search_bases(&bases, &filter, spec.attrs(), self.max_results).await?;
        match spec.post {
            Some(query::PostFilter::DuplicateNames) => entries = query::keep_duplicates(entries),
            Some(query::PostFilter::NoBitlocker) => {
                // Las claves son objetos hijos del equipo: se buscan en las mismas bases y se descartan sus padres.
                let (keys, _) = self.search_bases(&bases, "(objectClass=msFVE-RecoveryInformation)", vec!["cn".into()], 100_000).await?;
                let with: std::collections::HashSet<String> = keys.iter().map(|k| decode::split_dn(&k.dn).into_iter().skip(1).collect::<Vec<_>>().join(",").to_ascii_lowercase()).collect();
                entries.retain(|e| !with.contains(&e.dn.to_ascii_lowercase()));
            }
            _ => {}
        }
        let (columns, mut rows) = query::to_rows(spec, &entries, managed, ctx);
        rows.sort_by(|a, b| {
            let ka = a.cells.first().map(|c| c.t.to_lowercase()).unwrap_or_default();
            let kb = b.cells.first().map(|c| c.t.to_lowercase()).unwrap_or_default();
            ka.cmp(&kb)
        });
        Ok(QueryResult { columns, rows, truncated, elapsed_ms: started.elapsed().as_millis(), filter, base })
    }

    /// Búsqueda global por nombre, cuenta, correo… (resolución ambigua de nombres).
    pub async fn global_search(&self, text: &str, managed: &[String], ctx: &RenderCtx) -> Result<Vec<SearchHit>> {
        let t = text.trim();
        if t.len() < 2 {
            return Ok(vec![]);
        }
        let e = filter::escape(t);
        let f = format!("(&{}(|(anr={e})(cn={e}*)(dNSHostName={e}*)))", ObjectKind::Any.base_filter());
        let attrs = [
            "objectClass", "displayName", "cn", "name", "sAMAccountName", "mail", "department", "operatingSystem",
            "description", "userAccountControl", "msDS-User-Account-Control-Computed", "lastLogonTimestamp", "whenCreated",
        ];
        let (entries, _) = self.search_entries(&self.info.default_nc, LdapScope::Subtree, &f, &attrs, 40).await?;
        let mut hits: Vec<SearchHit> = entries
            .iter()
            .map(|e| {
                let kind = e.kind();
                let ou = decode::ou_path(&e.dn);
                let detail = match kind {
                    ObjectKind::User => [e.first("department").unwrap_or(""), &ou].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" · "),
                    ObjectKind::Computer => [e.first("operatingSystem").unwrap_or(""), &ou].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" · "),
                    _ => [e.first("description").unwrap_or(""), &ou].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" · "),
                };
                SearchHit {
                    dn: e.dn.clone(),
                    kind,
                    name: e.first("displayName").or_else(|| e.first("cn")).map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn)),
                    account: e.first("sAMAccountName").map(str::to_string),
                    detail,
                    in_managed: decode::dn_is_under_any(&e.dn, managed),
                    status: matches!(kind, ObjectKind::User | ObjectKind::Computer).then(|| attrs::status(e, ctx)),
                }
            })
            .collect();
        let order = |k: ObjectKind| match k {
            ObjectKind::User => 0,
            ObjectKind::Computer => 1,
            ObjectKind::Group => 2,
            _ => 3,
        };
        hits.sort_by(|a, b| order(a.kind).cmp(&order(b.kind)).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        Ok(hits)
    }

    /// Árbol de OUs del dominio con marca de dónde tenemos permisos de escritura.
    pub async fn list_ous(&self) -> Result<Vec<OuNode>> {
        let base = self.info.default_nc.clone();
        let attrs = ["name", "description", "allowedChildClassesEffective", "allowedAttributesEffective"];
        let (mut entries, _) = self
            .search_entries(&base, LdapScope::Subtree, "(objectCategory=organizationalUnit)", &attrs, 5000)
            .await?;
        // Algunos DC sólo calculan los atributos de permisos en búsquedas de ámbito base.
        let got_rights = entries.iter().any(|e| !e.all("allowedAttributesEffective").is_empty() || !e.all("allowedChildClassesEffective").is_empty());
        if !got_rights && entries.len() <= 400 {
            let mut set = tokio::task::JoinSet::new();
            for (i, e) in entries.iter().enumerate() {
                let c = self.clone();
                let dn = e.dn.clone();
                set.spawn(async move { (i, c.read(&dn, &["allowedChildClassesEffective", "allowedAttributesEffective"]).await) });
            }
            while let Some(Ok((i, r))) = set.join_next().await {
                if let Ok(Some(x)) = r {
                    entries[i].attrs.extend(x.attrs);
                }
            }
        }
        let me = self.info.user_dn.clone().unwrap_or_default();
        let base_depth = base.matches("DC=").count() + base.matches("dc=").count();
        let mut nodes: Vec<OuNode> = entries
            .iter()
            .map(|e| {
                let create: Vec<String> = e
                    .all("allowedChildClassesEffective")
                    .iter()
                    .filter(|c| ["user", "computer", "group", "contact", "organizationalUnit", "inetOrgPerson"].iter().any(|x| x.eq_ignore_ascii_case(c)))
                    .cloned()
                    .collect();
                let wa = e.all("allowedAttributesEffective").len();
                let depth = e.dn.split(',').count().saturating_sub(base_depth);
                OuNode {
                    dn: e.dn.clone(),
                    name: e.first("name").map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn)),
                    path: {
                        let mut p = decode::ou_path(&e.dn);
                        let n = decode::rdn_value(&e.dn);
                        if p.is_empty() { p = n } else { p = format!("{p} › {n}") }
                        p
                    },
                    depth,
                    description: e.first("description").map(str::to_string),
                    writable: !create.is_empty() || wa > 0,
                    create_classes: create,
                    writable_attrs: wa,
                    has_me: !me.is_empty() && decode::parent_dn(&me).eq_ignore_ascii_case(&e.dn),
                }
            })
            .collect();
        // Contenedores por defecto (no son OU): muchos equipos se quedan en CN=Computers.
        for cn in ["Computers", "Users"] {
            let dn = format!("CN={cn},{base}");
            if let Ok(Some(e)) = self.read(&dn, &["allowedChildClassesEffective", "allowedAttributesEffective"]).await {
                let create: Vec<String> = e
                    .all("allowedChildClassesEffective")
                    .iter()
                    .filter(|c| ["user", "computer", "group", "contact", "organizationalUnit", "inetOrgPerson"].iter().any(|x| x.eq_ignore_ascii_case(c)))
                    .cloned()
                    .collect();
                let wa = e.all("allowedAttributesEffective").len();
                nodes.push(OuNode {
                    dn: dn.clone(),
                    name: cn.to_string(),
                    path: format!("{cn} (contenedor por defecto)"),
                    depth: 1,
                    description: None,
                    writable: !create.is_empty() || wa > 0,
                    create_classes: create,
                    writable_attrs: wa,
                    has_me: !me.is_empty() && decode::parent_dn(&me).eq_ignore_ascii_case(&dn),
                });
            }
        }
        nodes.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
        Ok(nodes)
    }

    /// Prueba la OU elegida: cuántos objetos hay y qué podemos hacer en ellos.
    pub async fn check_ou(&self, dn: &str) -> Result<OuCheck> {
        let ou = self
            .read(dn, &["allowedChildClassesEffective"])
            .await?
            .ok_or_else(|| AdError::Query(format!("la OU {dn} no existe o no se puede leer")))?;
        let count = |kind: ObjectKind| {
            let c = self.clone();
            let dn = dn.to_string();
            async move { c.search_entries(&dn, LdapScope::Subtree, kind.base_filter(), &["1.1"], c.max_results).await.map(|(v, _)| v) }
        };
        // Un recuento que falle (p. ej. límite de tamaño del DC) no debe impedir usar la OU.
        let (users, computers, groups) = tokio::join!(count(ObjectKind::User), count(ObjectKind::Computer), count(ObjectKind::Group));
        let (users, computers, groups) = (users.unwrap_or_default(), computers.unwrap_or_default(), groups.unwrap_or_default());
        let sample = |list: &Vec<Entry>| list.first().map(|e| e.dn.clone());
        let writable_of = |dn: Option<String>| {
            let c = self.clone();
            async move {
                match dn {
                    Some(dn) => c.read(&dn, &["allowedAttributesEffective"]).await.ok().flatten().map(|e| e.all("allowedAttributesEffective").to_vec()).unwrap_or_default(),
                    None => vec![],
                }
            }
        };
        let (uw, cw) = tokio::join!(writable_of(sample(&users)), writable_of(sample(&computers)));
        let has = |list: &[String], a: &str| list.iter().any(|x| x.eq_ignore_ascii_case(a));
        let dcs = self.domain_controllers().await.unwrap_or_default();
        Ok(OuCheck {
            dn: dn.to_string(),
            users: users.len(),
            computers: computers.len(),
            groups: groups.len(),
            create_classes: ou.all("allowedChildClassesEffective").to_vec(),
            can_reset_password: has(&uw, "pwdLastSet"),
            can_unlock: has(&uw, "lockoutTime"),
            can_enable_disable: has(&uw, "userAccountControl"),
            user_writable: uw,
            computer_writable: cw,
            domain_controllers: dcs,
        })
    }

    /// Controladores de dominio (incluidos RODC).
    pub async fn domain_controllers(&self) -> Result<Vec<String>> {
        let f = format!(
            "(&(objectCategory=computer)(|(userAccountControl:{b}:={s})(userAccountControl:{b}:=67108864)))",
            b = filter::MATCH_BIT_AND,
            s = uac::SERVER_TRUST_ACCOUNT
        );
        let (v, _) = self.search_entries(&self.info.default_nc, LdapScope::Subtree, &f, &["dNSHostName"], 500).await?;
        let mut dcs: Vec<String> = v.iter().filter_map(|e| e.first("dNSHostName").map(|s| s.to_lowercase())).collect();
        dcs.sort();
        dcs.dedup();
        Ok(dcs)
    }

    /// Valores completos de un atributo multivalor grande (member) usando rangos.
    pub async fn ranged_values(&self, dn: &str, attr: &str, cap: usize) -> Result<(Vec<String>, bool)> {
        let mut out = Vec::new();
        let mut lo = 0usize;
        loop {
            let req = format!("{attr};range={lo}-*");
            let e = match self.read(dn, &[req.as_str()]).await? {
                Some(e) => e,
                None => break,
            };
            let a = attr.to_ascii_lowercase();
            let (key, vals) = match e.attrs.iter().find(|(k, _)| *k == &a || k.starts_with(&format!("{a};range="))) {
                Some((k, v)) => (k.clone(), v.clone()),
                None => break,
            };
            let n = vals.len();
            out.extend(vals);
            if out.len() >= cap {
                out.truncate(cap);
                return Ok((out, true));
            }
            if key == a || key.ends_with('*') || n == 0 {
                break;
            }
            lo += n;
        }
        Ok((out, false))
    }

    /// Ficha completa de un objeto.
    pub async fn get_object(&self, dn: &str, managed: &[String], ctx: &RenderCtx) -> Result<ObjectDetail> {
        let e = self
            .read(dn, &["*", "msDS-User-Account-Control-Computed", "msDS-UserPasswordExpiryTimeComputed", "allowedAttributesEffective"])
            .await?
            .ok_or_else(|| AdError::Query("el objeto ya no existe".into()))?;
        let kind = e.kind();
        let name = e.first("displayName").or_else(|| e.first("cn")).map(str::to_string).unwrap_or_else(|| decode::rdn_value(dn));
        let subtitle = match kind {
            ObjectKind::User => [e.first("title"), e.first("department"), e.first("userPrincipalName")].into_iter().flatten().collect::<Vec<_>>().join(" · "),
            ObjectKind::Computer => [e.first("dNSHostName"), e.first("operatingSystem")].into_iter().flatten().collect::<Vec<_>>().join(" · "),
            _ => e.first("description").unwrap_or("").to_string(),
        };

        let mut sections = Vec::new();
        let mut sec = |title: &str, items: Vec<(&str, Option<String>, bool)>| {
            let items: Vec<DetailItem> = items
                .into_iter()
                .filter_map(|(l, v, mono)| v.filter(|s| !s.is_empty()).map(|value| DetailItem { label: l.into(), value, tone: None, mono }))
                .collect();
            if !items.is_empty() {
                sections.push(DetailSection { title: title.into(), items });
            }
        };
        let s = |a: &str| e.first(a).map(str::to_string);
        let ft = |a: &str| {
            let c = attrs::column_like_filetime(&e, a);
            if c.is_empty() { None } else { Some(c) }
        };
        let gt = |a: &str| e.first(a).and_then(decode::gentime_to_utc).map(decode::fmt_local);
        let uacv = e.int("userAccountControl").unwrap_or(0) as u32;
        let yes = |b: bool| Some(if b { "Sí".to_string() } else { "No".to_string() });
        match kind {
            ObjectKind::User | ObjectKind::Contact => {
                sec("Identidad", vec![
                    ("Nombre", s("givenName"), false), ("Apellidos", s("sn"), false), ("Nombre para mostrar", s("displayName"), false),
                    ("Cuenta", s("sAMAccountName"), true), ("UPN", s("userPrincipalName"), true), ("Correo", s("mail"), false),
                    ("Nº empleado", s("employeeID"), true), ("Descripción", s("description"), false),
                ]);
                sec("Organización", vec![
                    ("Cargo", s("title"), false), ("Departamento", s("department"), false), ("Empresa", s("company"), false),
                    ("Oficina", s("physicalDeliveryOfficeName"), false), ("Teléfono", s("telephoneNumber"), false), ("Móvil", s("mobile"), false),
                    ("Responsable", e.first("manager").map(decode::rdn_value), false),
                ]);
                if kind == ObjectKind::User {
                    sec("Cuenta", vec![
                        ("Último inicio (replicado)", ft("lastLogonTimestamp"), false),
                        ("Último inicio en este DC", ft("lastLogon"), false),
                        ("Contraseña cambiada", ft("pwdLastSet"), false),
                        ("Caducidad contraseña", ft("msDS-UserPasswordExpiryTimeComputed"), false),
                        ("Caducidad cuenta", ft("accountExpires"), false),
                        ("Bloqueada desde", ft("lockoutTime"), false),
                        ("Intentos fallidos (este DC)", s("badPwdCount"), false),
                        ("Último fallo", ft("badPasswordTime"), false),
                        ("Contraseña no caduca", yes(uacv & uac::DONT_EXPIRE_PASSWORD != 0), false),
                        ("Requiere tarjeta inteligente", yes(uacv & uac::SMARTCARD_REQUIRED != 0), false),
                        ("Carpeta personal", s("homeDirectory"), true), ("Script de inicio", s("scriptPath"), true),
                        ("Perfil", s("profilePath"), true),
                    ]);
                }
            }
            ObjectKind::Computer => {
                sec("Equipo", vec![
                    ("Nombre", s("cn"), true), ("Nombre DNS", s("dNSHostName"), true), ("Sistema operativo", s("operatingSystem"), false),
                    ("Versión", s("operatingSystemVersion"), true), ("Service pack", s("operatingSystemServicePack"), false),
                    ("Ubicación", s("location"), false), ("Descripción", s("description"), false),
                    ("Administrado por", e.first("managedBy").map(decode::rdn_value), false),
                ]);
                sec("Cuenta de equipo", vec![
                    ("Último inicio (replicado)", ft("lastLogonTimestamp"), false),
                    ("Último inicio en este DC", ft("lastLogon"), false),
                    ("Contraseña de equipo cambiada", ft("pwdLastSet"), false),
                    ("De confianza para delegación", yes(uacv & uac::TRUSTED_FOR_DELEGATION != 0), false),
                ]);
            }
            ObjectKind::Group => {
                sec("Grupo", vec![
                    ("Nombre", s("cn"), false), ("Cuenta", s("sAMAccountName"), true), ("Tipo", Some(attrs::group_type(e.int("groupType").unwrap_or(0))), false),
                    ("Correo", s("mail"), false), ("Descripción", s("description"), false),
                    ("Administrado por", e.first("managedBy").map(decode::rdn_value), false), ("Notas", s("info"), false),
                ]);
            }
            _ => {
                sec("General", vec![("Nombre", s("name"), false), ("Descripción", s("description"), false), ("Administrado por", e.first("managedBy").map(decode::rdn_value), false)]);
            }
        }
        sec("Registro", vec![
            ("Creado", gt("whenCreated"), false), ("Modificado", gt("whenChanged"), false),
            ("SID", e.bin_first("objectSid").and_then(decode::sid_to_string), true),
            ("GUID", e.bin_first("objectGUID").and_then(decode::guid_to_string), true),
            ("DN", Some(dn.to_string()), true),
        ]);

        let link = |dn: &String| LinkedObject { dn: dn.clone(), name: decode::rdn_value(dn), detail: decode::ou_path(dn) };
        let mut member_of: Vec<LinkedObject> = e.all("memberOf").iter().map(link).collect();
        member_of.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        let (members, members_truncated) = if kind == ObjectKind::Group {
            let (m, t) = self.ranged_values(dn, "member", 5000).await?;
            let mut v: Vec<LinkedObject> = m.iter().map(link).collect();
            v.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
            (v, t)
        } else {
            (vec![], false)
        };

        let mut raw: Vec<DetailItem> = Vec::new();
        for (k, vals) in &e.attrs {
            if k == "allowedattributeseffective" || k.starts_with("member;") || k == "member" || k == "memberof" {
                continue;
            }
            let value = if FILETIME_ATTRS.contains(&k.as_str()) {
                vals.iter().map(|v| decode::filetime_to_utc(v).map(|d| format!("{} ({v})", decode::fmt_local(d))).unwrap_or_else(|| v.clone())).collect::<Vec<_>>().join("\n")
            } else {
                vals.join("\n")
            };
            raw.push(DetailItem { label: k.clone(), value, tone: None, mono: true });
        }
        for (k, vals) in &e.bin {
            let value = match k.as_str() {
                "objectsid" => vals.iter().filter_map(|b| decode::sid_to_string(b)).collect::<Vec<_>>().join("\n"),
                "objectguid" => vals.iter().filter_map(|b| decode::guid_to_string(b)).collect::<Vec<_>>().join("\n"),
                _ => format!("(binario, {} valor(es), {} bytes)", vals.len(), vals.iter().map(Vec::len).sum::<usize>()),
            };
            raw.push(DetailItem { label: k.clone(), value, tone: None, mono: true });
        }
        raw.sort_by(|a, b| a.label.cmp(&b.label));

        let status = matches!(kind, ObjectKind::User | ObjectKind::Computer).then(|| attrs::status(&e, ctx));
        Ok(ObjectDetail {
            dn: dn.to_string(),
            kind,
            kind_label: kind.label().into(),
            name,
            subtitle,
            status,
            ou_path: decode::ou_path(dn),
            in_managed: decode::dn_is_under_any(dn, managed),
            sections,
            member_of,
            members,
            members_truncated,
            writable_attrs: e.all("allowedAttributesEffective").to_vec(),
            raw,
            admin: matches!(kind, ObjectKind::User | ObjectKind::Computer | ObjectKind::Group)
                .then(|| admin::info(&e, decode::dn_is_under_any(dn, managed))),
        })
    }

    // ------------------------------------------------------------------ escritura

    /// Modifica atributos de un objeto. Los errores de AD se traducen a mensajes claros.
    pub async fn modify(&self, dn: &str, mods: Vec<Mod<Vec<u8>>>) -> Result<()> {
        let mut ldap = self.ldap.clone();
        let res = ldap.with_timeout(OP_TIMEOUT).modify(dn, mods).await?;
        match res.rc {
            0 => Ok(()),
            50 => Err(AdError::Denied("no tienes permiso para hacer este cambio en este objeto".into())),
            19 => Err(AdError::Denied(format!("AD rechazó el valor por una restricción{}", ad_reason(&res.text)))),
            53 => Err(AdError::Denied(format!("AD no acepta el cambio{}", ad_reason(&res.text)))),
            _ => {
                res.success()?;
                Ok(())
            }
        }
    }

    /// Sustituye el valor (texto) de un atributo; vacío lo borra.
    pub async fn set_text(&self, dn: &str, attr: &str, value: &str) -> Result<()> {
        let vals: std::collections::HashSet<Vec<u8>> =
            if value.is_empty() { Default::default() } else { [value.as_bytes().to_vec()].into() };
        self.modify(dn, vec![Mod::Replace(attr.as_bytes().to_vec(), vals)]).await
    }

    // ------------------------------------------------------------------ mover y pertenencia a grupos

    /// Mueve un objeto a otra OU o contenedor. Devuelve el DN nuevo.
    pub async fn move_object(&self, dn: &str, new_parent: &str) -> Result<String> {
        let parts = decode::split_dn(dn);
        let rdn = parts.first().cloned().ok_or_else(|| AdError::Query("DN vacío".into()))?;
        if decode::parent_dn(dn).eq_ignore_ascii_case(new_parent) {
            return Ok(dn.to_string());
        }
        if decode::dn_is_under(new_parent, dn) {
            return Err(AdError::Query("no se puede mover un objeto dentro de sí mismo".into()));
        }
        let mut ldap = self.ldap.clone();
        let res = ldap.with_timeout(OP_TIMEOUT).modifydn(dn, &rdn, true, Some(new_parent)).await?;
        match res.rc {
            0 => Ok(format!("{rdn},{new_parent}")),
            50 => Err(AdError::Denied("no tienes permiso para mover este objeto a esa OU (hace falta poder borrarlo en el origen y crearlo en el destino)".into())),
            68 => Err(AdError::Denied(format!("ya existe un objeto con ese nombre en la OU de destino{}", ad_reason(&res.text)))),
            32 => Err(AdError::Query("la OU de destino no existe".into())),
            53 => Err(AdError::Denied(format!("AD no acepta el cambio{}", ad_reason(&res.text)))),
            _ => {
                res.success()?;
                Ok(format!("{rdn},{new_parent}"))
            }
        }
    }

    /// Añade o quita un miembro de un grupo. Devuelve si ha cambiado algo.
    pub async fn set_membership(&self, group: &str, member: &str, add: bool) -> Result<bool> {
        let g = self.read(group, &["objectClass"]).await?.ok_or_else(|| AdError::Query("el grupo ya no existe".into()))?;
        if g.kind() != ObjectKind::Group {
            return Err(AdError::Query("el destino no es un grupo".into()));
        }
        if add && group.eq_ignore_ascii_case(member) {
            return Err(AdError::Query("un grupo no puede ser miembro de sí mismo".into()));
        }
        let f = format!("(member={})", filter::escape(member));
        let (v, _) = self.search_entries(group, LdapScope::Base, &f, &["1.1"], 1).await?;
        if v.is_empty() != add {
            return Ok(false);
        }
        let m = [member.as_bytes().to_vec()].into();
        let op = if add { Mod::Add(b"member".to_vec(), m) } else { Mod::Delete(b"member".to_vec(), m) };
        self.modify(group, vec![op]).await?;
        Ok(true)
    }

    // ------------------------------------------------------------------ borrar

    /// Borra un usuario o un equipo. Si es un equipo con objetos dentro (claves de BitLocker,
    /// puntos de conexión…) y AD no deja borrarlo tal cual, se repite con el control de borrado
    /// de árbol, que necesita además el permiso «Eliminar subárbol».
    pub async fn delete_object(&self, dn: &str) -> Result<()> {
        let e = self.read(dn, &["objectClass", "isCriticalSystemObject"]).await?.ok_or_else(|| AdError::Query("el objeto ya no existe".into()))?;
        if !matches!(e.kind(), ObjectKind::User | ObjectKind::Computer) {
            return Err(AdError::Query("solo se pueden borrar usuarios y equipos".into()));
        }
        if e.first("isCriticalSystemObject").is_some_and(|v| v.eq_ignore_ascii_case("TRUE")) {
            return Err(AdError::Denied("es un objeto crítico del sistema: no se borra desde aquí".into()));
        }
        if self.info.user_dn.as_deref().is_some_and(|me| me.eq_ignore_ascii_case(dn)) {
            return Err(AdError::Denied("no puedes borrar tu propia cuenta".into()));
        }
        let mut ldap = self.ldap.clone();
        let res = ldap.with_timeout(OP_TIMEOUT).delete(dn).await?;
        let res = if res.rc == 66 {
            // notAllowedOnNonLeaf: tiene objetos dentro.
            let tree = ldap3::controls::RawControl { ctype: TREE_DELETE_OID.into(), crit: true, val: None };
            ldap.with_controls(vec![tree]).with_timeout(OP_TIMEOUT).delete(dn).await?
        } else {
            res
        };
        match res.rc {
            0 => Ok(()),
            32 => Err(AdError::Query("el objeto ya no existe".into())),
            50 => Err(AdError::Denied("no tienes permiso para borrar este objeto (pide «Eliminar» o «Eliminar subárbol» en la delegación de la OU)".into())),
            53 => Err(AdError::Denied(format!("AD no deja borrarlo{}", ad_reason(&res.text)))),
            66 => Err(AdError::Denied("tiene objetos dentro y no tienes permiso para borrar el subárbol".into())),
            _ => {
                res.success()?;
                Ok(())
            }
        }
    }

    // ------------------------------------------------------------------ administración

    /// Desbloquea una cuenta.
    pub async fn unlock(&self, dn: &str) -> Result<()> {
        self.set_text(dn, "lockoutTime", "0").await
    }

    /// Habilita o deshabilita una cuenta de usuario o equipo. Devuelve si ha cambiado algo.
    pub async fn set_enabled(&self, dn: &str, enabled: bool) -> Result<bool> {
        let e = self.read(dn, &["userAccountControl", "objectClass"]).await?.ok_or_else(|| AdError::Query("el objeto ya no existe".into()))?;
        if !matches!(e.kind(), ObjectKind::User | ObjectKind::Computer) {
            return Err(AdError::Query("solo se pueden habilitar o deshabilitar usuarios y equipos".into()));
        }
        let cur = e.int("userAccountControl").unwrap_or(uac::NORMAL_ACCOUNT as i64) as u32;
        let new = if enabled { cur & !uac::ACCOUNTDISABLE } else { cur | uac::ACCOUNTDISABLE };
        if new == cur {
            return Ok(false);
        }
        self.set_text(dn, "userAccountControl", &new.to_string()).await?;
        Ok(true)
    }

    /// Restablece la contraseña de un usuario (requiere canal cifrado: Kerberos sellado o LDAPS).
    pub async fn reset_password(&self, dn: &str, password: &str, must_change: bool, unlock: bool) -> Result<()> {
        let mods = vec![Mod::Replace(b"unicodePwd".to_vec(), [admin::unicode_pwd(password)].into())];
        if let Err(e) = self.modify(dn, mods).await {
            let m = e.to_string();
            return Err(if m.contains("0000052D") {
                AdError::Denied("la contraseña no cumple la directiva del dominio (longitud, complejidad o historial)".into())
            } else if m.contains("0000001F") || m.to_lowercase().contains("will_not_perform") {
                AdError::Denied("AD exige un canal cifrado para cambiar contraseñas: activa «Usar LDAPS» en Ajustes".into())
            } else {
                e
            });
        }
        if must_change {
            self.set_text(dn, "pwdLastSet", "0").await?;
        }
        if unlock {
            self.unlock(dn).await?;
        }
        Ok(())
    }

    /// «Restablecer cuenta» de un equipo (relación de confianza rota): su contraseña de máquina vuelve a
    /// la inicial. Después hay que volver a unir el equipo al dominio con el mismo nombre.
    pub async fn reset_computer_account(&self, dn: &str) -> Result<()> {
        let e = self.read(dn, &["objectClass", "sAMAccountName"]).await?.ok_or_else(|| AdError::Query("el equipo ya no existe".into()))?;
        if e.kind() != ObjectKind::Computer {
            return Err(AdError::Query("solo se puede restablecer la cuenta de un equipo".into()));
        }
        let sam = e.first("sAMAccountName").ok_or_else(|| AdError::Query("el equipo no tiene sAMAccountName".into()))?;
        self.reset_password(dn, &admin::computer_reset_password(sam), false, false).await
    }

    /// ¿Hay ya un objeto con ese sAMAccountName en el dominio?
    async fn sam_taken(&self, sam: &str) -> Result<Option<String>> {
        let f = format!("(sAMAccountName={})", filter::escape(sam));
        let (v, _) = self.search_entries(&self.info.default_nc, LdapScope::Subtree, &f, &["1.1"], 1).await?;
        Ok(v.into_iter().next().map(|e| e.dn))
    }

    async fn add_entry(&self, dn: &str, attrs: Vec<(&str, Vec<String>)>) -> Result<()> {
        let attrs: Vec<(Vec<u8>, std::collections::HashSet<Vec<u8>>)> = attrs
            .into_iter()
            .filter(|(_, v)| v.iter().any(|x| !x.trim().is_empty()))
            .map(|(k, v)| (k.as_bytes().to_vec(), v.into_iter().filter(|x| !x.trim().is_empty()).map(|x| x.trim().as_bytes().to_vec()).collect()))
            .collect();
        let mut ldap = self.ldap.clone();
        let res = ldap.with_timeout(OP_TIMEOUT).add(dn, attrs).await?;
        match res.rc {
            0 => Ok(()),
            68 => Err(AdError::Query("ya existe un objeto con ese nombre en esa OU".into())),
            50 => Err(AdError::Denied("no tienes permiso para crear objetos de ese tipo en esa OU".into())),
            19 | 53 => Err(AdError::Denied(format!("AD no acepta el alta{}", ad_reason(&res.text)))),
            _ => {
                res.success()?;
                Ok(())
            }
        }
    }

    /// Crea un usuario. Se crea deshabilitado, se le pone la contraseña y después se habilita.
    /// Devuelve el DN y, si hubo problema con la contraseña, un aviso (la cuenta queda deshabilitada).
    pub async fn create_user(&self, u: &NewUser, password: &str) -> Result<(String, Option<String>)> {
        let sam = u.sam.trim();
        admin::check_sam(sam).map_err(AdError::Query)?;
        if u.given_name.trim().is_empty() && u.surname.trim().is_empty() {
            return Err(AdError::Query("falta el nombre o los apellidos".into()));
        }
        if let Some(dn) = self.sam_taken(sam).await? {
            return Err(AdError::Query(format!("la cuenta {sam} ya existe ({})", decode::rdn_value(&dn))));
        }
        let display = if u.display_name.trim().is_empty() {
            format!("{} {}", u.given_name.trim(), u.surname.trim()).trim().to_string()
        } else {
            u.display_name.trim().to_string()
        };
        let dn = format!("CN={},{}", admin::escape_rdn(&display), u.parent);
        let suffix = if u.upn_suffix.trim().is_empty() { self.info.locator.dns_domain.clone() } else { u.upn_suffix.trim().to_string() };
        let one = |v: &str| vec![v.to_string()];
        self.add_entry(&dn, vec![
            ("objectClass", vec!["top".into(), "person".into(), "organizationalPerson".into(), "user".into()]),
            ("cn", one(&display)),
            ("sAMAccountName", one(sam)),
            ("userPrincipalName", one(&format!("{sam}@{suffix}"))),
            ("givenName", one(u.given_name.trim())),
            ("sn", one(u.surname.trim())),
            ("displayName", one(&display)),
            ("description", one(&u.description)),
            ("mail", one(&u.mail)),
            ("department", one(&u.department)),
            ("title", one(&u.title)),
            ("userAccountControl", one(&(uac::NORMAL_ACCOUNT | uac::ACCOUNTDISABLE).to_string())),
        ])
        .await?;
        if let Err(e) = self.reset_password(&dn, password, u.must_change, false).await {
            return Ok((dn, Some(format!("la cuenta se creó deshabilitada porque no se pudo poner la contraseña: {}", e.friendly()))));
        }
        if u.enabled {
            if let Err(e) = self.set_enabled(&dn, true).await {
                return Ok((dn, Some(format!("la cuenta se creó pero no se pudo habilitar: {}", e.friendly()))));
            }
        }
        Ok((dn, None))
    }

    /// Crea una cuenta de equipo para unirlo después al dominio con ese nombre.
    pub async fn create_computer(&self, c: &NewComputer) -> Result<String> {
        let name = admin::check_computer_name(&c.name).map_err(AdError::Query)?;
        let sam = format!("{name}$");
        if let Some(dn) = self.sam_taken(&sam).await? {
            return Err(AdError::Query(format!("ya existe un equipo {name} en el dominio ({})", decode::ou_path(&dn))));
        }
        let dn = format!("CN={},{}", admin::escape_rdn(&name), c.parent);
        let one = |v: &str| vec![v.to_string()];
        self.add_entry(&dn, vec![
            ("objectClass", vec!["top".into(), "person".into(), "organizationalPerson".into(), "user".into(), "computer".into()]),
            ("cn", one(&name)),
            ("sAMAccountName", one(&sam)),
            ("description", one(&c.description)),
            ("location", one(&c.location)),
            ("userAccountControl", one(&uac::WORKSTATION_TRUST_ACCOUNT.to_string())),
        ])
        .await?;
        Ok(dn)
    }

    /// Cambia un campo de texto permitido. Devuelve el valor anterior.
    pub async fn set_field(&self, dn: &str, attr: &str, value: &str) -> Result<String> {
        let e = self.read(dn, &["objectClass", attr]).await?.ok_or_else(|| AdError::Query("el objeto ya no existe".into()))?;
        let attr = admin::editable(e.kind(), attr).ok_or_else(|| AdError::Query(format!("el campo {attr} no se puede editar desde la consola")))?;
        let before = e.all(attr).join("\n");
        self.set_text(dn, attr, value.trim()).await?;
        Ok(before)
    }

    // ------------------------------------------------------------------ sesiones

    /// Añade a cada cuenta con sesión su DN y nombre en AD.
    async fn resolve_session_users(&self, hosts: &mut [HostSessions]) {
        let mut sams: Vec<String> = hosts
            .iter()
            .flat_map(|h| h.users.iter().map(|u| u.account.rsplit('\\').next().unwrap_or(&u.account).to_lowercase()))
            .collect();
        sams.sort();
        sams.dedup();
        let mut found: HashMap<String, (String, String)> = HashMap::new();
        for chunk in sams.chunks(100) {
            let f = format!("(&(objectCategory=person)(objectClass=user)(|{}))", chunk.iter().map(|s| format!("(sAMAccountName={})", filter::escape(s))).collect::<String>());
            if let Ok((v, _)) = self.search_entries(&self.info.default_nc, LdapScope::Subtree, &f, &["sAMAccountName", "displayName", "cn"], 1000).await {
                for e in v {
                    if let Some(sam) = e.first("sAMAccountName") {
                        let name = e.first("displayName").or_else(|| e.first("cn")).unwrap_or(sam).to_string();
                        found.insert(sam.to_lowercase(), (e.dn.clone(), name));
                    }
                }
            }
        }
        for h in hosts.iter_mut() {
            for u in h.users.iter_mut() {
                let sam = u.account.rsplit('\\').next().unwrap_or(&u.account).to_lowercase();
                if let Some((dn, name)) = found.get(&sam) {
                    u.dn = Some(dn.clone());
                    u.name = Some(name.clone());
                }
            }
        }
    }

    /// Usuarios con sesión en un equipo.
    pub async fn sessions_of_computer(&self, dn: &str) -> Result<HostSessions> {
        let e = self.read(dn, &["cn", "dNSHostName", "objectClass"]).await?.ok_or_else(|| AdError::Query("el equipo ya no existe".into()))?;
        if e.kind() != ObjectKind::Computer {
            return Err(AdError::Query("solo se pueden consultar sesiones de equipos".into()));
        }
        let host = e.first("dNSHostName").unwrap_or("").to_string();
        let mut r = sessions::scan(vec![(dn.to_string(), e.first("cn").unwrap_or("").to_string(), host)], 1, None, |_, _| {}).await;
        self.resolve_session_users(&mut r).await;
        r.pop().ok_or_else(|| AdError::Other("sin resultado".into()))
    }

    /// Sesiones en todos los equipos habilitados del ámbito.
    pub async fn sessions_scan<F>(&self, scope: &Scope, managed: &[String], cancel: Option<crate::Cancel>, progress: F) -> Result<Vec<HostSessions>>
    where
        F: Fn(usize, usize) + Send + Sync + 'static,
    {
        let bases = self.bases_for(scope, managed)?;
        let f = format!("(&(objectCategory=computer)(!(userAccountControl:{}:=2)))", filter::MATCH_BIT_AND);
        let (pcs, _) = self.search_bases(&bases, &f, vec!["cn".into(), "dNSHostName".into()], 5000).await?;
        let hosts = pcs
            .iter()
            .map(|e| (e.dn.clone(), e.first("cn").map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn)), e.first("dNSHostName").unwrap_or("").to_string()))
            .collect();
        let mut r = sessions::scan(hosts, 32, cancel, progress).await;
        self.resolve_session_users(&mut r).await;
        Ok(r)
    }

    // ------------------------------------------------------------------ LAPS

    /// Comprueba qué atributos existen en el esquema.
    pub async fn schema_has(&self, names: &[&str]) -> Vec<bool> {
        if self.info.config_nc.is_empty() {
            return vec![false; names.len()];
        }
        let base = format!("CN=Schema,{}", self.info.config_nc);
        let f = format!("(|{})", names.iter().map(|n| format!("(lDAPDisplayName={})", filter::escape(n))).collect::<String>());
        let found: Vec<String> = match self.search_entries(&base, LdapScope::OneLevel, &f, &["lDAPDisplayName"], 50).await {
            Ok((v, _)) => v.iter().filter_map(|e| e.first("lDAPDisplayName").map(str::to_ascii_lowercase)).collect(),
            Err(_) => vec![],
        };
        names.iter().map(|n| found.contains(&n.to_ascii_lowercase())).collect()
    }

    /// Equipos del ámbito con su estado LAPS (sin contraseñas).
    pub async fn laps_list(&self, scope: &Scope, managed: &[String]) -> Result<LapsList> {
        let bases = self.bases_for(scope, managed)?;
        let attrs = laps::LIST_ATTRS.iter().map(|s| s.to_string()).collect();
        let (entries, truncated) = self.search_bases(&bases, "(objectCategory=computer)", attrs, self.max_results).await?;
        let schema = self.schema_has(&[laps::A_WIN_EXP, laps::A_LEGACY_EXP]).await;
        let mut rows: Vec<LapsRow> = entries
            .iter()
            .map(|e| {
                let (kind, exp, state) = laps::kind_and_state(e);
                LapsRow {
                    dn: e.dn.clone(),
                    name: e.first("cn").map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn)),
                    dns: e.first("dNSHostName").unwrap_or("").to_string(),
                    os: e.first("operatingSystem").unwrap_or("").to_string(),
                    kind,
                    kind_label: kind.label().into(),
                    expires: laps::expires_cell(exp),
                    state,
                    in_managed: decode::dn_is_under_any(&e.dn, managed),
                }
            })
            .collect();
        rows.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(LapsList {
            rows,
            schema_windows: schema[0],
            schema_legacy: schema[1],
            truncated,
            base: bases.iter().map(|(b, _)| b.as_str()).collect::<Vec<_>>().join(" + "),
        })
    }

    /// LAPS de un equipo. Con `reveal` lee y descifra la contraseña; sin él, solo el estado.
    pub async fn laps_get(&self, dn: &str, reveal: bool) -> Result<LapsDetail> {
        let attrs = if reveal { laps::SECRET_ATTRS } else { laps::STATUS_ATTRS };
        let e = self.read(dn, attrs).await?.ok_or_else(|| AdError::Query("el equipo ya no existe".into()))?;
        if e.kind() != ObjectKind::Computer {
            return Err(AdError::Query("LAPS solo se aplica a equipos".into()));
        }
        if !reveal {
            let mut d = laps::detail(&e);
            d.note = None;
            return Ok(d);
        }
        // El descifrado de DPAPI-NG habla con el DC por RPC: fuera del hilo asíncrono.
        tokio::task::spawn_blocking(move || laps::detail(&e)).await.map_err(|e| AdError::Other(e.to_string()))
    }

    /// Fuerza el cambio de la contraseña LAPS: el equipo la renovará en el próximo ciclo de directiva.
    pub async fn laps_rotate(&self, dn: &str) -> Result<LapsDetail> {
        let d = self.laps_get(dn, false).await?;
        let attr = match d.kind {
            laps::LapsKind::Windows => laps::A_WIN_EXP,
            laps::LapsKind::Legacy => laps::A_LEGACY_EXP,
            laps::LapsKind::None => return Err(AdError::Query("este equipo no tiene LAPS".into())),
        };
        let now = decode::utc_to_filetime(chrono::Utc::now()).to_string();
        self.set_text(dn, attr, &now).await?;
        self.laps_get(dn, false).await
    }

    // ------------------------------------------------------------------ salud

    /// Panel de salud del ámbito.
    pub async fn ou_health(&self, scope: &Scope, managed: &[String], ctx: &RenderCtx) -> Result<HealthReport> {
        let bases = self.bases_for(scope, managed)?;
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<String>>();
        let (users, pcs, groups, empty, keys, schema) = tokio::join!(
            self.search_bases(&bases, ObjectKind::User.base_filter(), v(health::USER_ATTRS), self.max_results),
            self.search_bases(&bases, ObjectKind::Computer.base_filter(), v(health::COMPUTER_ATTRS), self.max_results),
            self.search_bases(&bases, ObjectKind::Group.base_filter(), v(health::GROUP_ATTRS), self.max_results),
            self.search_bases(&bases, "(&(objectCategory=group)(!(member=*)))", v(health::GROUP_ATTRS), self.max_results),
            self.search_bases(&bases, bitlocker::CLASS_FILTER, vec!["1.1".into()], self.max_results),
            self.schema_has(&[laps::A_WIN_EXP, laps::A_LEGACY_EXP]),
        );
        let (users, t1) = users?;
        let (pcs, t2) = pcs?;
        let (groups, t3) = groups?;
        let (empty, _) = empty?;
        let (keys, _) = keys.unwrap_or_default();
        let bl: std::collections::HashSet<String> = keys.iter().map(|e| decode::parent_dn(&e.dn).to_ascii_lowercase()).collect();
        let sections = health::compute(&health::Inputs {
            users: &users,
            computers: &pcs,
            groups: &groups,
            empty_groups: &empty,
            bitlocker_pcs: &bl,
            inactive_days: ctx.inactive_days,
            has_laps_schema: schema.iter().any(|x| *x),
        });
        let attention = sections.iter().flat_map(|s| &s.metrics).filter(|m| m.tone == "warn" || m.tone == "bad").count();
        Ok(HealthReport {
            base: bases.iter().map(|(b, _)| b.as_str()).collect::<Vec<_>>().join(" + "),
            os: health::os_breakdown(&pcs),
            sections,
            attention,
            truncated: t1 || t2 || t3,
        })
    }

    /// Una parte del resumen de Inicio. Cada parte es una búsqueda pequeña con el filtro hecho en el
    /// controlador (solo vuelven los objetos que cuentan) y pide solo los atributos que necesita, para que
    /// Inicio pinte cada indicador en cuanto llega sin esperar al análisis completo de «Salud del ámbito».
    pub async fn home_part(&self, part: &str, managed: &[String], inactive_days: i64) -> Result<HomePart> {
        let bases = self.bases_for(&Scope::Managed, managed)?;
        let now = chrono::Utc::now();
        let n = inactive_days.max(1);
        let enabled = format!("(!(userAccountControl:{}:={}))", filter::MATCH_BIT_AND, uac::ACCOUNTDISABLE);
        let users = "(objectCategory=person)(objectClass=user)";
        let idle_ft = decode::utc_to_filetime(now - chrono::Duration::days(n));
        let idle_gt = decode::utc_to_gentime(now - chrono::Duration::days(n));
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<String>>();
        let (filter, attrs, ids, kind): (String, Vec<String>, &[&str], ObjectKind) = match part {
            "locked" => (
                format!("(&{users}{enabled}(lockoutTime>=1))"),
                v(&["objectClass", "cn", "displayName", "sAMAccountName", "userAccountControl", "msDS-User-Account-Control-Computed", "lockoutTime"]),
                &["u_locked"],
                ObjectKind::User,
            ),
            "pwd" => (
                format!("(&{users}{enabled}(!(userAccountControl:{}:={})))", filter::MATCH_BIT_AND, uac::DONT_EXPIRE_PASSWORD),
                v(&["objectClass", "cn", "displayName", "sAMAccountName", "mail", "userAccountControl", "msDS-User-Account-Control-Computed", "msDS-UserPasswordExpiryTimeComputed"]),
                &["u_pwd_soon", "u_pwd_expired"],
                ObjectKind::User,
            ),
            "u_inactive" => (
                format!("(&{users}{enabled}(lastLogonTimestamp<={idle_ft}))"),
                v(&["objectClass", "cn", "displayName", "sAMAccountName", "userAccountControl", "lastLogonTimestamp", "whenCreated"]),
                &["u_inactive"],
                ObjectKind::User,
            ),
            "c_inactive" => (
                format!("(&(objectCategory=computer){enabled}(|(lastLogonTimestamp<={idle_ft})(&(!(lastLogonTimestamp=*))(whenCreated<={idle_gt}))))"),
                v(&["objectClass", "cn", "sAMAccountName", "userAccountControl", "lastLogonTimestamp", "whenCreated"]),
                &["c_inactive"],
                ObjectKind::Computer,
            ),
            "c_no_laps" => {
                let have = self.schema_has(&[laps::A_WIN_EXP, laps::A_LEGACY_EXP]).await;
                let present: Vec<&str> = [laps::A_WIN_EXP, laps::A_LEGACY_EXP].into_iter().zip(have).filter(|(_, h)| *h).map(|(a, _)| a).collect();
                if present.is_empty() {
                    return Ok(HomePart::default());
                }
                let none: String = present.iter().map(|a| format!("(!({a}=*))")).collect();
                let mut a = v(&["objectClass", "cn", "sAMAccountName", "userAccountControl", "operatingSystem", "operatingSystemVersion"]);
                a.extend(present.iter().map(|s| s.to_string()));
                (format!("(&(objectCategory=computer){enabled}{none})"), a, &["c_no_laps"], ObjectKind::Computer)
            }
            _ => return Err(AdError::Query(format!("parte de Inicio desconocida: {part}"))),
        };
        let (entries, truncated) = self.search_bases(&bases, &filter, attrs, self.max_results).await?;
        let none: Vec<Entry> = Vec::new();
        let bl = std::collections::HashSet::new();
        let (u, c) = if kind == ObjectKind::User { (&entries, &none) } else { (&none, &entries) };
        let sections = health::compute(&health::Inputs {
            users: u,
            computers: c,
            groups: &none,
            empty_groups: &none,
            bitlocker_pcs: &bl,
            inactive_days: n,
            has_laps_schema: part == "c_no_laps",
        });
        let metrics = sections.into_iter().flat_map(|s| s.metrics).filter(|m| ids.contains(&m.id)).collect();
        let expiring = (part == "pwd").then(|| crate::insight::expiring_from(&entries, 14, now));
        Ok(HomePart { metrics, expiring, truncated })
    }

    // ------------------------------------------------------------------ BitLocker

    /// Claves de recuperación de un equipo (sin la clave en sí).
    pub async fn bitlocker_keys_of(&self, computer_dn: &str, managed: &[String]) -> Result<Vec<RecoveryKey>> {
        let (v, _) = self.search_entries(computer_dn, LdapScope::OneLevel, bitlocker::CLASS_FILTER, bitlocker::KEY_ATTRS, 500).await?;
        let mut keys: Vec<RecoveryKey> = v.iter().map(|e| bitlocker::key_from_entry(e, managed)).collect();
        keys.sort_by(|a, b| b.created.k.cmp(&a.created.k));
        Ok(keys)
    }

    /// Busca claves por ID (completo o los primeros caracteres) o por nombre de equipo.
    pub async fn bitlocker_search(&self, text: &str, scope: &Scope, managed: &[String]) -> Result<Vec<RecoveryKey>> {
        let t = text.trim();
        if t.len() < 3 {
            return Err(AdError::Query("escribe al menos 4 caracteres del ID de clave o 3 del nombre del equipo".into()));
        }
        let bases = self.bases_for(scope, managed)?;
        let mut keys: Vec<RecoveryKey> = if bitlocker::looks_like_key_id(t) {
            let f = bitlocker::key_id_filter(t);
            let attrs = bitlocker::KEY_ATTRS.iter().map(|s| s.to_string()).collect();
            let (v, _) = self.search_bases(&bases, &f, attrs, 500).await?;
            v.iter().map(|e| bitlocker::key_from_entry(e, managed)).collect()
        } else {
            let f = format!("(&(objectCategory=computer)(|(cn={e}*)(dNSHostName={e}*)))", e = filter::escape(t));
            let (pcs, _) = self.search_bases(&bases, &f, vec!["cn".into()], 50).await?;
            let mut out = Vec::new();
            for pc in pcs {
                out.extend(self.bitlocker_keys_of(&pc.dn, managed).await?);
            }
            out
        };
        keys.sort_by(|a, b| a.computer.to_lowercase().cmp(&b.computer.to_lowercase()).then(b.created.k.cmp(&a.created.k)));
        Ok(keys)
    }

    /// Lee la clave de recuperación (atributo confidencial).
    pub async fn bitlocker_reveal(&self, key_dn: &str) -> Result<RecoveryPassword> {
        let mut attrs = bitlocker::KEY_ATTRS.to_vec();
        attrs.push(bitlocker::A_PASSWORD);
        attrs.push("objectClass");
        let e = self.read(key_dn, &attrs).await?.ok_or_else(|| AdError::Query("la clave ya no existe".into()))?;
        if !e.all("objectClass").iter().any(|c| c.eq_ignore_ascii_case("msFVE-RecoveryInformation")) {
            return Err(AdError::Query("ese objeto no es una clave de recuperación de BitLocker".into()));
        }
        let k = bitlocker::key_from_entry(&e, &[]);
        let password = e.first(bitlocker::A_PASSWORD).map(str::to_string);
        Ok(RecoveryPassword {
            dn: k.dn,
            key_id: k.key_id,
            computer: k.computer,
            note: password.is_none().then(|| "No tienes permiso para leer esta clave (el atributo es confidencial y la delegación no lo incluye).".to_string()),
            password,
        })
    }

    /// Equipos del ámbito con sus claves de BitLocker.
    pub async fn bitlocker_list(&self, scope: &Scope, managed: &[String]) -> Result<BitlockerList> {
        let bases = self.bases_for(scope, managed)?;
        let pc_attrs = vec!["cn".into(), "operatingSystem".into(), "userAccountControl".into()];
        let key_attrs: Vec<String> = bitlocker::KEY_ATTRS.iter().map(|s| s.to_string()).collect();
        let (pcs, t1) = self.search_bases(&bases, "(objectCategory=computer)", pc_attrs, self.max_results).await?;
        let (ks, t2) = self.search_bases(&bases, bitlocker::CLASS_FILTER, key_attrs, self.max_results).await?;
        let keys: Vec<RecoveryKey> = ks.iter().map(|e| bitlocker::key_from_entry(e, managed)).collect();
        let mut per: HashMap<String, (usize, Cell)> = HashMap::new();
        for k in &keys {
            let slot = per.entry(k.computer_dn.to_ascii_lowercase()).or_insert((0, Cell::keyed("", "0")));
            slot.0 += 1;
            if k.created.k > slot.1.k {
                slot.1 = k.created.clone();
            }
        }
        let mut computers: Vec<BitlockerComputer> = pcs
            .iter()
            .map(|e| {
                let (n, latest) = per.get(&e.dn.to_ascii_lowercase()).cloned().unwrap_or((0, Cell::keyed("", "0")));
                let disabled = e.int("userAccountControl").unwrap_or(0) as u32 & uac::ACCOUNTDISABLE != 0;
                BitlockerComputer {
                    dn: e.dn.clone(),
                    name: e.first("cn").map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn)),
                    os: e.first("operatingSystem").unwrap_or("").to_string(),
                    keys: n,
                    latest,
                    state: if n > 0 {
                        Cell::chip(if n == 1 { "Con clave".to_string() } else { format!("{n} claves") }, "ok")
                    } else if disabled {
                        Cell::chip("Sin clave · deshabilitado", "neu")
                    } else {
                        Cell::chip("Sin clave en AD", "warn")
                    },
                    in_managed: decode::dn_is_under_any(&e.dn, managed),
                }
            })
            .collect();
        computers.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(BitlockerList {
            computers,
            keys,
            truncated: t1 || t2,
            base: bases.iter().map(|(b, _)| b.as_str()).collect::<Vec<_>>().join(" + "),
        })
    }

    /// Conexión adicional con otro DC usando las mismas credenciales.
    pub(crate) async fn connect_to(&self, server: &str) -> Result<AdClient> {
        let (ldap, channel) = open(server, self.use_ldaps).await?;
        let mut c = self.clone();
        c.ldap = ldap;
        c.info.server = server.to_string();
        c.info.channel = channel;
        Ok(c)
    }

    /// Último inicio de sesión real: lastLogon no se replica, así que se pregunta a cada DC.
    pub async fn real_last_logon(&self, dn: &str) -> Result<RealLastLogon> {
        let dcs = self.domain_controllers().await?;
        let mut set = tokio::task::JoinSet::new();
        for dc in dcs {
            let me = self.clone();
            let dn = dn.to_string();
            set.spawn(async move {
                let r = async {
                    let c = me.connect_to(&dc).await?;
                    let e = c.read(&dn, &["lastLogon"]).await?;
                    Ok::<_, AdError>(e.and_then(|e| e.first("lastLogon").map(str::to_string)))
                };
                let r = tokio::time::timeout(Duration::from_secs(20), r).await;
                (dc, r)
            });
        }
        let mut per_dc = Vec::new();
        let mut best: Option<(i64, String)> = None;
        while let Some(Ok((dc, r))) = set.join_next().await {
            match r {
                Ok(Ok(v)) => {
                    let raw = v.and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
                    if raw > 0 && best.as_ref().is_none_or(|(b, _)| raw > *b) {
                        best = Some((raw, dc.clone()));
                    }
                    per_dc.push(DcLogon {
                        dc,
                        value: decode::filetime_to_utc(&raw.to_string()).map(decode::fmt_local),
                        error: None,
                    });
                }
                Ok(Err(e)) => per_dc.push(DcLogon { dc, value: None, error: Some(e.friendly()) }),
                Err(_) => per_dc.push(DcLogon { dc, value: None, error: Some("sin respuesta en 20 s".into()) }),
            }
        }
        per_dc.sort_by(|a, b| a.dc.cmp(&b.dc));
        Ok(RealLastLogon {
            best: best.as_ref().and_then(|(v, _)| decode::filetime_to_utc(&v.to_string())).map(decode::fmt_local),
            best_dc: best.map(|(_, d)| d),
            per_dc,
        })
    }

    /// Último inicio real para todos los objetos de una consulta: se repite la búsqueda en cada DC
    /// pidiendo sólo lastLogon y se queda con el valor más reciente.
    /// `progress(hechos, total)` avisa por cada DC que responde; `cancel` corta la espera y devuelve error.
    pub async fn real_last_logon_bulk<F>(&self, spec: &QuerySpec, managed: &[String], cancel: Option<crate::Cancel>, progress: F) -> Result<HashMap<String, Cell>>
    where
        F: Fn(usize, usize),
    {
        let filter = spec.build_filter()?;
        let bases = self.bases_for(&spec.scope, managed)?;
        let dcs = self.domain_controllers().await?;
        let total = dcs.len();
        progress(0, total);
        let mut set = tokio::task::JoinSet::new();
        for dc in dcs {
            let me = self.clone();
            let (bases, filter) = (bases.clone(), filter.clone());
            set.spawn(async move {
                let c = me.connect_to(&dc).await?;
                let (v, _) = c.search_bases(&bases, &filter, vec!["lastLogon".into()], c.max_results).await?;
                Ok::<_, AdError>((dc, v))
            });
        }
        let mut best: HashMap<String, (i64, String)> = HashMap::new();
        let mut ok = 0;
        let mut seen = 0;
        loop {
            let joined = tokio::select! {
                j = set.join_next() => j,
                _ = tokio::time::sleep(Duration::from_millis(200)) => {
                    if cancel.as_ref().is_some_and(crate::cancelled) {
                        set.abort_all();
                        return Err(AdError::Other("cancelado".into()));
                    }
                    continue;
                }
            };
            let Some(joined) = joined else { break };
            seen += 1;
            progress(seen, total);
            if let Ok(Ok((dc, entries))) = joined {
                ok += 1;
                for e in entries {
                    let v = e.int("lastLogon").unwrap_or(0);
                    let slot = best.entry(e.dn.to_ascii_lowercase()).or_insert((0, String::new()));
                    if v > slot.0 {
                        *slot = (v, dc.clone());
                    }
                }
            }
        }
        if ok == 0 {
            return Err(AdError::Other("no se pudo consultar ningún controlador de dominio".into()));
        }
        Ok(best
            .into_iter()
            .map(|(dn, (v, dc))| {
                let cell = match decode::filetime_to_utc(&v.to_string()) {
                    Some(dt) => Cell::keyed(format!("{} · {}", decode::fmt_local(dt), dc.split('.').next().unwrap_or(&dc).to_uppercase()), dt.to_rfc3339()),
                    None => Cell::keyed("Nunca", "0"),
                };
                (dn, cell)
            })
            .collect())
    }
}

/// Texto de error de AD («0000052D: … »), con su código para poder reconocerlo.
pub(crate) fn ad_reason(text: &str) -> String {
    let t = text.trim().trim_end_matches('\0').trim();
    if t.is_empty() { String::new() } else { format!(": {t}") }
}

/// Algunos atributos binarios pueden llegar como texto si sus bytes resultan ser UTF-8 válido.
fn fix_binary(mut e: Entry) -> Entry {
    for a in BINARY_ATTRS {
        let a = a.to_ascii_lowercase();
        if let Some(v) = e.attrs.remove(&a) {
            e.bin.entry(a).or_default().extend(v.into_iter().map(String::into_bytes));
        }
    }
    e
}

async fn search_on(
    ldap: &Ldap,
    base: &str,
    scope: LdapScope,
    filter: &str,
    attrs: Vec<String>,
    page_size: i32,
    limit: usize,
    ctrls: Vec<ldap3::controls::RawControl>,
) -> Result<(Vec<Entry>, bool)> {
    let mut ldap = ldap.clone();
    if !ctrls.is_empty() {
        ldap.with_controls(ctrls);
    }
    let adapters: Vec<Box<dyn Adapter<'_, String, Vec<String>>>> =
        vec![Box::new(EntriesOnly::new()), Box::new(PagedResults::new(page_size))];
    let sizelimit = i32::try_from(limit.saturating_add(1)).unwrap_or(i32::MAX);
    ldap.with_search_options(SearchOptions::new().sizelimit(sizelimit)).with_timeout(OP_TIMEOUT);
    let mut stream = ldap.streaming_search_with(adapters, base, scope, filter, attrs).await?;
    let mut out = Vec::new();
    let mut truncated = false;
    while let Some(re) = stream.next().await? {
        if out.len() >= limit {
            truncated = true;
            break;
        }
        out.push(fix_binary(Entry::from_ldap(SearchEntry::construct(re))));
    }
    if truncated {
        let msgid = stream.ldap_handle().last_id();
        let _ = stream.ldap_handle().abandon(msgid).await;
        return Ok((out, true));
    }
    let res = stream.finish().await;
    match res.rc {
        0 => Ok((out, false)),
        4 => Ok((out, true)),
        _ => {
            res.success()?;
            Ok((out, false))
        }
    }
}
