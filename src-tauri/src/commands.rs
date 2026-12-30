//! Órdenes que la interfaz invoca. Toda la lógica vive en `adcore`.

use std::collections::HashMap;
use std::path::PathBuf;

use tauri::Manager;

use adcore::attrs::{self, ColumnDef, FieldDef, RenderCtx};
use adcore::client::{DomainInfo, ObjectDetail, OuCheck, OuNode, RealLastLogon, SearchHit};
use adcore::config::AppConfig;
use adcore::export::{self, ExportTable, Format};
use adcore::model::{Cell, ObjectKind};
use adcore::predefined::{self, Predefined};
use adcore::bulk::{self, CsvTable};
use adcore::bitlocker::{BitlockerList, RecoveryKey, RecoveryPassword};
use adcore::health::HealthReport;
use adcore::laps::{LapsDetail, LapsList};
use adcore::sessions::HostSessions;
use adcore::query::{QueryResult, QuerySpec, Scope};
use adcore::store::{AuditEntry, SavedQuery};
use adcore::{AdClient, AdError};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, State};
use tauri_plugin_dialog::DialogExt;

use crate::AppState;

type R<T> = Result<T, AdError>;

fn cfg(state: &AppState) -> AppConfig {
    state.cfg.lock().unwrap().clone()
}

fn ctx(state: &AppState) -> RenderCtx {
    RenderCtx { inactive_days: cfg(state).inactive_days }
}

/// Devuelve el cliente conectado, conectando si hace falta.
async fn client(state: &AppState) -> R<AdClient> {
    if let Some(c) = state.client.read().await.as_ref() {
        return Ok(c.clone());
    }
    let c = AdClient::connect(&cfg(state)).await?;
    *state.client.write().await = Some(c.clone());
    let _ = state.store.audit(&c.info.identity, "conectar", &c.info.server, &c.info.channel);
    Ok(c)
}

