//! Consultas rápidas que vienen de serie.

use serde::Serialize;

use crate::filter::{Condition, Op};
use crate::model::ObjectKind;
use crate::query::{PostFilter, QuerySpec};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Predefined {
    pub id: &'static str,
    pub label: &'static str,
    pub kind: ObjectKind,
    pub spec: QuerySpec,
}

fn cond(field: &str, op: Op, value: impl Into<String>) -> Condition {
    Condition { field: field.into(), op, value: value.into() }
}

fn q(kind: ObjectKind, conditions: Vec<Condition>, post: Option<PostFilter>, columns: &[&str]) -> QuerySpec {
    QuerySpec {
        conditions,
        post,
        columns: columns.iter().map(|s| s.to_string()).collect(),
        ..QuerySpec::new(kind)
    }
}

/// Lista de consultas predefinidas. `inactive_days` viene de los ajustes.
pub fn all(inactive_days: i64) -> Vec<Predefined> {
    use ObjectKind::{Computer as C, Group as G, User as U};
    let d = inactive_days.to_string();
    let p = |id, label, kind, spec| Predefined { id, label, kind, spec };
    vec![
        p("u_todos", "Todos", U, q(U, vec![], None, &[])),
        p("u_bloqueados", "Bloqueados", U, q(U, vec![], Some(PostFilter::LockedNow), &["nombre", "cuenta", "departamento", "estado", "bloqueo", "fallos", "ou"])),
        p("u_deshabilitados", "Deshabilitados", U, q(U, vec![cond("deshabilitada", Op::IsTrue, "")], None, &[])),
        p("u_pwd_no_caduca", "Contraseña no caduca", U, q(U, vec![cond("pwd_no_caduca", Op::IsTrue, ""), cond("deshabilitada", Op::IsFalse, "")], None, &[])),
        p("u_pwd_caducada", "Contraseña caducada", U, q(U, vec![cond("deshabilitada", Op::IsFalse, "")], Some(PostFilter::PasswordExpired), &["nombre", "cuenta", "departamento", "pwd_cambiada", "pwd_caduca", "ou"])),
        p("u_inactivos", "Inactivos", U, q(U, vec![cond("ultimo_inicio", Op::OlderThan, d.clone()), cond("deshabilitada", Op::IsFalse, "")], None, &[])),
        p("u_nunca", "Nunca iniciaron sesión", U, q(U, vec![cond("ultimo_inicio", Op::Absent, "")], None, &["nombre", "cuenta", "departamento", "estado", "creado", "ou"])),
        p("u_nuevos", "Creados últimos 30 días", U, q(U, vec![cond("creado", Op::NewerThan, "30")], None, &["nombre", "cuenta", "departamento", "estado", "creado", "ou"])),
        p("u_pwd_antigua", "Contraseña sin cambiar", U, q(U, vec![cond("pwd_cambiada", Op::OlderThan, d.clone()), cond("deshabilitada", Op::IsFalse, "")], None, &["nombre", "cuenta", "departamento", "estado", "pwd_cambiada", "pwd_edad", "ou"])),
        p("u_recientes", "Inicio en últimos 7 días", U, q(U, vec![cond("ultimo_inicio", Op::NewerThan, "7")], None, &["nombre", "cuenta", "departamento", "estado", "ultimo_inicio", "ou"])),
        p("u_caduca_pronto", "Cuenta caduca en 30 días", U, q(U, vec![], Some(PostFilter::AccountExpiringSoon), &["nombre", "cuenta", "departamento", "estado", "cuenta_caduca", "ou"])),
        p("u_cuenta_caducada", "Cuenta caducada", U, q(U, vec![], Some(PostFilter::AccountExpired), &["nombre", "cuenta", "departamento", "estado", "cuenta_caduca", "ou"])),
        p("u_datos_incompletos", "Sin departamento, cargo o teléfono", U, QuerySpec {
            match_all: false,
            ..q(U, vec![cond("departamento", Op::Absent, ""), cond("cargo", Op::Absent, ""), cond("telefono", Op::Absent, "")], None, &["nombre", "cuenta", "departamento", "cargo", "telefono", "estado", "ou"])
        }),
        p("u_privilegiados", "Privilegiados (adminCount)", U, q(U, vec![], Some(PostFilter::Privileged), &["nombre", "cuenta", "estado", "grupos", "ultimo_inicio", "ou"])),
        p("u_debe_cambiar", "Debe cambiar la contraseña", U, q(U, vec![], Some(PostFilter::MustChangePassword), &["nombre", "cuenta", "departamento", "estado", "pwd_cambiada", "ou"])),
        p("u_sin_grupos", "Solo en Domain Users", U, q(U, vec![], Some(PostFilter::OnlyPrimaryGroup), &["nombre", "cuenta", "departamento", "estado", "grupos", "ou"])),
        p("u_cuenta_caduca", "Cuenta con caducidad", U, q(U, vec![cond("cuenta_caduca", Op::Present, "")], None, &["nombre", "cuenta", "departamento", "estado", "cuenta_caduca", "ou"])),
        p("u_con_correo", "Con correo", U, q(U, vec![cond("correo", Op::Present, "")], None, &["nombre", "cuenta", "correo", "departamento", "estado", "ou"])),
        p("u_sin_correo", "Sin correo", U, q(U, vec![cond("correo", Op::Absent, "")], None, &["nombre", "cuenta", "correo", "departamento", "estado", "ou"])),
        p("u_pwd_no_requerida", "Contraseña no requerida", U, q(U, vec![cond("pwd_no_requerida", Op::IsTrue, "")], None, &[])),
        p("c_todos", "Todos", C, q(C, vec![], None, &[])),
        p("c_deshabilitados", "Deshabilitados", C, q(C, vec![cond("deshabilitada", Op::IsTrue, "")], None, &[])),
        p("c_inactivos", "Inactivos", C, q(C, vec![cond("ultimo_inicio", Op::OlderThan, d), cond("deshabilitada", Op::IsFalse, "")], None, &[])),
        p("c_servidores", "Servidores", C, q(C, vec![cond("so", Op::Contains, "Server")], None, &[])),
        p("c_win11", "Windows 11", C, q(C, vec![cond("so", Op::Contains, "Windows 11")], None, &[])),
        p("c_win10", "Windows 10", C, q(C, vec![cond("so", Op::Contains, "Windows 10")], None, &[])),
        p("c_delegacion", "Con delegación", C, q(C, vec![cond("delegacion", Op::IsTrue, "")], None, &[])),
        p("c_so_sin_soporte", "Sistema sin soporte", C, q(C, vec![], Some(PostFilter::UnsupportedOs), &["nombre", "so", "so_version", "estado", "ultimo_inicio", "ou"])),
        p("c_sin_bitlocker", "Sin clave BitLocker en AD", C, q(C, vec![], Some(PostFilter::NoBitlocker), &["nombre", "so", "estado", "ultimo_inicio", "ou"])),
        p("c_laps_caducado", "LAPS caducado", C, q(C, vec![], Some(PostFilter::LapsExpired), &["nombre", "so", "estado", "laps_caduca", "ultimo_inicio", "ou"])),
        p("c_nunca_unidos", "Nunca unidos al dominio", C, q(C, vec![], Some(PostFilter::NeverJoined), &["nombre", "cuenta", "creado", "descripcion", "ou"])),
        p("c_duplicados", "Nombres duplicados", C, q(C, vec![], Some(PostFilter::DuplicateNames), &["nombre", "cuenta", "dns", "estado", "ultimo_inicio", "ou"])),
        p("g_todos", "Todos", G, q(G, vec![], None, &[])),
        p("g_vacios", "Vacíos", G, q(G, vec![cond("tiene_miembros", Op::IsFalse, "")], None, &[])),
        p("g_seguridad", "De seguridad", G, q(G, vec![cond("seguridad", Op::IsTrue, "")], None, &[])),
        p("g_distribucion", "De distribución", G, q(G, vec![cond("seguridad", Op::IsFalse, "")], None, &[])),
        p("g_sin_gestor", "Sin responsable", G, q(G, vec![cond("gestor", Op::Absent, "")], None, &["nombre", "cuenta", "tipo_grupo", "miembros", "gestor", "ou"])),
    ]
}

#[cfg(test)]
mod tests {
    #[test]
    fn all_build() {
        for p in super::all(90) {
            p.spec.build_filter().unwrap_or_else(|e| panic!("{}: {e}", p.id));
        }
    }
}
