//! Exportación de resultados a CSV, Excel y PDF.

mod csv_out;
pub mod metrics;
mod pdf;
pub mod secure;
mod xlsx;

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::Result;

pub use pdf::{handover, CisStyle, Handover, OfficialStyle, PdfStyle, SimpleStyle};

/// Tabla lista para exportar: cabeceras y filas de texto.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportTable {
    /// Título del informe ("Usuarios bloqueados").
    pub title: String,
    /// Líneas de contexto: dominio, ámbito, filtro, autor, fecha.
    #[serde(default)]
    pub meta: Vec<(String, String)>,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    /// Contiene secretos (contraseñas, claves de recuperación): solo se exporta a Excel cifrado.
    #[serde(default)]
    pub secret: bool,
    /// Cifras destacadas que el PDF muestra encima de la tabla.
    #[serde(default)]
    pub kpis: Vec<Kpi>,
    /// Apartados adicionales (solo PDF), cada uno en su página: el informe de salud completo los usa.
    #[serde(default)]
    pub sections: Vec<Section>,
    /// Nombre del centro y organismo para el PDF institucional («CIS «Nombre» — Ciudad»).
    #[serde(default)]
    pub centre: Option<String>,
    #[serde(default)]
    pub centre_org: Option<String>,
    /// Estilo de PDF para esta exportación; si falta, el de Ajustes.
    #[serde(default)]
    pub pdf_style: Option<String>,
}

/// Cifra destacada: etiqueta, valor, nota y tono (ok | warn | bad | vacío).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Kpi {
    pub label: String,
    pub value: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub tone: String,
}

/// Apartado de un informe PDF: título, cifras y su propia tabla.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub kpis: Vec<Kpi>,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Csv,
    Xlsx,
    Pdf,
}

/// Escribe la tabla en el formato pedido. `pdf_style` elige el estilo del PDF.
pub fn export(table: &ExportTable, format: Format, path: &Path, pdf_style: &str) -> Result<()> {
    match format {
        Format::Csv => csv_out::write(table, path),
        Format::Xlsx => xlsx::write(table, path),
        Format::Pdf => {
            let style = pdf::style_by_name(table.pdf_style.as_deref().unwrap_or(pdf_style));
            let bytes = pdf::render(table, style.as_ref());
            std::fs::write(path, bytes)?;
            Ok(())
        }
    }
}

/// Excel cifrado con contraseña: la única salida permitida para tablas con secretos.
pub fn export_encrypted(table: &ExportTable, path: &Path, password: &str) -> Result<()> {
    let plain = xlsx::to_bytes(table)?;
    let enc = secure::encrypt_ooxml(&plain, password)?;
    std::fs::write(path, enc)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(n: usize) -> ExportTable {
        ExportTable {
            title: "Usuarios bloqueados".into(),
            meta: vec![("Dominio".into(), "corp.local".into()), ("Ámbito".into(), "OU Sede Norte".into())],
            headers: vec!["Nombre".into(), "Cuenta".into(), "Departamento".into(), "Estado".into()],
            rows: (0..n)
                .map(|i| vec![format!("Ana García López {i}"), format!("agarcia{i}"), "Contabilidad".into(), "Bloqueada".into()])
                .collect(),
            secret: false,
            ..Default::default()
        }
    }

    #[test]
    fn all_formats() {
        let dir = std::env::temp_dir().join("adcore-export-test");
        std::fs::create_dir_all(&dir).unwrap();
        for (f, ext) in [(Format::Csv, "csv"), (Format::Xlsx, "xlsx"), (Format::Pdf, "pdf")] {
            let p = dir.join(format!("prueba.{ext}"));
            export(&sample(180), f, &p, "sencillo").unwrap();
            assert!(std::fs::metadata(&p).unwrap().len() > 100);
        }
        let csv = std::fs::read_to_string(dir.join("prueba.csv")).unwrap();
        assert!(csv.starts_with('\u{feff}'));
        assert!(csv.contains("Ana García López 0;agarcia0"));
        let pdf = std::fs::read(dir.join("prueba.pdf")).unwrap();
        assert!(pdf.starts_with(b"%PDF"));
        export(&sample(0), Format::Pdf, &dir.join("vacio.pdf"), "sencillo").unwrap();
    }

    #[test]
    fn pdf_institucional_con_apartados() {
        let dir = std::env::temp_dir().join("adcore-export-test");
        std::fs::create_dir_all(&dir).unwrap();
        let mut t = sample(60);
        t.centre = Some("CIS «Nombre» — Ciudad".into());
        t.kpis = vec![
            Kpi { label: "Usuarios".into(), value: "60".into(), note: "en el ámbito".into(), tone: String::new() },
            Kpi { label: "Bloqueadas".into(), value: "1".into(), note: "revisar hoy".into(), tone: "bad".into() },
        ];
        t.sections = vec![Section {
            title: "Equipos sin uso".into(),
            subtitle: "Más de 90 días".into(),
            kpis: vec![],
            headers: vec!["Equipo".into(), "Último inicio".into()],
            rows: (0..70).map(|i| vec![format!("PC-{i:03}"), "01/01/2026".into()]).collect(),
        }];
        t.centre_org = Some("Ministerio de Ejemplo / Secretaría General".into());
        for style in ["cis", "portada", "sencillo"] {
            let p = dir.join(format!("informe-{style}.pdf"));
            export(&t, Format::Pdf, &p, style).unwrap();
            let b = std::fs::read(&p).unwrap();
            assert!(b.starts_with(b"%PDF"));
            let txt = String::from_utf8_lossy(&b);
            let pages: usize = txt.split("/Count ").nth(1).and_then(|r| r.split(|c: char| !c.is_ascii_digit()).next()).and_then(|n| n.parse().ok()).unwrap();
            // Portada (solo CIS) + 2 páginas de usuarios + 2 de equipos.
            assert!(pages >= if style == "cis" { 4 } else { 3 }, "{style}: {pages}");
        }
    }

    #[test]
    fn excel_cifrado() {
        let dir = std::env::temp_dir().join("adcore-export-test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("cifrado.xlsx");
        export_encrypted(&sample(20), &p, "Contraseña-de-prueba-1").unwrap();
        let b = std::fs::read(&p).unwrap();
        assert_eq!(&b[..8], &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    }

    #[test]
    fn hoja_de_entrega() {
        let b = handover(&Handover { name: "Ana García López".into(), account: "CORP\\agarcia".into(), password: "Ve7#kQ2m-Lp9x".into(), ..Default::default() });
        assert!(b.starts_with(b"%PDF"));
        let b = handover(&Handover { name: "Sin contraseña".into(), ..Default::default() });
        assert!(b.len() > 500);
        let b = handover(&Handover { name: "Con membrete".into(), centre: Some("CIS «Nombre» — Ciudad".into()), letterhead: true, ..Default::default() });
        assert!(b.windows(7).any(|w| w == b"/Escudo"));
    }

    #[test]
    fn fit_text() {
        let s = pdf::fit("Un texto bastante largo para la columna", 60.0, 8.0, false);
        assert!(s.ends_with('…'));
        assert!(pdf::text_width(&s, 8.0, false) <= 60.0);
    }
}
