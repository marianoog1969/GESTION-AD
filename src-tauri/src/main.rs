// Sin consola negra detrás de la ventana en Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use std::sync::Mutex;

use adcore::config::{self, AppConfig};
use adcore::store::Store;
use tokio::sync::RwLock;

pub struct AppState {
    /// Cancelación de la operación larga en curso (una a la vez).
    pub cancel: adcore::Cancel,
    pub cfg: Mutex<AppConfig>,
    pub client: RwLock<Option<adcore::AdClient>>,
    pub store: Store,
    /// Archivos exportados en esta sesión: los únicos que «Abrir» y «Abrir carpeta» aceptan.
    pub exported: Mutex<Vec<std::path::PathBuf>>,
}

fn main() {
    let cfg = AppConfig::load().unwrap_or_default();
    let db = config::data_dir().expect("carpeta de datos").join("consola-ad.db");
    let store = Store::open(&db).expect("no se pudo abrir la base de datos local");

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(AppState { cfg: Mutex::new(cfg), client: RwLock::new(None), store, cancel: Default::default(), exported: Default::default() })
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::connect,
            commands::update_settings,
            commands::list_ous,
            commands::check_ou,
            commands::set_managed_ou,
            commands::forget_ou,
            commands::add_extra_ou,
            commands::remove_extra_ou,
            commands::catalog,
            commands::predefined,
            commands::run_query,
            commands::cached_query,
            commands::cache_info,
            commands::cache_clear,
            commands::real_last_logon_bulk,
            commands::cancel_running,
            commands::admin_reset_computer,
            commands::session_history,
            commands::session_history_clear,
            commands::global_search,
            commands::get_object,
            commands::real_last_logon,
            commands::saved_list,
            commands::saved_save,
            commands::saved_delete,
            commands::audit_list,
            commands::audit_undo,
            commands::export_table,
            commands::export_to_folder,
            commands::pick_folder,
            commands::win_notify,
            commands::recent_changes,
            commands::lockout_source,
            commands::bad_logons,
            commands::lockout_log,
            commands::failures_on_seen,
            commands::effective_access,
            commands::pwd_expiring,
            commands::home_part,
            commands::handover_pdf,
            commands::open_export,
            commands::reveal_export,
            commands::update_token,
            commands::update_token_save,
            commands::open_release,
            commands::laps_list,
            commands::laps_get,
            commands::laps_rotate,
            commands::bitlocker_list,
            commands::bitlocker_keys_of,
            commands::bitlocker_search,
            commands::bitlocker_reveal,
            commands::admin_unlock,
            commands::admin_set_enabled,
            commands::admin_delete,
            commands::admin_reset_password,
            commands::admin_set_field,
            commands::admin_move,
            commands::admin_group_member,
            commands::admin_create_user,
            commands::admin_create_computer,
            commands::sessions_of_computer,
            commands::sessions_scan,
            commands::bulk_open_csv,
            commands::bulk_parse_text,
            commands::bulk_preview,
            commands::bulk_run,
            commands::ou_health,
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Consola AD");
}
