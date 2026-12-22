//! Acciones masivas a partir de un CSV: vista previa (qué se va a hacer en cada línea) y ejecución.

use serde::{Deserialize, Serialize};

use crate::admin::{self, NewComputer, NewUser};
use crate::client::AdClient;
use crate::decode;
use crate::error::{AdError, Result};
use crate::filter;
use crate::model::{Entry, ObjectKind};

/// Tabla leída del CSV.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CsvTable {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    /// Separador detectado y codificación, para mostrarlo.
    pub info: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Unlock,
    Enable,
    Disable,
    #[serde(rename_all = "camelCase")]
    ResetPassword { must_change: bool, unlock: bool },
    SetFields,
    AddToGroup { group: String },
    RemoveFromGroup { group: String },
    #[serde(rename_all = "camelCase")]
    CreateUsers { parent: String, must_change: bool, enabled: bool },
    CreateComputers { parent: String },
    LapsRotate,
}

impl Action {
    pub fn label(&self) -> &'static str {
        match self {
            Action::Unlock => "desbloquear",
            Action::Enable => "habilitar",
            Action::Disable => "deshabilitar",
            Action::ResetPassword { .. } => "restablecer contraseña",
            Action::SetFields => "cambiar campos",
            Action::AddToGroup { .. } => "añadir a grupo",
            Action::RemoveFromGroup { .. } => "quitar de grupo",
            Action::CreateUsers { .. } => "crear usuarios",
            Action::CreateComputers { .. } => "crear equipos",
            Action::LapsRotate => "forzar cambio LAPS",
        }
    }
    fn creates(&self) -> bool {
        matches!(self, Action::CreateUsers { .. } | Action::CreateComputers { .. })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub action: Action,
    /// Columna que identifica el objeto (cuenta, nombre o DN).
    pub id_column: usize,
}

/// Resultado (o previsión) de una línea.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineResult {
    pub line: usize,
    pub id: String,
    pub dn: Option<String>,
    pub name: String,
    /// ok | error | skip
    pub status: &'static str,
    pub message: String,
    /// Contraseña generada (solo al ejecutar).
    pub password: Option<String>,
}

// ---------------------------------------------------------------------- lectura del CSV

const CP1252: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™',
    'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

/// UTF-8 (con o sin BOM) o, si no lo es, Windows-1252 (lo que guarda Excel en español).
pub fn decode_text(b: &[u8]) -> (String, &'static str) {
    let b = b.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(b);
    match std::str::from_utf8(b) {
        Ok(s) => (s.to_string(), "UTF-8"),
        Err(_) => (b.iter().map(|&c| if (0x80..0xA0).contains(&c) { CP1252[(c - 0x80) as usize] } else { c as char }).collect(), "Windows-1252"),
    }
}

pub fn parse_csv(bytes: &[u8]) -> Result<CsvTable> {
    let (text, enc) = decode_text(bytes);
    let first = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let delim = [b';', b',', b'\t'].into_iter().max_by_key(|d| first.matches(*d as char).count()).unwrap_or(b';');
    let mut rd = csv::ReaderBuilder::new().delimiter(delim).flexible(true).has_headers(true).from_reader(text.as_bytes());
    let headers: Vec<String> = rd.headers().map_err(|e| AdError::Query(format!("CSV no válido: {e}")))?.iter().map(|s| s.trim().to_string()).collect();
    if headers.iter().all(|h| h.is_empty()) {
        return Err(AdError::Query("el CSV no tiene cabecera".into()));
    }
    let mut rows = Vec::new();
    for r in rd.records() {
        let r = r.map_err(|e| AdError::Query(format!("CSV no válido: {e}")))?;
        let v: Vec<String> = r.iter().map(|s| s.trim().to_string()).collect();
        if v.iter().any(|x| !x.is_empty()) {
            rows.push(v);
        }
    }
    let d = match delim {
        b';' => "punto y coma",
        b',' => "coma",
        _ => "tabulador",
    };
    Ok(CsvTable { headers, rows, info: format!("{enc}, separado por {d}") })
}

/// Normaliza una cabecera: minúsculas, sin acentos ni espacios.
pub fn norm(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' => 'a',
            'é' | 'è' | 'ë' => 'e',
            'í' | 'ì' | 'ï' => 'i',
            'ó' | 'ò' | 'ö' => 'o',
            'ú' | 'ù' | 'ü' => 'u',
            'ñ' => 'n',
            c => c,
        })
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Columna con alguno de esos nombres.
pub fn find_column(headers: &[String], names: &[&str]) -> Option<usize> {
    let hs: Vec<String> = headers.iter().map(|h| norm(h)).collect();
    names.iter().find_map(|n| hs.iter().position(|h| h == &norm(n)))
}

