//! Almacenamiento local (SQLite): consultas guardadas y registro de auditoría.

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub id: i64,
    pub ts: String,
    pub user: String,
    pub action: String,
    pub target: String,
    pub detail: String,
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
             CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);",
        )?;
        Ok(Self { db: Mutex::new(db) })
    }

    pub fn open_memory() -> Result<Self> {
        let s = Self { db: Mutex::new(Connection::open_in_memory()?) };
        s.db.lock().unwrap().execute_batch(
            "CREATE TABLE saved_queries(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, spec TEXT NOT NULL, created TEXT NOT NULL);
             CREATE TABLE audit(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, user TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL);",
        )?;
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
        self.db.lock().unwrap().execute(
            "INSERT INTO audit(ts, user, action, target, detail) VALUES(?1, ?2, ?3, ?4, ?5)",
            params![Utc::now().to_rfc3339(), user, action, target, detail],
        )?;
        Ok(())
    }

    pub fn audit_list(&self, limit: i64) -> Result<Vec<AuditEntry>> {
        let db = self.db.lock().unwrap();
        let mut st = db.prepare("SELECT id, ts, user, action, target, detail FROM audit ORDER BY id DESC LIMIT ?1")?;
        let rows = st.query_map([limit], |r| {
            Ok(AuditEntry { id: r.get(0)?, ts: r.get(1)?, user: r.get(2)?, action: r.get(3)?, target: r.get(4)?, detail: r.get(5)? })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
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
    }
}
