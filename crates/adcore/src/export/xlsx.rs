use std::path::Path;

use rust_xlsxwriter::{Color, Format, FormatBorder, Table, TableColumn, TableStyle, Workbook};

use super::ExportTable;
use crate::error::{AdError, Result};

pub fn write(t: &ExportTable, path: &Path) -> Result<()> {
    std::fs::write(path, to_bytes(t)?)?;
    Ok(())
}

/// Libro de Excel en memoria.
pub fn to_bytes(t: &ExportTable) -> Result<Vec<u8>> {
    let map = |e: rust_xlsxwriter::XlsxError| AdError::Export(e.to_string());
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Resultados").map_err(map)?;

    let title = Format::new().set_bold().set_font_size(14).set_font_color(Color::RGB(0x0d1424));
    let meta_k = Format::new().set_font_color(Color::RGB(0x525d6e));
    ws.write_with_format(0, 0, &t.title, &title).map_err(map)?;
    let mut row = 1u32;
    for (k, v) in &t.meta {
        ws.write_with_format(row, 0, k, &meta_k).map_err(map)?;
        ws.write(row, 1, v).map_err(map)?;
        row += 1;
    }
    row += 1;

    let first = row;
    let ncols = t.headers.len().max(1) as u16;
    let cell = Format::new().set_border_bottom(FormatBorder::Thin);
    for (r, vals) in t.rows.iter().enumerate() {
        for (c, v) in vals.iter().enumerate() {
            ws.write_with_format(first + 1 + r as u32, c as u16, v, &cell).map_err(map)?;
        }
    }
    let last = first + t.rows.len().max(1) as u32;
    let columns: Vec<TableColumn> = t.headers.iter().map(|h| TableColumn::new().set_header(h)).collect();
    let table = Table::new().set_columns(&columns).set_style(TableStyle::Medium2);
    ws.add_table(first, 0, last, ncols - 1, &table).map_err(map)?;
    ws.set_freeze_panes(first + 1, 0).map_err(map)?;
    ws.set_autofit_max_width(420);
    ws.autofit();
    wb.save_to_buffer().map_err(map)
}