/// Columna identificadora más probable.
pub fn guess_id_column(headers: &[String]) -> usize {
    find_column(headers, &["samaccountname", "cuenta", "usuario", "login", "equipo", "nombre equipo", "dn", "distinguishedname", "nombre", "name"]).unwrap_or(0)
}

/// Columnas que se aplicarán con «cambiar campos»: (índice, atributo, etiqueta).
pub fn field_columns(headers: &[String], kind: ObjectKind) -> Vec<(usize, &'static str, &'static str)> {
    let fields = admin::fields_for(kind);
    headers
        .iter()
        .enumerate()
        .filter_map(|(i, h)| {
            let n = norm(h);
            fields.iter().find(|(a, l)| norm(a) == n || norm(l) == n).map(|(a, l)| (i, *a, *l))
        })
        .collect()
}

fn cell<'a>(row: &'a [String], i: Option<usize>) -> &'a str {
    i.and_then(|i| row.get(i)).map(String::as_str).unwrap_or("").trim()
}

// ---------------------------------------------------------------------- resolución y ejecución

const READ_ATTRS: &[&str] = &["objectClass", "cn", "displayName", "sAMAccountName", "userAccountControl", "msDS-User-Account-Control-Computed"];

/// Busca el objeto de una línea por DN, cuenta (o cuenta de equipo NOMBRE$) o nombre.
async fn resolve(c: &AdClient, id: &str) -> Result<Entry> {
    if id.contains('=') && id.contains(',') {
        return c.read(id, READ_ATTRS).await?.ok_or_else(|| AdError::Query("no existe ese DN".into()));
    }
    let e = filter::escape(id);
    let f = format!("(&(|(objectCategory=person)(objectCategory=computer)(objectCategory=group))(|(sAMAccountName={e})(sAMAccountName={e}$)(cn={e})(userPrincipalName={e})))");
    let (v, _) = c.search_entries(&c.info.default_nc, ldap3::Scope::Subtree, &f, READ_ATTRS, 3).await?;
    match v.len() {
        0 => Err(AdError::Query("no se encuentra en el dominio".into())),
        1 => Ok(v.into_iter().next().unwrap()),
        _ => Err(AdError::Query("hay varios objetos con ese nombre: usa la cuenta o el DN".into())),
    }
}

fn kind_ok(action: &Action, k: ObjectKind) -> bool {
    match action {
        Action::Unlock | Action::ResetPassword { .. } => k == ObjectKind::User,
        Action::Enable | Action::Disable => matches!(k, ObjectKind::User | ObjectKind::Computer),
        Action::SetFields => matches!(k, ObjectKind::User | ObjectKind::Computer | ObjectKind::Group),
        Action::AddToGroup { .. } | Action::RemoveFromGroup { .. } => matches!(k, ObjectKind::User | ObjectKind::Computer | ObjectKind::Group),
        Action::LapsRotate => k == ObjectKind::Computer,
        _ => false,
    }
}

fn name_of(e: &Entry) -> String {
    e.first("displayName").or_else(|| e.first("cn")).map(str::to_string).unwrap_or_else(|| decode::rdn_value(&e.dn))
}