fn who(c: &AdClient) -> String {
    c.info.identity.clone()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStateOut {
    config: AppConfig,
    domain: Option<DomainInfo>,
    version: &'static str,
}

#[tauri::command]
pub async fn get_state(state: State<'_, AppState>) -> R<AppStateOut> {
    let domain = state.client.read().await.as_ref().map(|c| c.info.clone());
    Ok(AppStateOut { config: cfg(&state), domain, version: env!("CARGO_PKG_VERSION") })
}

/// Conecta (o reconecta) con el dominio.
#[tauri::command]
pub async fn connect(state: State<'_, AppState>, force: Option<bool>) -> R<DomainInfo> {
    if force.unwrap_or(false) {
        *state.client.write().await = None;
    }
    Ok(client(&state).await?.info)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsIn {
    server_override: Option<String>,
    use_ldaps: Option<bool>,
    inactive_days: Option<i64>,
    max_results: Option<usize>,
    page_size: Option<i32>,
    theme: Option<String>,
    pdf_style: Option<String>,
    cache_on: Option<bool>,
    cache_minutes: Option<u32>,
    export_save: Option<String>,
    pdf_open: Option<bool>,
    export_open: Option<bool>,
    columns: Option<(String, Vec<String>)>,
}

#[tauri::command]
pub async fn update_settings(state: State<'_, AppState>, s: SettingsIn) -> R<AppConfig> {
    let (new, reconnect) = {
        let mut c = state.cfg.lock().unwrap();
        let before = (c.server_override.clone(), c.use_ldaps, c.page_size, c.max_results);
        if let Some(v) = s.server_override {
            c.server_override = Some(v.trim().to_string()).filter(|x| !x.is_empty());
        }
        if let Some(v) = s.use_ldaps {
            c.use_ldaps = v;
        }
        if let Some(v) = s.inactive_days {
            c.inactive_days = v.clamp(1, 3650);
        }
        if let Some(v) = s.max_results {
            c.max_results = v.clamp(100, 200_000);
        }
        if let Some(v) = s.page_size {
            c.page_size = v.clamp(50, 1000);
        }
        if let Some(v) = s.theme {
            c.theme = v;
        }
        if let Some(v) = s.pdf_style {
            c.pdf_style = v;
        }
        if let Some(v) = s.cache_on {
            c.cache_on = v;
        }
        if let Some(v) = s.cache_minutes {
            c.cache_minutes = v.clamp(1, 120);
        }
        if let Some(v) = s.export_save {
            c.export_save = if v == "preguntar" { v } else { "descargas".into() };
        }
        if let Some(v) = s.pdf_open {
            c.pdf_open = v;
        }
        if let Some(v) = s.export_open {
            c.export_open = v;
        }
        if let Some((kind, cols)) = s.columns {
            c.columns.insert(kind, cols);
        }
        c.save()?;
        let after = (c.server_override.clone(), c.use_ldaps, c.page_size, c.max_results);
        (c.clone(), before != after)
    };
    if reconnect {
        *state.client.write().await = None;
    }
    Ok(new)
}

#[tauri::command]
pub async fn list_ous(state: State<'_, AppState>) -> R<Vec<OuNode>> {
    client(&state).await?.list_ous().await
}

#[tauri::command]
pub async fn check_ou(state: State<'_, AppState>, dn: String) -> R<OuCheck> {
    client(&state).await?.check_ou(&dn).await
}

#[tauri::command]
pub async fn set_managed_ou(state: State<'_, AppState>, dn: String, label: String) -> R<AppConfig> {
    let c = client(&state).await?;
    if c.read(&dn, &["1.1"]).await?.is_none() {
        return Err(AdError::Query(format!("no existe la OU {dn}")));
    }
    let new = {
        let mut cfg = state.cfg.lock().unwrap();
        cfg.set_managed_ou(&dn, &label);
        cfg.save()?;
        cfg.clone()
    };
    let _ = state.store.audit(&who(&c), "elegir OU", &dn, "");
    Ok(new)
}

#[tauri::command]
pub async fn add_extra_ou(state: State<'_, AppState>, dn: String, label: String) -> R<AppConfig> {
    let c = client(&state).await?;
    if c.read(&dn, &["1.1"]).await?.is_none() {
        return Err(AdError::Query(format!("no existe la OU {dn}")));
    }
    let new = {
        let mut cfg = state.cfg.lock().unwrap();
        cfg.add_extra_ou(&dn, &label);
        cfg.save()?;
        cfg.clone()
    };
    let _ = state.store.audit(&who(&c), "añadir OU al ámbito", &dn, "");
    Ok(new)
}

#[tauri::command]
pub fn remove_extra_ou(state: State<'_, AppState>, dn: String) -> R<AppConfig> {
    let mut cfg = state.cfg.lock().unwrap();
    cfg.remove_extra_ou(&dn);
    cfg.save()?;
    Ok(cfg.clone())
}

#[tauri::command]
pub fn forget_ou(state: State<'_, AppState>, dn: String) -> R<AppConfig> {
    let mut cfg = state.cfg.lock().unwrap();
    cfg.forget_ou(&dn);
    cfg.save()?;
    Ok(cfg.clone())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    columns: Vec<&'static ColumnDef>,
    defaults: Vec<&'static str>,
    fields: Vec<&'static FieldDef>,
}

#[tauri::command]
pub fn catalog(kind: ObjectKind) -> Catalog {
    Catalog { columns: attrs::columns_for(kind), defaults: attrs::default_columns(kind), fields: attrs::fields_for(kind) }
}

#[tauri::command]
pub fn predefined(state: State<'_, AppState>) -> Vec<Predefined> {
    predefined::all(cfg(&state).inactive_days)
}

#[tauri::command]
pub async fn run_query(state: State<'_, AppState>, spec: QuerySpec) -> R<QueryResult> {
    let c = client(&state).await?;
    let conf = cfg(&state);
    let r = c.run_query(&spec, &conf.managed_dns(), &ctx(&state)).await?;
    if conf.cache_on {
        if let Ok(data) = serde_json::to_string(&r) {
            let _ = state.store.cache_put(&cache_key(&conf, &spec), &data);
        }
    }
    Ok(r)
}

/// La misma consulta con otro ámbito es otra entrada de la copia local.
fn cache_key(conf: &AppConfig, spec: &QuerySpec) -> String {
    format!("{}|{}", conf.managed_dns().join(";").to_lowercase(), serde_json::to_string(spec).unwrap_or_default())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedOut {
    result: serde_json::Value,
    /// Cuándo se guardó (RFC 3339).
    ts: String,
}

/// Resultado guardado de esta consulta, para enseñarlo al momento mientras se pide a AD.
#[tauri::command]
pub async fn cached_query(state: State<'_, AppState>, spec: QuerySpec) -> R<Option<CachedOut>> {
    let conf = cfg(&state);
    if !conf.cache_on {
        return Ok(None);
    }
    Ok(state.store.cache_get(&cache_key(&conf, &spec))?.and_then(|(ts, data)| serde_json::from_str(&data).ok().map(|result| CachedOut { result, ts })))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheInfo {
    queries: i64,
    bytes: i64,
}

#[tauri::command]
pub async fn cache_info(state: State<'_, AppState>) -> R<CacheInfo> {
    let (queries, bytes) = state.store.cache_info()?;
    Ok(CacheInfo { queries, bytes })
}

#[tauri::command]
pub async fn cache_clear(state: State<'_, AppState>) -> R<()> {
    state.store.cache_clear()
}

#[tauri::command]
pub async fn real_last_logon_bulk(app: tauri::AppHandle, state: State<'_, AppState>, spec: QuerySpec) -> R<HashMap<String, Cell>> {
    let c = client(&state).await?;
    let cancel = fresh_cancel(&state);
    c.real_last_logon_bulk(&spec, &cfg(&state).managed_dns(), Some(cancel), move |done, total| {
        let _ = app.emit("rll-progress", (done, total));
    })
    .await
}

/// Nueva operación larga: se olvida cualquier cancelación anterior.
fn fresh_cancel(state: &State<'_, AppState>) -> adcore::Cancel {
    state.cancel.store(false, std::sync::atomic::Ordering::Relaxed);
    state.cancel.clone()
}

/// Pide parar la operación larga en curso (último inicio real, sesiones o acción masiva).
#[tauri::command]
pub async fn cancel_running(state: State<'_, AppState>) -> R<()> {
    state.cancel.store(true, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub async fn global_search(state: State<'_, AppState>, text: String) -> R<Vec<SearchHit>> {
    let c = client(&state).await?;
    c.global_search(&text, &cfg(&state).managed_dns(), &ctx(&state)).await
}

#[tauri::command]
pub async fn get_object(state: State<'_, AppState>, dn: String) -> R<ObjectDetail> {
    let c = client(&state).await?;
    c.get_object(&dn, &cfg(&state).managed_dns(), &ctx(&state)).await
}

#[tauri::command]
pub async fn real_last_logon(state: State<'_, AppState>, dn: String) -> R<RealLastLogon> {
    client(&state).await?.real_last_logon(&dn).await
}

#[tauri::command]
pub fn saved_list(state: State<'_, AppState>) -> R<Vec<SavedQuery>> {
    state.store.list_queries()
}

#[tauri::command]
pub async fn saved_save(state: State<'_, AppState>, name: String, spec: QuerySpec) -> R<i64> {
    if name.trim().is_empty() {
        return Err(AdError::Query("ponle un nombre a la consulta".into()));
    }
    spec.build_filter()?;
    state.store.save_query(&name, &spec)
}

#[tauri::command]
pub fn saved_delete(state: State<'_, AppState>, id: i64) -> R<()> {
    state.store.delete_query(id)
}

#[tauri::command]
pub fn audit_list(state: State<'_, AppState>, limit: Option<i64>) -> R<Vec<AuditEntry>> {
    state.store.audit_list(limit.unwrap_or(500))
}

/// Pide dónde guardar y exporta. Devuelve la ruta o `None` si se canceló.
#[tauri::command]
pub async fn export_table(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    table: ExportTable,
    format: Format,
    file_name: String,
    password: Option<String>,
) -> R<Option<String>> {
    // Las tablas con secretos solo salen en Excel cifrado con contraseña.
    let password = if table.secret {
        if format != Format::Xlsx {
            return Err(AdError::Export("esta tabla contiene contraseñas o claves: solo se puede exportar a Excel cifrado".into()));
        }
        match password.filter(|p| !p.is_empty()) {
            Some(p) => Some(p),
            None => return Err(AdError::Export("falta la contraseña para cifrar el archivo".into())),
        }
    } else {
        None
    };
    let (label, ext) = match format {
        Format::Csv => ("CSV (separado por ;)", "csv"),
        Format::Xlsx => ("Libro de Excel", "xlsx"),
        Format::Pdf => ("Documento PDF", "pdf"),
    };
    let safe: String = file_name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    // Por defecto se guarda directamente en Descargas; si así se eligió en Ajustes (o no hay
    // carpeta de descargas), se pregunta dónde guardar.
    let downloads = if cfg(&state).export_save == "preguntar" { None } else { app.path().download_dir().ok().filter(|d| d.is_dir()) };
    let path = match downloads {
        Some(dir) => free_name(&dir, &safe, ext),
        None => {
            let picked = app
                .dialog()
                .file()
                .add_filter(label, &[ext])
                .set_file_name(format!("{safe}.{ext}"))
                .blocking_save_file();
            let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
                return Ok(None);
            };
            path
        }
    };
    let path: PathBuf = if path.extension().is_none() { path.with_extension(ext) } else { path };
    let style = cfg(&state).pdf_style;
    let t2 = table.clone();
    let p2 = path.clone();
    let pw = password.clone();
    tauri::async_runtime::spawn_blocking(move || match pw {
        Some(pw) => export::export_encrypted(&t2, &p2, &pw),
        None => export::export(&t2, format, &p2, &style),
    })
        .await
        .map_err(|e| AdError::Export(e.to_string()))??;
    let user = state.client.read().await.as_ref().map(who).unwrap_or_default();
    let _ = state.store.audit(
        &user,
        "exportar",
        &table.title,
        &format!("{ext}{}, {} filas → {}", if password.is_some() { " cifrado" } else { "" }, table.rows.len(), path.display()),
    );
    state.exported.lock().unwrap().push(path.clone());
    Ok(Some(path.display().to_string()))
}

// ---------------------------------------------------------------------- 1.4.0

/// Cambios de las últimas 24 h en el ámbito. Si se hicieron desde esta consola, dice quién.
#[tauri::command]
pub async fn recent_changes(state: State<'_, AppState>, hours: Option<i64>) -> R<Vec<adcore::insight::Change>> {
    let c = client(&state).await?;
    let mut v = c.recent_changes(&cfg(&state).managed_dns(), hours.unwrap_or(24).clamp(1, 168)).await?;
    let audit = state.store.audit_list(2000).unwrap_or_default();
    for ch in v.iter_mut() {
        let Ok(at) = chrono::DateTime::parse_from_rfc3339(&ch.at) else { continue };
        ch.by = audit
            .iter()
            .filter(|a| a.target.eq_ignore_ascii_case(&ch.dn) && !a.detail.starts_with("error"))
            .find(|a| chrono::DateTime::parse_from_rfc3339(&a.ts).map(|t| (t - at).num_seconds().abs() <= 180).unwrap_or(false))
            .map(|a| a.user.clone());
    }
    Ok(v)
}

#[tauri::command]
pub async fn lockout_source(state: State<'_, AppState>, dn: String) -> R<adcore::insight::LockoutSource> {
    let c = client(&state).await?;
    let r = c.lockout_source(&dn).await?;
    let _ = state.store.audit(&who(&c), "buscar origen del bloqueo", &dn, &format!("{} eventos{}", r.events.len(), r.probable.as_ref().map(|p| format!(", origen probable {p}")).unwrap_or_default()));
    Ok(r)
}

/// Usuarios del ámbito con inicios de sesión erróneos en las últimas `hours` horas, y los bloqueados.
#[tauri::command]
pub async fn bad_logons(state: State<'_, AppState>, hours: Option<i64>) -> R<adcore::insight::BadLogons> {
    client(&state).await?.bad_logons(&cfg(&state).managed_dns(), hours.unwrap_or(24).clamp(1, 24 * 90)).await
}

/// Bloqueos de los últimos `days` días en todo el dominio, con el equipo de origen (eventos 4740 del PDC).
#[tauri::command]
pub async fn lockout_log(state: State<'_, AppState>, days: Option<u32>) -> R<adcore::insight::LockoutLog> {
    Ok(client(&state).await?.lockout_log(None, days.unwrap_or(7).clamp(1, 30)).await)
}

/// Busca los inicios erróneos de un usuario en los equipos donde el historial de sesiones lo ha visto.
#[tauri::command]
pub async fn failures_on_seen(state: State<'_, AppState>, dn: String) -> R<Vec<adcore::insight::HostFailures>> {
    let c = client(&state).await?;
    let seen: Vec<_> = state.store.session_history(None, Some(&dn), 10)?.into_iter().map(|s| (s.computer_dn, s.computer)).collect();
    let r = c.failures_on_hosts(&dn, seen).await?;
    let found: Vec<&str> = r.iter().filter(|h| !h.failures.is_empty()).map(|h| h.name.as_str()).collect();
    let _ = state.store.audit(&who(&c), "buscar fallos en equipos", &dn, &format!("{} equipos, con fallos: {}", r.len(), if found.is_empty() { "ninguno".into() } else { found.join(", ") }));
    Ok(r)
}

#[tauri::command]
pub async fn effective_access(state: State<'_, AppState>, dn: String) -> R<adcore::insight::EffectiveAccess> {
    client(&state).await?.effective_access(&dn).await
}

#[tauri::command]
pub async fn pwd_expiring(state: State<'_, AppState>, days: Option<i64>) -> R<Vec<adcore::insight::Expiring>> {
    client(&state).await?.pwd_expiring(&cfg(&state).managed_dns(), days.unwrap_or(14).clamp(1, 90)).await
}

/// Una parte del resumen de Inicio («locked», «pwd», «u_inactive», «c_inactive», «c_no_laps»).
/// La interfaz pide todas a la vez y pinta cada indicador en cuanto llega.
#[tauri::command]
pub async fn home_part(state: State<'_, AppState>, part: String) -> R<adcore::client::HomePart> {
    let c = client(&state).await?;
    let cf = cfg(&state);
    c.home_part(&part, &cf.managed_dns(), cf.inactive_days).await
}

/// Hoja de entrega en PDF: se guarda en Descargas (o donde se elija) y queda en el registro, sin la contraseña.
#[tauri::command]
pub async fn handover_pdf(app: tauri::AppHandle, state: State<'_, AppState>, dn: String, sheet: export::Handover) -> R<Option<String>> {
    let name: String = format!("Entrega de credenciales - {}", sheet.name).chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    let downloads = if cfg(&state).export_save == "preguntar" { None } else { app.path().download_dir().ok().filter(|d| d.is_dir()) };
    let path = match downloads {
        Some(dir) => free_name(&dir, &name, "pdf"),
        None => {
            let picked = app.dialog().file().add_filter("Documento PDF", &["pdf"]).set_file_name(format!("{name}.pdf")).blocking_save_file();
            let Some(p) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
            p
        }
    };
    let bytes = export::handover(&sheet);
    std::fs::write(&path, bytes)?;
    let user = state.client.read().await.as_ref().map(who).unwrap_or_default();
    let _ = state.store.audit(&user, "hoja de entrega", &dn, &format!("{} → {}", if sheet.password.is_empty() { "sin contraseña" } else { "con contraseña provisional" }, path.display()));
    state.exported.lock().unwrap().push(path.clone());
    Ok(Some(path.display().to_string()))
}

/// Elige una carpeta (para los informes programados). `None` si se cancela.
#[tauri::command]
pub async fn pick_folder(app: tauri::AppHandle) -> R<Option<String>> {
    let picked = tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
        .await
        .map_err(|e| AdError::Export(e.to_string()))?;
    Ok(picked.and_then(|p| p.into_path().ok()).map(|p| p.display().to_string()))
}

/// Informe programado: guarda la tabla en la carpeta indicada, sin preguntar. Devuelve la ruta.
#[tauri::command]
pub async fn export_to_folder(state: State<'_, AppState>, table: ExportTable, format: Format, folder: String, file_name: String) -> R<String> {
    if table.secret {
        return Err(AdError::Export("los informes programados no pueden llevar contraseñas ni claves".into()));
    }
    let dir = PathBuf::from(folder.trim());
    if !dir.is_dir() {
        return Err(AdError::Export(format!("la carpeta {} no existe o no está accesible", dir.display())));
    }
    let ext = match format {
        Format::Csv => "csv",
        Format::Xlsx => "xlsx",
        Format::Pdf => "pdf",
    };
    let safe: String = file_name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    let path = free_name(&dir, &safe, ext);
    let style = cfg(&state).pdf_style;
    let (t2, p2) = (table.clone(), path.clone());
    tauri::async_runtime::spawn_blocking(move || export::export(&t2, format, &p2, &style))
        .await
        .map_err(|e| AdError::Export(e.to_string()))??;
    let user = state.client.read().await.as_ref().map(who).unwrap_or_default();
    let _ = state.store.audit(&user, "informe programado", &table.title, &format!("{ext}, {} filas → {}", table.rows.len(), path.display()));
    state.exported.lock().unwrap().push(path.clone());
    Ok(path.display().to_string())
}

/// Aviso en el escritorio de Windows (centro de notificaciones).
#[tauri::command]
pub async fn win_notify(app: tauri::AppHandle, title: String, body: String) -> R<()> {
    use tauri_plugin_notification::NotificationExt;
    app.notification().builder().title(title).body(body).show().map_err(|e| AdError::Export(format!("no se pudo mostrar el aviso: {e}")))
}

/// `nombre.ext` en `dir`; si ya existe, `nombre (2).ext`, `nombre (3).ext`…
fn free_name(dir: &std::path::Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    (2..10_000).map(|n| dir.join(format!("{stem} ({n}).{ext}"))).find(|p| !p.exists()).unwrap_or(first)
}

/// Solo se abren archivos que esta sesión acaba de exportar.
fn exported_path(state: &AppState, path: &str) -> R<PathBuf> {
    let p = PathBuf::from(path);
    if state.exported.lock().unwrap().iter().any(|x| x == &p) && p.exists() {
        Ok(p)
    } else {
        Err(AdError::Export("ese archivo ya no existe o no lo exportó esta ventana".into()))
    }
}

/// Abre un archivo exportado con su programa (Excel, el visor de PDF…).
#[tauri::command]
pub async fn open_export(state: State<'_, AppState>, path: String) -> R<()> {
    let p = exported_path(&state, &path)?;
    launch(&p, false).map_err(|e| AdError::Export(format!("no se pudo abrir: {e}")))
}

/// Abre la carpeta del archivo exportado con el archivo seleccionado.
#[tauri::command]
pub async fn reveal_export(state: State<'_, AppState>, path: String) -> R<()> {
    let p = exported_path(&state, &path)?;
    launch(&p, true).map_err(|e| AdError::Export(format!("no se pudo abrir la carpeta: {e}")))
}

/// Token de lectura de GitHub para consultar las versiones publicadas (solo si el repositorio es privado).
#[tauri::command]
pub async fn update_token() -> R<Option<String>> {
    adcore::updates::load_token()
}

/// Guarda el token en el Administrador de credenciales de Windows; vacío lo borra.
#[tauri::command]
pub async fn update_token_save(token: String) -> R<()> {
    adcore::updates::save_token(&token)
}

/// Abre en el navegador la página de una versión publicada (y ninguna otra dirección).
#[tauri::command]
pub async fn open_release(url: String) -> R<()> {
    let url = adcore::updates::release_url(&url).ok_or_else(|| AdError::Other("esa dirección no es de las versiones de Consola AD".into()))?;
    launch(std::path::Path::new(&url), false).map_err(|e| AdError::Other(format!("no se pudo abrir el navegador: {e}")))
}

#[cfg(windows)]
fn launch(p: &std::path::Path, reveal: bool) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    let mut c = std::process::Command::new("explorer.exe");
    if reveal {
        c.raw_arg(format!("/select,\"{}\"", p.display()));
    } else {
        c.arg(p);
    }
    c.spawn().map(|_| ())
}

#[cfg(not(windows))]
fn launch(p: &std::path::Path, reveal: bool) -> std::io::Result<()> {
    let target = if reveal { p.parent().unwrap_or(p) } else { p };
    std::process::Command::new("xdg-open").arg(target).spawn().map(|_| ())
}

// ---------------------------------------------------------------------- LAPS

#[tauri::command]
pub async fn laps_list(state: State<'_, AppState>, scope: Scope) -> R<LapsList> {
    let c = client(&state).await?;
    c.laps_list(&scope, &cfg(&state).managed_dns()).await
}

/// Estado LAPS de un equipo; con `reveal` también la contraseña (queda en el registro).
#[tauri::command]
pub async fn laps_get(state: State<'_, AppState>, dn: String, reveal: Option<bool>) -> R<LapsDetail> {
    let c = client(&state).await?;
    let reveal = reveal.unwrap_or(false);
    let d = c.laps_get(&dn, reveal).await?;
    if reveal {
        let detail = match (&d.current, &d.note) {
            (Some(_), _) => format!("{}{}{}", d.kind_label, if d.encrypted { " (cifrada)" } else { "" }, if d.history.is_empty() { String::new() } else { format!(", {} anteriores", d.history.len()) }),
            (None, Some(n)) => format!("sin acceso: {n}"),
            _ => "sin contraseña".into(),
        };
        let _ = state.store.audit(&who(&c), "ver contraseña LAPS", &dn, &detail);
    }
    Ok(d)
}

#[tauri::command]
pub async fn laps_rotate(state: State<'_, AppState>, dn: String) -> R<LapsDetail> {
    let c = client(&state).await?;
    let r = c.laps_rotate(&dn).await;
    let _ = state.store.audit(&who(&c), "forzar cambio LAPS", &dn, &match &r { Ok(d) => d.kind_label.clone(), Err(e) => format!("error: {}", e.friendly()) });
    r
}

// ---------------------------------------------------------------------- BitLocker

#[tauri::command]
pub async fn bitlocker_list(state: State<'_, AppState>, scope: Scope) -> R<BitlockerList> {
    let c = client(&state).await?;
    c.bitlocker_list(&scope, &cfg(&state).managed_dns()).await
}

#[tauri::command]
pub async fn bitlocker_keys_of(state: State<'_, AppState>, dn: String) -> R<Vec<RecoveryKey>> {
    let c = client(&state).await?;
    c.bitlocker_keys_of(&dn, &cfg(&state).managed_dns()).await
}

#[tauri::command]
pub async fn bitlocker_search(state: State<'_, AppState>, text: String, scope: Scope) -> R<Vec<RecoveryKey>> {
    let c = client(&state).await?;
    let r = c.bitlocker_search(&text, &scope, &cfg(&state).managed_dns()).await?;
    let _ = state.store.audit(&who(&c), "buscar clave BitLocker", text.trim(), &format!("{} resultado(s)", r.len()));
    Ok(r)
}

/// Lee una clave de recuperación; queda en el registro.
#[tauri::command]
pub async fn bitlocker_reveal(state: State<'_, AppState>, dn: String) -> R<RecoveryPassword> {
    let c = client(&state).await?;
    let r = c.bitlocker_reveal(&dn).await?;
    let detail = format!("{} · ID {}{}", r.computer, r.key_id, if r.password.is_some() { "" } else { " · sin acceso" });
    let _ = state.store.audit(&who(&c), "ver clave BitLocker", &adcore::decode::parent_dn(&dn), &detail);
    Ok(r)
}

// ---------------------------------------------------------------------- administración

/// Solo se modifica lo que está dentro del ámbito administrado.
fn ensure_in_scope(state: &AppState, dn: &str) -> R<()> {
    if adcore::decode::dn_is_under_any(dn, &cfg(state).managed_dns()) {
        Ok(())
    } else {
        Err(AdError::Denied("el objeto está fuera de tu ámbito: solo lectura".into()))
    }
}

fn audited<T>(state: &AppState, c: &AdClient, action: &str, dn: &str, ok: &str, r: R<T>) -> R<T> {
    audited_undo(state, c, action, dn, ok, r, |_| None)
}

/// Como `audited`, guardando además cómo deshacerlo si salió bien.
fn audited_undo<T>(state: &AppState, c: &AdClient, action: &str, dn: &str, ok: &str, r: R<T>, undo: impl FnOnce(&T) -> Option<serde_json::Value>) -> R<T> {
    let (detail, u) = match &r {
        Ok(v) => (ok.to_string(), undo(v)),
        Err(e) => (format!("error: {}", e.friendly()), None),
    };
    let _ = state.store.audit_undoable(&who(c), action, dn, &detail, u.as_ref());
    r
}

#[tauri::command]
pub async fn admin_unlock(state: State<'_, AppState>, dn: String) -> R<()> {
    ensure_in_scope(&state, &dn)?;
    let c = client(&state).await?;
    let r = c.unlock(&dn).await;
    audited(&state, &c, "desbloquear", &dn, "", r)
}

#[tauri::command]
pub async fn admin_set_enabled(state: State<'_, AppState>, dn: String, enabled: bool) -> R<bool> {
    ensure_in_scope(&state, &dn)?;
    let c = client(&state).await?;
    let r = c.set_enabled(&dn, enabled).await;
    let ok = match &r { Ok(false) => "ya estaba así", _ => "" };
    let undo = serde_json::json!({ "op": "enable", "dn": dn, "enabled": !enabled });
    audited_undo(&state, &c, if enabled { "habilitar" } else { "deshabilitar" }, &dn, ok, r, |changed| changed.then_some(undo))
}

/// Borra un usuario o equipo de tu ámbito. Queda en el registro con su nombre y su OU.
#[tauri::command]
pub async fn admin_delete(state: State<'_, AppState>, dn: String) -> R<()> {
    ensure_in_scope(&state, &dn)?;
    let c = client(&state).await?;
    let r = c.delete_object(&dn).await;
    audited(&state, &c, "borrar", &dn, "", r)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetOut {
    /// Contraseña generada (solo si no la escribió el usuario).
    generated: Option<String>,
}

#[tauri::command]
pub async fn admin_reset_password(
    state: State<'_, AppState>,
    dn: String,
    password: Option<String>,
    must_change: bool,
    unlock: bool,
) -> R<ResetOut> {
    ensure_in_scope(&state, &dn)?;
    let c = client(&state).await?;
    let (pw, generated) = match password.filter(|p| !p.is_empty()) {
        Some(p) => (p, false),
        None => (adcore::admin::generate_password(16), true),
    };
    let r = c.reset_password(&dn, &pw, must_change, unlock).await;
    let ok = format!(
        "{}{}{}",
        if generated { "contraseña generada" } else { "contraseña escrita a mano" },
        if must_change { ", debe cambiarla" } else { "" },
        if unlock { ", desbloqueada" } else { "" }
    );
    audited(&state, &c, "restablecer contraseña", &dn, &ok, r)?;
    Ok(ResetOut { generated: generated.then_some(pw) })
}

/// Restablece la cuenta de un equipo (relación de confianza con el dominio rota).
#[tauri::command]
pub async fn admin_reset_computer(state: State<'_, AppState>, dn: String) -> R<()> {
    ensure_in_scope(&state, &dn)?;
    let c = client(&state).await?;
    let r = c.reset_computer_account(&dn).await;
    audited(&state, &c, "restablecer cuenta de equipo", &dn, "contraseña de máquina inicial; hay que volver a unirlo", r)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedOut {
    dn: String,
    generated: Option<String>,
    warning: Option<String>,
}

#[tauri::command]
pub async fn admin_create_user(state: State<'_, AppState>, user: adcore::admin::NewUser) -> R<CreatedOut> {
    ensure_in_scope(&state, &user.parent)?;
    let c = client(&state).await?;
    let (pw, generated) = match user.password.clone().filter(|p| !p.is_empty()) {
        Some(p) => (p, false),
        None => (adcore::admin::generate_password(16), true),
    };
    let r = c.create_user(&user, &pw).await;
    let target = r.as_ref().map(|(dn, _)| dn.clone()).unwrap_or_else(|_| format!("{} en {}", user.sam, user.parent));
    let ok = match &r {
        Ok((_, Some(w))) => format!("cuenta {} · aviso: {w}", user.sam),
        Ok(_) => format!("cuenta {}{}", user.sam, if user.enabled { "" } else { ", deshabilitada" }),
        Err(_) => String::new(),
    };
    let (dn, warning) = audited(&state, &c, "crear usuario", &target, &ok, r)?;
    Ok(CreatedOut { dn, generated: (generated && warning.is_none()).then_some(pw), warning })
}

#[tauri::command]
pub async fn admin_create_computer(state: State<'_, AppState>, computer: adcore::admin::NewComputer) -> R<CreatedOut> {
    ensure_in_scope(&state, &computer.parent)?;
    let c = client(&state).await?;
    let r = c.create_computer(&computer).await;
    let target = r.as_ref().cloned().unwrap_or_else(|_| format!("{} en {}", computer.name, computer.parent));
    let dn = audited(&state, &c, "crear equipo", &target, "", r)?;
    Ok(CreatedOut { dn, generated: None, warning: None })
}

#[tauri::command]
pub async fn admin_set_field(state: State<'_, AppState>, dn: String, attr: String, value: String) -> R<()> {
    ensure_in_scope(&state, &dn)?;
    let c = client(&state).await?;
    let r = c.set_field(&dn, &attr, &value).await;
    let ok = match &r {
        Ok(before) => format!("{attr}: «{}» → «{}»", before.replace('\n', " / "), value.trim().replace('\n', " / ")),
        Err(_) => attr.clone(),
    };
    let undo = |before: &String| Some(serde_json::json!({ "op": "field", "dn": dn, "attr": attr, "value": before }));
    audited_undo(&state, &c, "editar", &dn, &ok, r, undo).map(|_| ())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedOut {
    dn: String,
    from: String,
}

/// Mueve un objeto a otra OU. Origen y destino tienen que estar dentro del ámbito.
#[tauri::command]
pub async fn admin_move(state: State<'_, AppState>, dn: String, target: String) -> R<MovedOut> {
    ensure_in_scope(&state, &dn)?;
    if !adcore::decode::dn_is_under_any(&target, &cfg(&state).managed_dns()) {
        return Err(AdError::Denied("la OU de destino está fuera de tu ámbito".into()));
    }
    let c = client(&state).await?;
    let from = adcore::decode::parent_dn(&dn);
    let r = c.move_object(&dn, &target).await;
    let ok = format!("de {from} a {target}");
    let new_dn = audited_undo(&state, &c, "mover", &dn, &ok, r, |nd: &String| Some(serde_json::json!({ "op": "move", "dn": nd, "target": from })))?;
    Ok(MovedOut { dn: new_dn, from })
}

/// Añade o quita un miembro de un grupo del ámbito. Devuelve si ha cambiado algo.
#[tauri::command]
pub async fn admin_group_member(state: State<'_, AppState>, group: String, member: String, add: bool) -> R<bool> {
    ensure_in_scope(&state, &group)?;
    let c = client(&state).await?;
    let r = c.set_membership(&group, &member, add).await;
    let ok = match &r {
        Ok(false) => format!("{member} · {}", if add { "ya era miembro" } else { "no era miembro" }),
        _ => member.clone(),
    };
    let undo = serde_json::json!({ "op": "group", "group": group, "member": member, "add": !add });
    audited_undo(&state, &c, if add { "añadir a grupo" } else { "quitar de grupo" }, &group, &ok, r, |changed| changed.then_some(undo))
}

/// Deshace un cambio del registro haciendo lo contrario. Solo cambios de esta consola y dentro del ámbito.
#[tauri::command]
pub async fn audit_undo(state: State<'_, AppState>, id: i64) -> R<()> {
    let e = state.store.audit_get(id)?.ok_or_else(|| AdError::Query("esa línea del registro ya no existe".into()))?;
    if e.undone {
        return Err(AdError::Query("ese cambio ya se deshizo".into()));
    }
    let u = e.undo.ok_or_else(|| AdError::Query("esta acción no se puede deshacer automáticamente".into()))?;
    let s = |k: &str| u.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let b = |k: &str| u.get(k).and_then(|v| v.as_bool()).unwrap_or(false);
    let c = client(&state).await?;
    let note = format!("deshace #{id}");
    match s("op").as_str() {
        "field" => {
            ensure_in_scope(&state, &s("dn"))?;
            let r = c.set_field(&s("dn"), &s("attr"), &s("value")).await;
            audited(&state, &c, "deshacer: editar", &s("dn"), &format!("{note} · {} vuelve a «{}»", s("attr"), s("value")), r)?;
        }
        "enable" => {
            ensure_in_scope(&state, &s("dn"))?;
            let r = c.set_enabled(&s("dn"), b("enabled")).await;
            audited(&state, &c, if b("enabled") { "deshacer: habilitar" } else { "deshacer: deshabilitar" }, &s("dn"), &note, r)?;
        }
        "group" => {
            ensure_in_scope(&state, &s("group"))?;
            let r = c.set_membership(&s("group"), &s("member"), b("add")).await;
            audited(&state, &c, if b("add") { "deshacer: añadir a grupo" } else { "deshacer: quitar de grupo" }, &s("group"), &format!("{note} · {}", s("member")), r)?;
        }
        "move" => {
            ensure_in_scope(&state, &s("dn"))?;
            if !adcore::decode::dn_is_under_any(&s("target"), &cfg(&state).managed_dns()) {
                return Err(AdError::Denied("la OU de origen está fuera de tu ámbito".into()));
            }
            let r = c.move_object(&s("dn"), &s("target")).await;
            audited(&state, &c, "deshacer: mover", &s("dn"), &format!("{note} · vuelve a {}", s("target")), r)?;
        }
        op => return Err(AdError::Query(format!("no sé deshacer «{op}»"))),
    }
    state.store.audit_mark_undone(id)?;
    Ok(())
}

// ---------------------------------------------------------------------- sesiones

#[tauri::command]
pub async fn sessions_of_computer(state: State<'_, AppState>, dn: String) -> R<HostSessions> {
    let c = client(&state).await?;
    let r = c.sessions_of_computer(&dn).await?;
    let _ = state.store.record_sessions(std::slice::from_ref(&r));
    Ok(r)
}

/// Historial de sesiones guardado en este equipo. Filtra por equipo o por usuario si se indican.
#[tauri::command]
pub async fn session_history(state: State<'_, AppState>, computer: Option<String>, user: Option<String>) -> R<Vec<adcore::store::SessionSeen>> {
    Ok(state.store.session_history(computer.as_deref(), user.as_deref(), 5000)?)
}

/// Borra el historial de sesiones (todo, o lo no visto en los últimos `older_than_days` días).
#[tauri::command]
pub async fn session_history_clear(state: State<'_, AppState>, older_than_days: Option<i64>) -> R<usize> {
    let before = older_than_days.map(|d| (chrono::Utc::now() - chrono::Duration::days(d)).to_rfc3339());
    let n = state.store.clear_session_history(before.as_deref())?;
    Ok(n)
}

/// Recorre los equipos del ámbito. Avisa del progreso con el evento `sessions-progress` ([hechos, total]).
#[tauri::command]
pub async fn sessions_scan(app: tauri::AppHandle, state: State<'_, AppState>, scope: Scope) -> R<Vec<HostSessions>> {
    let c = client(&state).await?;
    let r = c
        .sessions_scan(&scope, &cfg(&state).managed_dns(), Some(fresh_cancel(&state)), move |done, total| {
            let _ = app.emit("sessions-progress", (done, total));
        })
        .await?;
    let ok = r.iter().filter(|h| h.error.is_none()).count();
    let _ = state.store.record_sessions(&r);
    let _ = state.store.audit(&who(&c), "consultar sesiones", &format!("{} equipos", r.len()), &format!("{ok} respondieron"));
    Ok(r)
}

// ---------------------------------------------------------------------- salud

#[tauri::command]
pub async fn ou_health(state: State<'_, AppState>, scope: Scope) -> R<HealthReport> {
    let c = client(&state).await?;
    c.ou_health(&scope, &cfg(&state).managed_dns(), &ctx(&state)).await
}

// -------------------------------------------------------------- acciones masivas

/// Pide un CSV y lo lee (UTF-8 o ANSI de Excel; separador ; , o tabulador).
#[tauri::command]
pub async fn bulk_open_csv(app: tauri::AppHandle) -> R<Option<CsvTable>> {
    let picked = app.dialog().file().add_filter("CSV o texto", &["csv", "txt"]).blocking_pick_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    let bytes = std::fs::read(&path).map_err(|e| AdError::Export(format!("no se pudo leer {}: {e}", path.display())))?;
    let mut t = bulk::parse_csv(&bytes)?;
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    t.info = format!("{name} · {}", t.info);
    Ok(Some(t))
}

/// Lee un CSV pegado como texto.
#[tauri::command]
pub fn bulk_parse_text(text: String) -> R<CsvTable> {
    bulk::parse_csv(text.as_bytes())
}

/// Comprueba cada línea sin tocar nada.
#[tauri::command]
pub async fn bulk_preview(state: State<'_, AppState>, table: CsvTable, plan: bulk::Plan) -> R<Vec<bulk::LineResult>> {
    let c = client(&state).await?;
    bulk::process(&c, &table, &plan, &cfg(&state).managed_dns(), false, None, |_, _| {}).await
}

/// Aplica la acción. Avisa del progreso con `bulk-progress` ([hechas, total]) y deja cada línea en el registro.
#[tauri::command]
pub async fn bulk_run(app: tauri::AppHandle, state: State<'_, AppState>, table: CsvTable, plan: bulk::Plan) -> R<Vec<bulk::LineResult>> {
    let c = client(&state).await?;
    let cancel = fresh_cancel(&state);
    let r = bulk::process(&c, &table, &plan, &cfg(&state).managed_dns(), true, Some(&cancel), move |done, total| {
        let _ = app.emit("bulk-progress", (done, total));
    })
    .await?;
    let user = who(&c);
    let action = format!("masiva: {}", plan.action.label());
    for l in r.iter().filter(|l| l.status != "skip") {
        let target = l.dn.clone().unwrap_or_else(|| l.id.clone());
        let detail = if l.status == "ok" { format!("línea {}: hecho", l.line) } else { format!("línea {}: error: {}", l.line, l.message) };
        let _ = state.store.audit(&user, &action, &target, &detail);
    }
    let ok = r.iter().filter(|l| l.status == "ok").count();
    let err = r.iter().filter(|l| l.status == "error").count();
    let _ = state.store.audit(&user, &action, &format!("{} líneas", r.len()), &format!("{ok} hechas, {err} con error"));
    Ok(r)
}
