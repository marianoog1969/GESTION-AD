use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// Tipos de objeto que maneja la consola.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ObjectKind {
    User,
    Computer,
    Group,
    Contact,
    Ou,
    Any,
}

impl ObjectKind {
    /// Filtro LDAP que selecciona este tipo de objeto.
    pub fn base_filter(self) -> &'static str {
        match self {
            ObjectKind::User => "(&(objectCategory=person)(objectClass=user))",
            ObjectKind::Computer => "(objectCategory=computer)",
            ObjectKind::Group => "(objectCategory=group)",
            ObjectKind::Contact => "(&(objectCategory=person)(objectClass=contact))",
            ObjectKind::Ou => "(objectCategory=organizationalUnit)",
            ObjectKind::Any => "(|(&(objectCategory=person)(objectClass=user))(objectCategory=computer)(objectCategory=group)(objectCategory=organizationalUnit))",
        }
    }

    /// Deduce el tipo a partir de objectClass.
    pub fn from_classes(classes: &[String]) -> Self {
        let has = |c: &str| classes.iter().any(|x| x.eq_ignore_ascii_case(c));
        if has("computer") {
            ObjectKind::Computer
        } else if has("user") {
            ObjectKind::User
        } else if has("group") {
            ObjectKind::Group
        } else if has("organizationalUnit") {
            ObjectKind::Ou
        } else if has("contact") {
            ObjectKind::Contact
        } else {
            ObjectKind::Any
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            ObjectKind::User => "user",
            ObjectKind::Computer => "computer",
            ObjectKind::Group => "group",
            ObjectKind::Contact => "contact",
            ObjectKind::Ou => "ou",
            ObjectKind::Any => "any",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ObjectKind::User => "Usuario",
            ObjectKind::Computer => "Equipo",
            ObjectKind::Group => "Grupo",
            ObjectKind::Contact => "Contacto",
            ObjectKind::Ou => "Unidad organizativa",
            ObjectKind::Any => "Objeto",
        }
    }
}

/// Entrada LDAP con nombres de atributo en minúsculas.
#[derive(Debug, Clone, Default)]
pub struct Entry {
    pub dn: String,
    pub attrs: HashMap<String, Vec<String>>,
    pub bin: HashMap<String, Vec<Vec<u8>>>,
}

impl Entry {
    pub fn from_ldap(e: ldap3::SearchEntry) -> Self {
        Self {
            dn: e.dn,
            attrs: e.attrs.into_iter().map(|(k, v)| (normalize_attr(&k), v)).collect(),
            bin: e.bin_attrs.into_iter().map(|(k, v)| (normalize_attr(&k), v)).collect(),
        }
    }

    pub fn first(&self, attr: &str) -> Option<&str> {
        self.attrs
            .get(&attr.to_ascii_lowercase())
            .and_then(|v| v.first())
            .map(String::as_str)
            .filter(|s| !s.is_empty())
    }

    pub fn all(&self, attr: &str) -> &[String] {
        self.attrs.get(&attr.to_ascii_lowercase()).map(Vec::as_slice).unwrap_or(&[])
    }

    pub fn bin_first(&self, attr: &str) -> Option<&[u8]> {
        self.bin.get(&attr.to_ascii_lowercase()).and_then(|v| v.first()).map(Vec::as_slice)
    }

    pub fn int(&self, attr: &str) -> Option<i64> {
        self.first(attr).and_then(|s| s.trim().parse().ok())
    }

    /// Valores de un atributo multivalor, incluido el formato por rangos de AD (`member;range=0-1499`).
    pub fn ranged(&self, attr: &str) -> (Vec<String>, bool) {
        let a = attr.to_ascii_lowercase();
        if let Some(v) = self.attrs.get(&a) {
            return (v.clone(), false);
        }
        for (k, v) in &self.attrs {
            if k.starts_with(&format!("{a};range=")) {
                return (v.clone(), !k.ends_with('*'));
            }
        }
        (Vec::new(), false)
    }

    pub fn kind(&self) -> ObjectKind {
        ObjectKind::from_classes(self.all("objectClass"))
    }
}

fn normalize_attr(k: &str) -> String {
    k.to_ascii_lowercase()
}

/// Celda ya formateada para la tabla y las exportaciones.
#[derive(Debug, Clone, Serialize, Default)]
pub struct Cell {
    /// Texto visible.
    pub t: String,
    /// Clave de ordenación (fechas ISO, números con ceros).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub k: Option<String>,
    /// Tono para chips: ok, warn, bad, neu.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<&'static str>,
}

impl Cell {
    pub fn text(t: impl Into<String>) -> Self {
        Self { t: t.into(), ..Default::default() }
    }
    pub fn empty() -> Self {
        Self::default()
    }
    pub fn keyed(t: impl Into<String>, k: impl Into<String>) -> Self {
        Self { t: t.into(), k: Some(k.into()), tone: None }
    }
    pub fn chip(t: impl Into<String>, tone: &'static str) -> Self {
        Self { t: t.into(), k: None, tone: Some(tone) }
    }
}