/// Recorre las líneas. Con `execute` falso solo comprueba y describe; con verdadero aplica.
pub async fn process<F>(c: &AdClient, table: &CsvTable, plan: &Plan, managed: &[String], execute: bool, cancel: Option<&crate::Cancel>, progress: F) -> Result<Vec<LineResult>>
where
    F: Fn(usize, usize),
{
    if table.rows.len() > 5000 {
        return Err(AdError::Query("como mucho 5.000 líneas por archivo".into()));
    }
    let h = &table.headers;
    // Grupo de destino: dentro del ámbito y existente.
    let group = match &plan.action {
        Action::AddToGroup { group } | Action::RemoveFromGroup { group } => {
            let g = c.read(group, &["objectClass", "cn"]).await?.ok_or_else(|| AdError::Query("el grupo elegido no existe".into()))?;
            if g.kind() != ObjectKind::Group {
                return Err(AdError::Query("el destino elegido no es un grupo".into()));
            }
            if !decode::dn_is_under_any(group, managed) {
                return Err(AdError::Denied("el grupo está fuera de tu ámbito: solo lectura".into()));
            }
            Some(g)
        }
        Action::CreateUsers { parent, .. } | Action::CreateComputers { parent } => {
            if !decode::dn_is_under_any(parent, managed) {
                return Err(AdError::Denied("la OU de destino está fuera de tu ámbito".into()));
            }
            None
        }
        _ => None,
    };
    let pw_col = find_column(h, &["contraseña", "password", "clave", "pwd"]);
    let total = table.rows.len();
    let mut out = Vec::with_capacity(total);
    for (i, row) in table.rows.iter().enumerate() {
        let line = i + 2; // la 1 es la cabecera
        let id = cell(row, Some(plan.id_column)).to_string();
        let mut r = LineResult { line, id: id.clone(), dn: None, name: id.clone(), status: "ok", message: String::new(), password: None };
        if cancel.is_some_and(crate::cancelled) {
            r.status = "skip";
            r.message = "Cancelado: esta línea no se ha aplicado".into();
            out.push(r);
            progress(i + 1, total);
            continue;
        }
        let res = if plan.action.creates() {
            create_line(c, h, row, &plan.action, pw_col, execute, &mut r).await
        } else {
            existing_line(c, h, row, &plan.action, group.as_ref(), pw_col, managed, execute, &id, &mut r).await
        };
        if let Err(e) = res {
            r.status = "error";
            r.message = e.friendly();
        }
        out.push(r);
        progress(i + 1, total);
    }
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
async fn existing_line(
    c: &AdClient,
    h: &[String],
    row: &[String],
    action: &Action,
    group: Option<&Entry>,
    pw_col: Option<usize>,
    managed: &[String],
    execute: bool,
    id: &str,
    r: &mut LineResult,
) -> Result<()> {
    if id.is_empty() {
        r.status = "skip";
        r.message = "línea sin identificador".into();
        return Ok(());
    }
    let e = resolve(c, id).await?;
    r.dn = Some(e.dn.clone());
    r.name = name_of(&e);
    let kind = e.kind();
    if !kind_ok(action, kind) {
        return Err(AdError::Query(format!("no se puede {} un objeto de tipo {}", action.label(), kind.label().to_lowercase())));
    }
    if !decode::dn_is_under_any(&e.dn, managed) {
        return Err(AdError::Denied("fuera de tu ámbito: solo lectura".into()));
    }
    let flags = e.int("userAccountControl").unwrap_or(0) as u32;
    let locked = e.int("msDS-User-Account-Control-Computed").unwrap_or(0) as u32 & decode::uac::LOCKOUT != 0;
    let skip = |r: &mut LineResult, m: &str| {
        r.status = "skip";
        r.message = m.into();
    };
    match action {
        Action::Unlock => {
            if !locked {
                skip(r, "no está bloqueada");
            } else if execute {
                c.unlock(&e.dn).await?;
                r.message = "desbloqueada".into();
            } else {
                r.message = "se desbloqueará".into();
            }
        }
        Action::Enable | Action::Disable => {
            let want = matches!(action, Action::Enable);
            let disabled = flags & decode::uac::ACCOUNTDISABLE != 0;
            if disabled != want {
                skip(r, if want { "ya está habilitada" } else { "ya está deshabilitada" });
            } else if execute {
                c.set_enabled(&e.dn, want).await?;
                r.message = if want { "habilitada".into() } else { "deshabilitada".into() };
            } else {
                r.message = format!("se {}", if want { "habilitará" } else { "deshabilitará" });
            }
        }
        Action::ResetPassword { must_change, unlock } => {
            let given = cell(row, pw_col).to_string();
            if execute {
                let pw = if given.is_empty() { admin::generate_password(16) } else { given.clone() };
                c.reset_password(&e.dn, &pw, *must_change, *unlock && locked).await?;
                r.message = if given.is_empty() { "contraseña generada".into() } else { "contraseña del CSV".into() };
                r.password = given.is_empty().then_some(pw);
            } else {
                r.message = if given.is_empty() { "se generará una contraseña".into() } else { "se pondrá la contraseña del CSV".into() };
            }
        }
        Action::SetFields => {
            let cols = field_columns(h, kind);
            let changes: Vec<(&str, &str, String)> = cols.iter().map(|(i, a, l)| (*a, *l, cell(row, Some(*i)).to_string())).filter(|(_, _, v)| !v.is_empty()).collect();
            if changes.is_empty() {
                skip(r, "sin valores que cambiar");
            } else {
                let desc = changes.iter().map(|(_, l, v)| format!("{l}: {v}")).collect::<Vec<_>>().join(" · ");
                if execute {
                    for (a, _, v) in &changes {
                        c.set_field(&e.dn, a, v).await?;
                    }
                }
                r.message = desc;
            }
        }
        Action::AddToGroup { .. } | Action::RemoveFromGroup { .. } => {
            let g = group.expect("grupo comprobado");
            let add = matches!(action, Action::AddToGroup { .. });
            let f = format!("(member={})", filter::escape(&e.dn));
            let (v, _) = c.search_entries(&g.dn, ldap3::Scope::Base, &f, &["1.1"], 1).await?;
            let is_member = !v.is_empty();
            if is_member == add {
                skip(r, if add { "ya es miembro" } else { "no es miembro" });
            } else if execute {
                let m = [e.dn.as_bytes().to_vec()].into();
                let op = if add { ldap3::Mod::Add(b"member".to_vec(), m) } else { ldap3::Mod::Delete(b"member".to_vec(), m) };
                c.modify(&g.dn, vec![op]).await?;
                r.message = format!("{} {}", if add { "añadido a" } else { "quitado de" }, name_of(g));
            } else {
                r.message = format!("se {} {}", if add { "añadirá a" } else { "quitará de" }, name_of(g));
            }
        }
        Action::LapsRotate => {
            if execute {
                c.laps_rotate(&e.dn).await?;
                r.message = "marcada para cambio".into();
            } else {
                let d = c.laps_get(&e.dn, false).await?;
                if d.kind == crate::laps::LapsKind::None {
                    skip(r, "sin LAPS");
                } else {
                    r.message = format!("se forzará el cambio ({})", d.kind_label);
                }
            }
        }
        _ => {}
    }
    Ok(())
}

async fn create_line(c: &AdClient, h: &[String], row: &[String], action: &Action, pw_col: Option<usize>, execute: bool, r: &mut LineResult) -> Result<()> {
    let col = |names: &[&str]| cell(row, find_column(h, names)).to_string();
    match action {
        Action::CreateUsers { parent, must_change, enabled } => {
            let u = NewUser {
                parent: parent.clone(),
                given_name: col(&["nombre", "givenname", "first name"]),
                surname: col(&["apellidos", "apellido", "sn", "surname", "last name"]),
                display_name: col(&["nombre para mostrar", "displayname", "nombre completo"]),
                sam: r.id.clone(),
                upn_suffix: String::new(),
                description: col(&["descripcion", "description"]),
                mail: col(&["correo", "mail", "email"]),
                department: col(&["departamento", "department"]),
                title: col(&["cargo", "title", "puesto"]),
                password: None,
                must_change: *must_change,
                enabled: *enabled,
            };
            admin::check_sam(&u.sam).map_err(AdError::Query)?;
            if u.given_name.is_empty() && u.surname.is_empty() {
                return Err(AdError::Query("faltan las columnas Nombre / Apellidos".into()));
            }
            r.name = if u.display_name.is_empty() { format!("{} {}", u.given_name, u.surname).trim().to_string() } else { u.display_name.clone() };
            let given = cell(row, pw_col).to_string();
            if execute {
                let pw = if given.is_empty() { admin::generate_password(16) } else { given.clone() };
                let (dn, warn) = c.create_user(&u, &pw).await?;
                r.dn = Some(dn);
                r.message = warn.clone().unwrap_or_else(|| "creado".into());
                if warn.is_some() {
                    r.status = "error";
                } else if given.is_empty() {
                    r.password = Some(pw);
                }
            } else {
                r.message = format!("se creará {}@… en {}", u.sam, decode::rdn_value(parent));
            }
        }
        Action::CreateComputers { parent } => {
            let name = admin::check_computer_name(&r.id).map_err(AdError::Query)?;
            r.name = name.clone();
            let pc = NewComputer { parent: parent.clone(), name, description: col(&["descripcion", "description"]), location: col(&["ubicacion", "location"]) };
            if execute {
                r.dn = Some(c.create_computer(&pc).await?);
                r.message = "creado".into();
            } else {
                r.message = format!("se creará en {}", decode::rdn_value(parent));
            }
        }
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_excel_espanol() {
        // Windows-1252 con punto y coma, como lo guarda Excel.
        let mut b = b"Cuenta;Descripci".to_vec();
        b.push(0xF3); // ó
        b.extend(b"n;Tel\xe9fono\r\nagarcia;Jefa de secci\xf3n;968 000 000\r\n;;\r\nbmartin;;\r\n");
        let t = parse_csv(&b).unwrap();
        assert_eq!(t.headers, vec!["Cuenta", "Descripción", "Teléfono"]);
        assert_eq!(t.rows.len(), 2);
        assert_eq!(t.rows[0][1], "Jefa de sección");
        assert!(t.info.contains("Windows-1252"));
        let cols = field_columns(&t.headers, ObjectKind::User);
        assert_eq!(cols.iter().map(|c| c.1).collect::<Vec<_>>(), vec!["description", "telephoneNumber"]);
        assert_eq!(guess_id_column(&t.headers), 0);
    }

    #[test]
    fn csv_utf8_comas() {
        let t = parse_csv("\u{feff}equipo,ubicación\nPC-01,Planta 1\n".as_bytes()).unwrap();
        assert_eq!(t.headers[1], "ubicación");
        assert!(t.info.starts_with("UTF-8"));
        assert_eq!(field_columns(&t.headers, ObjectKind::Computer)[0].1, "location");
    }

    #[test]
    fn plan_json() {
        let p: Plan = serde_json::from_str(r#"{"action":{"type":"resetPassword","mustChange":true,"unlock":false},"idColumn":0}"#).unwrap();
        assert!(matches!(p.action, Action::ResetPassword { must_change: true, .. }));
    }
}
