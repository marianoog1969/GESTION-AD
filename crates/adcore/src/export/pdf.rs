//! PDF tabular sin dependencias de fuentes externas (Helvetica estándar, WinAnsi).
//!
//! El aspecto lo decide un [`PdfStyle`]. Hoy hay uno sencillo; el estilo
//! institucional se añade implementando el mismo trait, sin tocar la maquetación.

use pdf_writer::{Content, Finish, Name, Pdf, Rect, Ref, Str, TextStr};

use super::metrics::{HELV, HELV_BOLD};
use super::ExportTable;

pub type Rgb = (f32, f32, f32);

pub fn hex(c: u32) -> Rgb {
    (((c >> 16) & 0xff) as f32 / 255.0, ((c >> 8) & 0xff) as f32 / 255.0, (c & 0xff) as f32 / 255.0)
}

/// Lienzo con origen arriba a la izquierda y utilidades de texto.
pub struct Canvas {
    pub c: Content,
    pub width: f32,
    pub height: f32,
}

impl Canvas {
    pub fn fill_rect(&mut self, x: f32, y: f32, w: f32, h: f32, color: Rgb) {
        self.c.set_fill_rgb(color.0, color.1, color.2);
        self.c.rect(x, self.height - y - h, w, h);
        self.c.fill_nonzero();
    }

    pub fn hline(&mut self, x1: f32, x2: f32, y: f32, width: f32, color: Rgb) {
        self.c.set_stroke_rgb(color.0, color.1, color.2);
        self.c.set_line_width(width);
        self.c.move_to(x1, self.height - y);
        self.c.line_to(x2, self.height - y);
        self.c.stroke();
    }

    /// Texto con la línea base en `y` (medido desde arriba).
    pub fn text(&mut self, x: f32, y: f32, size: f32, bold: bool, color: Rgb, s: &str) {
        let bytes = encode(s);
        self.c.set_fill_rgb(color.0, color.1, color.2);
        self.c.begin_text();
        self.c.set_font(Name(if bold { b"F2" } else { b"F1" }), size);
        self.c.next_line(x, self.height - y);
        self.c.show(Str(&bytes));
        self.c.end_text();
    }

    pub fn text_right(&mut self, right: f32, y: f32, size: f32, bold: bool, color: Rgb, s: &str) {
        let w = text_width(s, size, bold);
        self.text(right - w, y, size, bold, color, s);
    }
}

/// Paleta y medidas que usa la maquetación de la tabla.
pub struct Palette {
    pub text: Rgb,
    pub muted: Rgb,
    pub header_bg: Rgb,
    pub header_fg: Rgb,
    pub zebra: Rgb,
    pub line: Rgb,
    pub body_size: f32,
    pub header_size: f32,
}

pub trait PdfStyle {
    fn palette(&self) -> Palette;
    /// Alto reservado arriba en cada página (pt) y en la primera.
    fn header_height(&self, first_page: bool, table: &ExportTable) -> f32;
    fn footer_height(&self) -> f32 {
        28.0
    }
    fn draw_header(&self, cv: &mut Canvas, table: &ExportTable, page: usize, pages: usize, margin: f32);
    fn draw_footer(&self, cv: &mut Canvas, table: &ExportTable, page: usize, pages: usize, margin: f32);
}

/// Estilo sencillo: título, metadatos, tabla con cabecera azul y numeración.
pub struct SimpleStyle;

impl PdfStyle for SimpleStyle {
    fn palette(&self) -> Palette {
        Palette {
            text: hex(0x111827),
            muted: hex(0x525d6e),
            header_bg: hex(0x2350c8),
            header_fg: hex(0xffffff),
            zebra: hex(0xf4f6f9),
            line: hex(0xe1e5eb),
            body_size: 8.0,
            header_size: 8.0,
        }
    }

    fn header_height(&self, first: bool, t: &ExportTable) -> f32 {
        if first {
            40.0 + 12.0 * t.meta.len() as f32 + 10.0
        } else {
            30.0
        }
    }

