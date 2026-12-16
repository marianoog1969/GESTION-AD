//! Exportación de resultados a CSV, Excel y PDF.

mod csv_out;
pub mod metrics;
mod pdf;
pub mod secure;
mod xlsx;

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::Result;

pub use pdf::{PdfStyle, SimpleStyle};

/// Tabla lista para exportar: cabeceras y filas de texto.
#[derive(Debug, Clone, Serialize, Deserialize)]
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
            let style = pdf::style_by_name(pdf_style);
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
    fn excel_cifrado() {
        let dir = std::env::temp_dir().join("adcore-export-test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("cifrado.xlsx");
        export_encrypted(&sample(20), &p, "Contraseña-de-prueba-1").unwrap();
        let b = std::fs::read(&p).unwrap();
        assert_eq!(&b[..8], &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    }

    #[test]
    fn fit_text() {
        let s = pdf::fit("Un texto bastante largo para la columna", 60.0, 8.0, false);
        assert!(s.ends_with('…'));
        assert!(pdf::text_width(&s, 8.0, false) <= 60.0);
    }
}
