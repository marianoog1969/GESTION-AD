use std::io::Write;
use std::path::Path;

use super::ExportTable;
use crate::error::{AdError, Result};

/// CSV con BOM UTF-8 y separador `;`, que es lo que espera Excel en español.
pub fn write(t: &ExportTable, path: &Path) -> Result<()> {
    let mut f = std::fs::File::create(path)?;
    f.write_all(b"\xEF\xBB\xBF")?;
    let mut w = csv::WriterBuilder::new().delimiter(b';').from_writer(f);
    let map = |e: csv::Error| AdError::Export(e.to_string());
    w.write_record(&t.headers).map_err(map)?;
    for r in &t.rows {
        // Evita inyección de fórmulas al abrir el CSV en Excel.
        let safe: Vec<String> = r
            .iter()
            .map(|v| if v.starts_with(['=', '+', '-', '@']) { format!("'{v}") } else { v.clone() })
            .collect();
        w.write_record(&safe).map_err(map)?;
    }
    w.flush()?;
    Ok(())
}