    fn draw_header(&self, cv: &mut Canvas, t: &ExportTable, page: usize, _pages: usize, m: f32) {
        let p = self.palette();
        if page == 1 {
            cv.fill_rect(m, m - 6.0, 28.0, 3.0, p.header_bg);
            cv.text(m, m + 18.0, 16.0, true, p.text, &t.title);
            let mut y = m + 36.0;
            for (k, v) in &t.meta {
                cv.text(m, y, 8.0, true, p.muted, k);
                cv.text(m + 90.0, y, 8.0, false, p.text, &fit(v, cv.width - 2.0 * m - 90.0, 8.0, false));
                y += 12.0;
            }
        } else {
            cv.text(m, m + 10.0, 9.0, true, p.muted, &t.title);
        }
    }

    fn draw_footer(&self, cv: &mut Canvas, _t: &ExportTable, page: usize, pages: usize, m: f32) {
        let p = self.palette();
        let y = cv.height - m + 14.0;
        cv.hline(m, cv.width - m, y - 10.0, 0.5, p.line);
        cv.text(m, y, 7.5, false, p.muted, "Consola AD · documento con datos internos");
        cv.text_right(cv.width - m, y, 7.5, false, p.muted, &format!("Página {page} de {pages}"));
    }
}

pub fn style_by_name(_name: &str) -> Box<dyn PdfStyle> {
    // Punto de extensión: "cis" tendrá su propio estilo institucional.
    Box::new(SimpleStyle)
}

/// Codifica en WinAnsi (cp1252); lo que no cabe se sustituye por '?'.
pub fn encode(s: &str) -> Vec<u8> {
    s.chars()
        .map(|c| match c as u32 {
            0x20..=0x7e | 0xa0..=0xff => c as u32 as u8,
            0x20ac => 0x80,
            0x201a => 0x82,
            0x201e => 0x84,
            0x2026 => 0x85,
            0x2030 => 0x89,
            0x2018 => 0x91,
            0x2019 => 0x92,
            0x201c => 0x93,
            0x201d => 0x94,
            0x2022 => 0x95,
            0x2013 => 0x96,
            0x2014 => 0x97,
            0x203a => 0x9b,
            0x2039 => 0x8b,
            _ => b'?',
        })
        .collect()
}

pub fn text_width(s: &str, size: f32, bold: bool) -> f32 {
    let table = if bold { &HELV_BOLD } else { &HELV };
    encode(s)
        .iter()
        .map(|b| if *b >= 32 { table[(*b - 32) as usize] as f32 } else { 0.0 })
        .sum::<f32>()
        * size
        / 1000.0
}

/// Recorta con "…" para que quepa en `max` puntos.
pub fn fit(s: &str, max: f32, size: f32, bold: bool) -> String {
    let s = s.replace(['\n', '\r'], " ");
    if text_width(&s, size, bold) <= max {
        return s;
    }
    let mut out: String = String::new();
    for ch in s.chars() {
        let cand = format!("{out}{ch}…");
        if text_width(&cand, size, bold) > max {
            break;
        }
        out.push(ch);
    }
    format!("{out}…")
}

/// Calcula anchos de columna proporcionales al contenido.
fn column_widths(t: &ExportTable, avail: f32, p: &Palette) -> Vec<f32> {
    let n = t.headers.len().max(1);
    let pad = 8.0;
    let mut want: Vec<f32> = t
        .headers
        .iter()
        .map(|h| text_width(h, p.header_size, true) + pad)
        .collect();
    for (i, w) in want.iter_mut().enumerate() {
        let mut ws: Vec<f32> = t.rows.iter().take(500).map(|r| r.get(i).map(|v| text_width(v, p.body_size, false)).unwrap_or(0.0) + pad).collect();
        ws.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let p90 = ws.get(ws.len() * 9 / 10).copied().unwrap_or(0.0);
        *w = w.max(p90).min(avail * 0.4).max(30.0);
    }
    let total: f32 = want.iter().sum();
    if total <= 0.0 {
        return vec![avail / n as f32; n];
    }
    want.iter().map(|w| w * avail / total).collect()
}

