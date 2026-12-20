//! Almacenamiento local (SQLite): consultas guardadas, registro de auditoría e historial de sesiones.

use std::path::Path;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::query::QuerySpec;

pub struct Store {
    db: Mutex<Connection>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedQuery {
    pub id: i64,
    pub name: String,
    pub spec: QuerySpec,
    pub created: String,
}

/// Quién se ha visto con sesión en qué equipo (cada vez que la consola consulta sesiones).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSeen {
    pub computer_dn: String,
    pub computer: String,
    pub account: String,
    pub user_dn: Option<String>,
    pub user_name: Option<String>,
    pub first_seen: String,
    pub last_seen: String,
    pub times: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub id: i64,
    pub ts: String,
    pub user: String,
    pub action: String,
    pub target: String,
    pub detail: String,
    /// Cómo deshacerlo (si se puede): `{"op":"field"|"enable"|"group"|"move", ...}`.
    pub undo: Option<serde_json::Value>,
    pub undone: bool,
}

/// Columnas añadidas después de la primera versión: se crean si faltan.
fn migrate(db: &Connection) {
    let _ = db.execute_batch(
        "CREATE TABLE IF NOT EXISTS query_cache(key TEXT PRIMARY KEY, ts TEXT NOT NULL, data TEXT NOT NULL);",
    );
    let _ = db.execute("ALTER TABLE audit ADD COLUMN undo TEXT", []);
    let _ = db.execute("ALTER TABLE audit ADD COLUMN undone INTEGER NOT NULL DEFAULT 0", []);
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path)?;
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS saved_queries(
                id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, spec TEXT NOT NULL, created TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS audit(
                id INTEGER PRIMARY KEY, ts TEXT NOT NULL, user TEXT NOT NULL, action TEXT NOT NULL,
                target TEXT NOT NULL, detail TEXT NOT NULL);
             CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);
             CREATE TABLE IF NOT EXISTS session_history(
                computer_dn TEXT NOT NULL, computer TEXT NOT NULL, account TEXT NOT NULL, user_dn TEXT, user_name TEXT,
                first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, times INTEGER NOT NULL DEFAULT 1,
                PRIMARY KEY(computer_dn, account));
             CREATE INDEX IF NOT EXISTS sh_last ON session_history(last_seen);",
        )?;
        migrate(&db);
        Ok(Self { db: Mutex::new(db) })
    }

    pub fn open_memory() -> Result<Self> {
        let s = Self { db: Mutex::new(Connection::open_in_memory()?) };
        s.db.lock().unwrap().execute_batch(
            "CREATE TABLE saved_queries(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, spec TEXT NOT NULL, created TEXT NOT NULL);
             CREATE TABLE audit(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, user TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS session_history(
                computer_dn TEXT NOT NULL, computer TEXT NOT NULL, account TEXT NOT NULL, user_dn TEXT, user_name TEXT,
                first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, times INTEGER NOT NULL DEFAULT 1,
                PRIMARY KEY(computer_dn, account));
             CREATE INDEX IF NOT EXISTS sh_last ON session_history(last_seen);",
        )?;
        migrate(&s.db.lock().unwrap());
        Ok(s)
    }

    /// Guarda (o reemplaza, si el nombre ya existe) una consulta.
    pub fn save_query(&self, name: &str, spec: &QuerySpec) -> Result<i64> {
        let db = self.db.lock().unwrap();
        db.execute(
            "INSERT INTO saved_queries(name, spec, created) VALUES(?1, ?2, ?3)
             ON CONFLICT(name) DO UPDATE SET spec = excluded.spec",
            params![name.trim(), serde_json::to_string(spec).unwrap(), Utc::now().to_rfc3339()],
        )?;
        Ok(db.query_row("SELECT id FROM saved_queries WHERE name = ?1", [name.trim()], |r| r.get(0))?)
    }

    pub fn list_queries(&self) -> Result<Vec<SavedQuery>> {
        let db = self.db.lock().unwrap();
        let mut st = db.prepare("SELECT id, name, spec, created FROM saved_queries ORDER BY name COLLATE NOCASE")?;
        let rows = st.query_map([], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, name, spec, created) = row?;
            if let Ok(spec) = serde_json::from_str(&spec) {
                out.push(SavedQuery { id, name, spec, created });
            }
        }
        Ok(out)
    }

    pub fn delete_query(&self, id: i64) -> Result<()> {
        self.db.lock().unwrap().execute("DELETE FROM saved_queries WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Añade una línea al registro de auditoría.
    pub fn audit(&self, user: &str, action: &str, target: &str, detail: &str) -> Result<()> {
        self.audit_undoable(user, action, target, detail, None).map(|_| ())
    }

    /// Añade una línea con lo necesario para deshacerla desde el Registro. Devuelve su número.
    pub fn audit_undoable(&self, user: &str, action: &str, target: &str, detail: &str, undo: Option<&serde_json::Value>) -> Result<i64> {
        let db = self.db.lock().unwrap();
        db.execute(
            "INSERT INTO audit(ts, user, action, target, detail, undo) VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
            params![Utc::now().to_rfc3339(), user, action, target, detail, undo.map(|u| u.to_string())],
        )?;
        Ok(db.last_insert_rowid())
    }

    pub fn audit_get(&self, id: i64) -> Result<Option<AuditEntry>> {
        let db = self.db.lock().unwrap();
        let mut st = db.prepare("SELECT id, ts, user, action, target, detail, undo, undone FROM audit WHERE id = ?1")?;
        let mut rows = st.query_map([id], audit_row)?;
        Ok(rows.next().transpose()?)
    }

    /// Marca una línea como deshecha (ya no se ofrece deshacerla).
    pub fn audit_mark_undone(&self, id: i64) -> Result<()> {
        self.db.lock().unwrap().execute("UPDATE audit SET undone = 1 WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Guarda las sesiones vistas en una consulta: alta la primera vez, después actualiza la última y suma una.
    pub fn record_sessions(&self, hosts: &[crate::sessions::HostSessions]) -> Result<usize> {
        let now = Utc::now().to_rfc3339();
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        let mut n = 0;
        {
            let mut st = tx.prepare(
                "INSERT INTO session_history(computer_dn, computer, account, user_dn, user_name, first_seen, last_seen, times)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?6, 1)
                 ON CONFLICT(computer_dn, account) DO UPDATE SET last_seen = excluded.last_seen, times = times + 1,
                   computer = excluded.computer, user_dn = COALESCE(excluded.user_dn, user_dn), user_name = COALESCE(excluded.user_name, user_name)",
            )?;
            for h in hosts.iter().filter(|h| h.error.is_none()) {
                for u in &h.users {
                    st.execute(params![h.dn.to_lowercase(), h.name, u.account.to_lowercase(), u.dn, u.name, now])?;
                    n += 1;
                }
            }
        }
        tx.commit()?;
        Ok(n)
    }

    /// Historial de sesiones, lo más reciente primero. `computer_dn` o `user_dn` filtran; sin ninguno, todo.
    pub fn session_history(&self, computer_dn: Option<&str>, user_dn: Option<&str>, limit: i64) -> Result<Vec<SessionSeen>> {
        let db = self.db.lock().unwrap();
        let mut st = db.prepare(
            "SELECT computer_dn, computer, account, user_dn, user_name, first_seen, last_seen, times FROM session_history
             WHERE (?1 IS NULL OR computer_dn = lower(?1)) AND (?2 IS NULL OR lower(user_dn) = lower(?2))
             ORDER BY last_seen DESC LIMIT ?3",
        )?;
        let rows = st.query_map(params![computer_dn, user_dn, limit], |r| {
            Ok(SessionSeen {
                computer_dn: r.get(0)?, computer: r.get(1)?, account: r.get(2)?, user_dn: r.get(3)?, user_name: r.get(4)?,
                first_seen: r.get(5)?, last_seen: r.get(6)?, times: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Borra el historial de sesiones (todo o lo visto por última vez antes de `before`, RFC 3339).
    pub fn clear_session_history(&self, before: Option<&str>) -> Result<usize> {
        let db = self.db.lock().unwrap();
        Ok(db.execute("DELETE FROM session_history WHERE ?1 IS NULL OR last_seen < ?1", params![before])?)
    }

    /// Guarda el resultado de una consulta en la copia local. Se conservan las 200 más recientes.
    pub fn cache_put(&self, key: &str, data: &str) -> Result<()> {
        let db = self.db.lock().unwrap();
        db.execute(
            "INSERT INTO query_cache(key, ts, data) VALUES(?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET ts = excluded.ts, data = excluded.data",
            params![key, Utc::now().to_rfc3339(), data],
        )?;
        db.execute("DELETE FROM query_cache WHERE key NOT IN (SELECT key FROM query_cache ORDER BY ts DESC LIMIT 200)", [])?;
        Ok(())
    }

    /// Resultado guardado y cuándo se guardó.
    pub fn cache_get(&self, key: &str) -> Result<Option<(String, String)>> {
        let db = self.db.lock().unwrap();
        let mut st = db.prepare("SELECT ts, data FROM query_cache WHERE key = ?1")?;
        let mut rows = st.query_map([key], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.next().transpose()?)
    }

    /// Número de consultas guardadas y bytes que ocupan.
    pub fn cache_info(&self) -> Result<(i64, i64)> {
        let db = self.db.lock().unwrap();
        Ok(db.query_row("SELECT COUNT(*), COALESCE(SUM(LENGTH(data)), 0) FROM query_cache", [], |r| Ok((r.get(0)?, r.get(1)?)))?)
    }

    pub fn cache_clear(&self) -> Result<()> {
        self.db.lock().unwrap().execute("DELETE FROM query_cache", [])?;
        Ok(())
    }

    pub fn audit_list(&self, limit: i64) -> Result<Vec<AuditEntry>> {
        let db = self.db.lock().unwrap();
        let mut st = db.prepare("SELECT id, ts, user, action, target, detail, undo, undone FROM audit ORDER BY id DESC LIMIT ?1")?;
        let rows = st.query_map([limit], audit_row)?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
}

fn audit_row(r: &rusqlite::Row) -> rusqlite::Result<AuditEntry> {
    let undo: Option<String> = r.get(6)?;
    Ok(AuditEntry {
        id: r.get(0)?, ts: r.get(1)?, user: r.get(2)?, action: r.get(3)?, target: r.get(4)?, detail: r.get(5)?,
        undo: undo.and_then(|u| serde_json::from_str(&u).ok()),
        undone: r.get::<_, i64>(7)? != 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ObjectKind;

    #[test]
    fn queries_and_audit() {
        let s = Store::open_memory().unwrap();
        let id = s.save_query("Mis bloqueados", &QuerySpec::new(ObjectKind::User)).unwrap();
        let id2 = s.save_query("Mis bloqueados", &QuerySpec::new(ObjectKind::Computer)).unwrap();
        assert_eq!(id, id2);
        let l = s.list_queries().unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].spec.kind, ObjectKind::Computer);
        s.delete_query(id).unwrap();
        assert!(s.list_queries().unwrap().is_empty());
        s.audit("CORP\\yo", "exportar", "Usuarios", "csv, 10 filas").unwrap();
        assert_eq!(s.audit_list(10).unwrap()[0].action, "exportar");
        let u = serde_json::json!({"op": "enable", "dn": "CN=x", "enabled": true});
        let id = s.audit_undoable("CORP\\yo", "deshabilitar", "CN=x", "", Some(&u)).unwrap();
        let e = s.audit_get(id).unwrap().unwrap();
        assert_eq!(e.undo.unwrap()["op"], "enable");
        assert!(!e.undone);
        s.audit_mark_undone(id).unwrap();
        assert!(s.audit_get(id).unwrap().unwrap().undone);
    }

    #[test]
    fn query_cache() {
        let s = Store::open_memory().unwrap();
        assert!(s.cache_get("k").unwrap().is_none());
        s.cache_put("k", "{\"rows\":[]}").unwrap();
        s.cache_put("k", "{\"rows\":[1]}").unwrap();
        assert_eq!(s.cache_get("k").unwrap().unwrap().1, "{\"rows\":[1]}");
        assert_eq!(s.cache_info().unwrap().0, 1);
        s.cache_clear().unwrap();
        assert_eq!(s.cache_info().unwrap(), (0, 0));
    }

    #[test]
    fn session_history() {
        use crate::sessions::{HostSessions, SessionUser};
        let s = Store::open_memory().unwrap();
        let host = |users: Vec<&str>| HostSessions {
            dn: "CN=PC01,OU=Equipos,DC=corp,DC=local".into(), name: "PC01".into(), host: "pc01.corp.local".into(),
            users: users.into_iter().map(|a| SessionUser { account: a.into(), dn: Some(format!("CN={a},DC=corp,DC=local")), name: Some(a.into()) }).collect(),
            error: None, ms: 5,
        };
        assert_eq!(s.record_sessions(&[host(vec!["CORP\\ana", "CORP\\luis"])]).unwrap(), 2);
        s.record_sessions(&[host(vec!["CORP\\Ana"])]).unwrap();
        let all = s.session_history(None, None, 100).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all.iter().find(|x| x.account == "corp\\ana").unwrap().times, 2);
        assert_eq!(s.session_history(Some("cn=pc01,ou=equipos,dc=corp,dc=local"), None, 10).unwrap().len(), 2);
        assert_eq!(s.session_history(None, Some("CN=CORP\\luis,DC=corp,DC=local"), 10).unwrap().len(), 1);
        assert_eq!(s.clear_session_history(None).unwrap(), 2);
    }
}