/// Genera el PDF completo.
pub fn render(t: &ExportTable, style: &dyn PdfStyle) -> Vec<u8> {
    let (pw, ph) = (841.89_f32, 595.28_f32); // A4 apaisado
    let m = 36.0_f32;
    let p = style.palette();
    let row_h = p.body_size + 7.0;
    let head_h = p.header_size + 9.0;
    let widths = column_widths(t, pw - 2.0 * m, &p);

    // Paginación
    let body_space = |first: bool| ph - 2.0 * m - style.header_height(first, t) - style.footer_height() - head_h;
    let per_first = (body_space(true) / row_h).floor().max(1.0) as usize;
    let per_next = (body_space(false) / row_h).floor().max(1.0) as usize;
    let mut chunks: Vec<std::ops::Range<usize>> = Vec::new();
    let mut i = 0;
    let total = t.rows.len();
    loop {
        let n = if chunks.is_empty() { per_first } else { per_next };
        let end = (i + n).min(total);
        chunks.push(i..end);
        i = end;
        if i >= total {
            break;
        }
    }
    let pages = chunks.len();

    let mut pdf = Pdf::new();
    let catalog = Ref::new(1);
    let tree = Ref::new(2);
    let f1 = Ref::new(3);
    let f2 = Ref::new(4);
    let info = Ref::new(5);
    let mut next = 6;
    let mut page_ids = Vec::new();
    let mut contents = Vec::new();

    for (pi, range) in chunks.iter().enumerate() {
        let page_no = pi + 1;
        let mut cv = Canvas { c: Content::new(), width: pw, height: ph };
        style.draw_header(&mut cv, t, page_no, pages, m);
        let mut y = m + style.header_height(page_no == 1, t);
        // Cabecera de tabla
        cv.fill_rect(m, y, pw - 2.0 * m, head_h, p.header_bg);
        let mut x = m;
        for (h, w) in t.headers.iter().zip(&widths) {
            cv.text(x + 4.0, y + head_h - 5.5, p.header_size, true, p.header_fg, &fit(h, w - 8.0, p.header_size, true));
            x += w;
        }
        y += head_h;
        if total == 0 {
            cv.text(m + 4.0, y + row_h, p.body_size, false, p.muted, "Sin resultados");
        }
        for (ri, r) in t.rows[range.clone()].iter().enumerate() {
            if ri % 2 == 1 {
                cv.fill_rect(m, y, pw - 2.0 * m, row_h, p.zebra);
            }
            let mut x = m;
            for (ci, w) in widths.iter().enumerate() {
                let v = r.get(ci).map(String::as_str).unwrap_or("");
                cv.text(x + 4.0, y + row_h - 4.5, p.body_size, false, p.text, &fit(v, w - 8.0, p.body_size, false));
                x += w;
            }
            y += row_h;
        }
        cv.hline(m, pw - m, y, 0.5, p.line);
        style.draw_footer(&mut cv, t, page_no, pages, m);

        let pid = Ref::new(next);
        let cid = Ref::new(next + 1);
        next += 2;
        page_ids.push(pid);
        contents.push((pid, cid, cv.c.finish().into_vec()));
    }

    pdf.catalog(catalog).pages(tree);
    pdf.pages(tree).kids(page_ids.iter().copied()).count(page_ids.len() as i32);
    for (pid, cid, data) in &contents {
        let mut page = pdf.page(*pid);
        page.media_box(Rect::new(0.0, 0.0, pw, ph));
        page.parent(tree);
        page.contents(*cid);
        let mut res = page.resources();
        let mut fonts = res.fonts();
        fonts.pair(Name(b"F1"), f1);
        fonts.pair(Name(b"F2"), f2);
        fonts.finish();
        res.finish();
        page.finish();
        pdf.stream(*cid, data);
    }
    pdf.type1_font(f1).base_font(Name(b"Helvetica")).encoding_predefined(Name(b"WinAnsiEncoding"));
    pdf.type1_font(f2).base_font(Name(b"Helvetica-Bold")).encoding_predefined(Name(b"WinAnsiEncoding"));
    pdf.document_info(info).title(TextStr(&t.title)).creator(TextStr("Consola AD"));
    pdf.finish()
}
