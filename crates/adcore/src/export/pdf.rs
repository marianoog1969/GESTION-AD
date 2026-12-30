//! PDF tabular sin dependencias de fuentes externas (Helvetica estándar, WinAnsi).
//!
//! El aspecto lo decide un [`PdfStyle`]: el sencillo y el institucional (CIS) comparten la
//! maquetación (apartados, cifras destacadas, tabla paginada) y cambian cabecera, pie y portada.
//! El institucional tiene dos variantes: con membrete oficial y con portada azul.

use pdf_writer::types::Predictor;
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref, Str, TextStr};

use super::metrics::{HELV, HELV_BOLD};
use super::{ExportTable, Kpi};

pub type Rgb = (f32, f32, f32);

pub fn hex(c: u32) -> Rgb {
    (((c >> 16) & 0xff) as f32 / 255.0, ((c >> 8) & 0xff) as f32 / 255.0, (c & 0xff) as f32 / 255.0)
}

#[derive(Clone, Copy)]
pub enum Font {
    Regular,
    Bold,
    Italic,
}

/// Lienzo con origen arriba a la izquierda y utilidades de texto.
pub struct Canvas {
    pub c: Content,
    pub width: f32,
    pub height: f32,
    /// La página lleva el escudo.
    shield: bool,
}

impl Canvas {
    fn new(width: f32, height: f32) -> Self {
        Self { c: Content::new(), width, height, shield: false }
    }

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

    /// Escudo con la esquina superior izquierda en (x, y) y el alto pedido.
    pub fn draw_shield(&mut self, x: f32, y: f32, h: f32) {
        let w = h * SHIELD_W as f32 / SHIELD_H as f32;
        self.shield = true;
        self.c.save_state();
        self.c.transform([w, 0.0, 0.0, h, x, self.height - y - h]);
        self.c.x_object(Name(b"Escudo"));
        self.c.restore_state();
    }

    /// Texto con la línea base en `y` (medido desde arriba).
    pub fn text(&mut self, x: f32, y: f32, size: f32, bold: bool, color: Rgb, s: &str) {
        self.text_f(x, y, size, if bold { Font::Bold } else { Font::Regular }, color, s);
    }

    pub fn text_f(&mut self, x: f32, y: f32, size: f32, font: Font, color: Rgb, s: &str) {
        let bytes = encode(s);
        let name: &[u8] = match font {
            Font::Regular => b"F1",
            Font::Bold => b"F2",
            Font::Italic => b"F3",
        };
        self.c.set_fill_rgb(color.0, color.1, color.2);
        self.c.begin_text();
        self.c.set_font(Name(name), size);
        self.c.next_line(x, self.height - y);
        self.c.show(Str(&bytes));
        self.c.end_text();
    }

    pub fn text_right(&mut self, right: f32, y: f32, size: f32, bold: bool, color: Rgb, s: &str) {
        let w = text_width(s, size, bold);
        self.text(right - w, y, size, bold, color, s);
    }

    pub fn text_center(&mut self, cx: f32, y: f32, size: f32, bold: bool, color: Rgb, s: &str) {
        let w = text_width(s, size, bold);
        self.text(cx - w / 2.0, y, size, bold, color, s);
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
    /// Cabeceras de tabla en mayúsculas.
    pub upper_headers: bool,
}

/// Un apartado ya preparado para maquetar (el principal o uno de `sections`).
pub struct Block<'a> {
    pub index: usize,
    pub title: &'a str,
    pub subtitle: String,
    pub kpis: &'a [Kpi],
    pub headers: &'a [String],
    pub rows: &'a [Vec<String>],
    /// El apartado principal de un informe de una sola tabla: el título ya va arriba.
    pub only: bool,
    /// La tabla principal del informe (lleva el mismo título que el documento).
    pub main: bool,
}

pub trait PdfStyle {
    fn palette(&self) -> Palette;
    /// Página de portada antes del contenido (sin numerar).
    fn has_cover(&self) -> bool {
        false
    }
    fn draw_cover(&self, _cv: &mut Canvas, _t: &ExportTable) {}
    /// Alto reservado arriba (pt): en la primera página de contenido y en las demás.
    fn header_height(&self, first_page: bool, table: &ExportTable) -> f32;
    fn footer_height(&self) -> f32 {
        28.0
    }
    fn draw_header(&self, cv: &mut Canvas, table: &ExportTable, page: usize, first_page: bool, margin: f32);
    fn draw_footer(&self, cv: &mut Canvas, table: &ExportTable, page: usize, pages: usize, margin: f32);
    /// Cabecera de apartado: alto y dibujo.
    fn section_height(&self, b: &Block) -> f32;
    fn draw_section(&self, cv: &mut Canvas, b: &Block, x: f32, y: f32);
    /// Fila de cifras destacadas.
    fn kpi_height(&self) -> f32 {
        58.0
    }
    fn draw_kpis(&self, cv: &mut Canvas, kpis: &[Kpi], x: f32, y: f32, w: f32);
}

/// Tarjetas de cifras: fondo, borde superior de color, etiqueta, valor y nota.
fn kpi_cards(cv: &mut Canvas, kpis: &[Kpi], x: f32, y: f32, w: f32, h: f32, bg: Rgb, muted: Rgb, tone: &dyn Fn(&str) -> Rgb, value_size: f32) {
    let n = kpis.len().clamp(1, 6);
    let gap = 10.0;
    let cw = ((w - gap * (n as f32 - 1.0)) / n as f32).min(190.0);
    for (i, k) in kpis.iter().take(6).enumerate() {
        let cx = x + i as f32 * (cw + gap);
        let col = tone(&k.tone);
        cv.fill_rect(cx, y, cw, h, bg);
        cv.fill_rect(cx, y, cw, 3.0, col);
        cv.text(cx + 8.0, y + 15.0, 6.5, false, muted, &fit(&k.label.to_uppercase(), cw - 16.0, 6.5, false));
        cv.text(cx + 8.0, y + 15.0 + value_size + 2.0, value_size, true, col, &fit(&k.value, cw - 16.0, value_size, true));
        if !k.note.is_empty() {
            cv.text(cx + 8.0, y + h - 7.0, 7.0, false, muted, &fit(&k.note, cw - 16.0, 7.0, false));
        }
    }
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
            upper_headers: false,
        }
    }

    fn header_height(&self, first: bool, t: &ExportTable) -> f32 {
        if first {
            40.0 + 12.0 * t.meta.len() as f32 + 10.0
        } else {
            30.0
        }
    }

    fn draw_header(&self, cv: &mut Canvas, t: &ExportTable, _page: usize, first: bool, m: f32) {
        let p = self.palette();
        if first {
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

    fn section_height(&self, b: &Block) -> f32 {
        if b.only {
            0.0
        } else {
            34.0
        }
    }

    fn draw_section(&self, cv: &mut Canvas, b: &Block, x: f32, y: f32) {
        if b.only {
            return;
        }
        let p = self.palette();
        cv.text(x, y + 14.0, 12.0, true, p.text, b.title);
        cv.text(x, y + 27.0, 8.0, false, p.muted, &fit(&b.subtitle, cv.width - 2.0 * x, 8.0, false));
    }

    fn kpi_height(&self) -> f32 {
        62.0
    }

    fn draw_kpis(&self, cv: &mut Canvas, kpis: &[Kpi], x: f32, y: f32, w: f32) {
        let p = self.palette();
        let tone = |t: &str| match t {
            "bad" => hex(0xc0392b),
            "warn" => hex(0xb45309),
            "ok" => hex(0x15803d),
            _ => hex(0x2350c8),
        };
        kpi_cards(cv, kpis, x, y, w, self.kpi_height() - 10.0, p.zebra, p.muted, &tone, 18.0);
    }
}

// Colores del estilo institucional (memoria anual del centro).
const AZUL_FONDO: u32 = 0x1b3a6b;
const AZUL_PRIMARIO: u32 = 0x2563a8;
const AZUL_CLARO: u32 = 0x4a90d9;
const NARANJA: u32 = 0xe8601c;
const ROJO: u32 = 0xc0392b;
const VERDE: u32 = 0x2e8b57;
const GRIS_TEXTO: u32 = 0x4a4a4a;
const GRIS_CLARO: u32 = 0x9b9b9b;
const GRIS_FONDO: u32 = 0xf5f7fa;
const BORDE: u32 = 0xe0e6ef;

/// Estilo institucional: portada azul, cabecera con el centro, apartados numerados y cifras destacadas.
pub struct CisStyle;

/// «C O N S O L A   A D»: letras separadas como en la portada de la memoria.
fn spaced(s: &str) -> String {
    s.split_whitespace().map(|w| w.chars().map(String::from).collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join("   ")
}

fn months(m: u32) -> &'static str {
    ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][(m.clamp(1, 12) - 1) as usize]
}

fn meta<'a>(t: &'a ExportTable, k: &str) -> Option<&'a str> {
    t.meta.iter().find(|(a, _)| a == k).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty())
}

/// Partes del nombre del centro: «CIS «Nombre» — Ciudad» → (tipo, nombre, ciudad).
fn centre_parts(c: &str) -> (Option<String>, String, Option<String>) {
    let (main, city) = match c.split_once('—').or_else(|| c.split_once(" - ")) {
        Some((a, b)) => (a.trim(), Some(b.trim().to_uppercase())),
        None => (c.trim(), None),
    };
    let kind = main.split_whitespace().next().filter(|w| w.eq_ignore_ascii_case("CIS")).map(|_| "CENTRO DE INSERCIÓN SOCIAL".to_string());
    let name = match (main.find('«'), main.rfind('»')) {
        (Some(a), Some(b)) if b > a => main[a + '«'.len_utf8()..b].to_string(),
        _ if kind.is_some() => main[3..].trim().to_string(),
        _ => main.to_string(),
    };
    (kind, name.to_uppercase(), city)
}

impl CisStyle {
    fn centre(t: &ExportTable) -> String {
        t.centre.clone().filter(|c| !c.trim().is_empty()).unwrap_or_else(|| "Consola AD".into())
    }
}

impl PdfStyle for CisStyle {
    fn palette(&self) -> Palette {
        Palette {
            text: hex(0x1a1a1a),
            muted: hex(GRIS_CLARO),
            header_bg: hex(AZUL_FONDO),
            header_fg: hex(0xffffff),
            zebra: hex(GRIS_FONDO),
            line: hex(BORDE),
            body_size: 8.0,
            header_size: 7.0,
            upper_headers: true,
        }
    }

    fn has_cover(&self) -> bool {
        true
    }

    fn draw_cover(&self, cv: &mut Canvas, t: &ExportTable) {
        let (w, h) = (cv.width, cv.height);
        let white = hex(0xffffff);
        cv.fill_rect(0.0, 0.0, w, h, hex(AZUL_FONDO));
        let x = 60.0;
        cv.text(x, 150.0, 11.0, true, white, &spaced("INFORME DE ACTIVE DIRECTORY"));
        // Título del informe en grande y naranja; la línea blanca sigue a su derecha.
        let mut size = 44.0;
        while size > 22.0 && text_width(&t.title, size, true) > w - 2.0 * x - 60.0 {
            size -= 2.0;
        }
        let title = fit(&t.title, w - 2.0 * x, size, true);
        cv.text(x, 210.0, size, true, hex(NARANJA), &title);
        let end = x + text_width(&title, size, true) + 20.0;
        if end < w - x - 40.0 {
            cv.hline(end, w - x, 210.0 - size * 0.35, 2.0, white);
        }
        let (kind, name, city) = centre_parts(&Self::centre(t));
        let mut y = 255.0;
        if let Some(k) = kind {
            cv.text(x, y, 13.0, false, hex(GRIS_CLARO), &k);
            y += 20.0;
        }
        cv.text(x, y, 15.0, true, white, &fit(&name, w - 2.0 * x, 15.0, true));
        y += 22.0;
        if let Some(c) = city {
            cv.text(x, y, 15.0, true, hex(NARANJA), &c);
            y += 22.0;
        }
        let now = chrono::Local::now();
        use chrono::Datelike;
        let date = format!("Datos de Active Directory a {} de {} de {}", now.day(), months(now.month()), now.year());
        let scope = meta(t, "Ámbito").map(|a| format!(" · {a}")).unwrap_or_default();
        cv.text_f(x, y + 8.0, 9.0, Font::Italic, hex(GRIS_CLARO), &fit(&format!("{date}{scope}"), w - 2.0 * x, 9.0, false));
        // Banda institucional inferior.
        let (bx, by, bw, bh) = (x, h - 120.0, w - 2.0 * x, 64.0);
        cv.fill_rect(bx, by, bw, bh, hex(0x2a4d85));
        cv.fill_rect(bx, by, 4.0, bh, hex(NARANJA));
        let org = t.centre_org.clone().filter(|o| !o.trim().is_empty());
        match org {
            Some(o) => {
                cv.text(bx + 18.0, by + 27.0, 9.0, true, white, &fit(&o.to_uppercase(), bw - 36.0, 9.0, true));
                cv.text(bx + 18.0, by + 43.0, 8.5, false, hex(0xdbe4f3), &fit(&Self::centre(t), bw - 36.0, 8.5, false));
            }
            None => {
                cv.text(bx + 18.0, by + 35.0, 9.0, true, white, &fit(&Self::centre(t), bw - 36.0, 9.0, true));
            }
        }
    }

    fn header_height(&self, _first: bool, _t: &ExportTable) -> f32 {
        22.0
    }

    fn draw_header(&self, cv: &mut Canvas, t: &ExportTable, _page: usize, _first: bool, m: f32) {
        let y = m - 8.0;
        cv.text(m, y, 8.0, false, hex(GRIS_TEXTO), &fit(&Self::centre(t), cv.width / 2.0 - m, 8.0, false));
        cv.text_right(cv.width - m, y, 8.0, true, hex(AZUL_PRIMARIO), &fit(&t.title.to_uppercase(), cv.width / 2.0 - m, 8.0, true));
        cv.hline(m, cv.width - m, y + 6.0, 0.8, hex(AZUL_PRIMARIO));
    }

    fn draw_footer(&self, cv: &mut Canvas, t: &ExportTable, page: usize, _pages: usize, m: f32) {
        let y = cv.height - m + 14.0;
        cv.hline(m, cv.width - m, y - 10.0, 0.5, hex(AZUL_CLARO));
        let who = [meta(t, "Dominio"), meta(t, "Fecha")].into_iter().flatten().collect::<Vec<_>>().join(" · ");
        cv.text(m, y, 7.5, false, hex(GRIS_CLARO), &format!("Generado con Consola AD{}{who} · datos internos", if who.is_empty() { "" } else { " · " }));
        cv.text_right(cv.width - m, y, 8.0, false, hex(GRIS_CLARO), &format!("Pág. {page}"));
    }

    fn section_height(&self, _b: &Block) -> f32 {
        66.0
    }

    fn draw_section(&self, cv: &mut Canvas, b: &Block, x: f32, y: f32) {
        cv.text(x + 10.0, y + 10.0, 8.0, false, hex(AZUL_CLARO), &spaced(&format!("APARTADO {:02}", b.index + 1)));
        cv.fill_rect(x, y + 17.0, 4.0, 28.0, hex(NARANJA));
        cv.text(x + 10.0, y + 40.0, 22.0, true, hex(0x1a1a1a), &fit(b.title, cv.width - 2.0 * x - 10.0, 22.0, true));
        cv.text(x + 10.0, y + 56.0, 9.5, false, hex(GRIS_CLARO), &fit(&b.subtitle, cv.width - 2.0 * x - 10.0, 9.5, false));
    }

    fn kpi_height(&self) -> f32 {
        74.0
    }

    fn draw_kpis(&self, cv: &mut Canvas, kpis: &[Kpi], x: f32, y: f32, w: f32) {
        let tone = |t: &str| match t {
            "bad" => hex(ROJO),
            "warn" => hex(NARANJA),
            "ok" => hex(VERDE),
            _ => hex(AZUL_PRIMARIO),
        };
        kpi_cards(cv, kpis, x, y, w, 62.0, hex(GRIS_FONDO), hex(GRIS_CLARO), &tone, 24.0);
    }
}

// Escudo de España en escala de grises, sin entrelazado ni transparencia. Los datos comprimidos de un
// PNG así se copian tal cual al PDF (FlateDecode con predictor PNG), sin descodificar la imagen.
const SHIELD: &[u8] = include_bytes!("../../assets/escudo.png");
const SHIELD_W: i32 = 231;
const SHIELD_H: i32 = 261;

/// Junta los bloques IDAT de un PNG.
fn png_idat(png: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 8;
    while i + 8 <= png.len() {
        let len = u32::from_be_bytes([png[i], png[i + 1], png[i + 2], png[i + 3]]) as usize;
        let end = (i + 8 + len).min(png.len());
        if &png[i + 4..i + 8] == b"IDAT" {
            out.extend_from_slice(&png[i + 8..end]);
        }
        i = end + 4;
    }
    out
}

/// Líneas del membrete: las del organismo (separadas por «/» o «·») y las del centro.
fn letterhead_lines(org: Option<&str>, centre: Option<&str>) -> (Vec<String>, Vec<String>) {
    let org = org.unwrap_or("").split(['/', '·', '\n']).map(|l| l.trim().to_uppercase()).filter(|l| !l.is_empty()).take(3).collect();
    let centre = match centre.map(str::trim).filter(|c| !c.is_empty()) {
        Some(c) => {
            let (kind, name, city) = centre_parts(c);
            let first = kind.map(|k| format!("{k} {name}")).unwrap_or(name);
            std::iter::once(first).chain(city).collect()
        }
        None => Vec::new(),
    };
    (org, centre)
}

/// Alto del escudo y, por tanto, del membrete.
const LETTERHEAD_H: f32 = 62.0;

/// Membrete oficial: escudo a la izquierda y organismo y centro alineados a la derecha.
fn draw_letterhead(cv: &mut Canvas, org: Option<&str>, centre: Option<&str>, m: f32, y: f32) {
    cv.draw_shield(m, y, LETTERHEAD_H);
    let (org, centre) = letterhead_lines(org, centre);
    let right = cv.width - m;
    let max = cv.width - 2.0 * m - 80.0;
    let mut ly = y + 9.0;
    for l in &org {
        cv.text_right(right, ly, 9.0, false, hex(GRIS_TEXTO), &fit(l, max, 9.0, false));
        ly += 11.5;
    }
    if !org.is_empty() {
        ly += 4.0;
    }
    for l in &centre {
        cv.text_right(right, ly, 9.0, true, hex(0x1a1a1a), &fit(l, max, 9.0, true));
        ly += 11.5;
    }
}

/// Estilo institucional con membrete oficial: fondo blanco, sin líneas de color y tablas en gris.
pub struct OfficialStyle;

impl PdfStyle for OfficialStyle {
    fn palette(&self) -> Palette {
        Palette {
            text: hex(0x1a1a1a),
            muted: hex(0x6b6b6b),
            header_bg: hex(0xe4e4e4),
            header_fg: hex(0x1a1a1a),
            zebra: hex(0xf6f6f6),
            line: hex(0xcfcfcf),
            body_size: 8.0,
            header_size: 8.0,
            upper_headers: false,
        }
    }

    fn header_height(&self, first: bool, _t: &ExportTable) -> f32 {
        if first {
            LETTERHEAD_H + 58.0
        } else {
            22.0
        }
    }

    fn draw_header(&self, cv: &mut Canvas, t: &ExportTable, _page: usize, first: bool, m: f32) {
        let p = self.palette();
        let w = cv.width - 2.0 * m;
        if first {
            draw_letterhead(cv, t.centre_org.as_deref(), t.centre.as_deref(), m, m - 8.0);
            let y = m + LETTERHEAD_H + 20.0;
            cv.text(m, y, 17.0, true, p.text, &fit(&t.title, w, 17.0, true));
            cv.text(m, y + 17.0, 10.0, false, p.muted, &fit(&main_subtitle(t), w, 10.0, false));
        } else {
            cv.text(m, m + 6.0, 8.5, true, p.muted, &fit(&t.title, w, 8.5, true));
        }
    }

    fn draw_footer(&self, cv: &mut Canvas, t: &ExportTable, page: usize, pages: usize, m: f32) {
        let p = self.palette();
        let y = cv.height - m + 14.0;
        cv.hline(m, cv.width - m, y - 10.0, 0.4, p.line);
        let left = [t.centre.as_deref().map(str::trim), meta(t, "Dominio"), meta(t, "Fecha"), Some("datos internos")]
            .into_iter()
            .flatten()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
        cv.text(m, y, 7.5, false, p.muted, &fit(&left, cv.width - 2.0 * m - 90.0, 7.5, false));
        cv.text_right(cv.width - m, y, 7.5, false, p.muted, &format!("Pág. {page} de {pages}"));
    }

    fn section_height(&self, b: &Block) -> f32 {
        if b.main {
            0.0
        } else {
            34.0
        }
    }

    fn draw_section(&self, cv: &mut Canvas, b: &Block, x: f32, y: f32) {
        if b.main {
            return;
        }
        let p = self.palette();
        let w = cv.width - 2.0 * x;
        cv.text(x, y + 12.0, 13.0, true, p.text, &fit(b.title, w, 13.0, true));
        cv.text(x, y + 25.0, 8.5, false, p.muted, &fit(&b.subtitle, w, 8.5, false));
    }

    fn kpi_height(&self) -> f32 {
        62.0
    }

    fn draw_kpis(&self, cv: &mut Canvas, kpis: &[Kpi], x: f32, y: f32, w: f32) {
        let p = self.palette();
        let tone = |t: &str| match t {
            "bad" => hex(ROJO),
            _ => hex(0x4a4a4a),
        };
        kpi_cards(cv, kpis, x, y, w, self.kpi_height() - 10.0, p.zebra, p.muted, &tone, 18.0);
    }
}

pub fn style_by_name(name: &str) -> Box<dyn PdfStyle> {
    match name {
        "cis" => Box::new(OfficialStyle),
        "portada" => Box::new(CisStyle),
        _ => Box::new(SimpleStyle),
    }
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
fn column_widths(headers: &[String], rows: &[Vec<String>], avail: f32, p: &Palette) -> Vec<f32> {
    let n = headers.len().max(1);
    let pad = 8.0;
    let mut want: Vec<f32> = headers.iter().map(|h| text_width(&if p.upper_headers { h.to_uppercase() } else { h.clone() }, p.header_size, true) + pad).collect();
    for (i, w) in want.iter_mut().enumerate() {
        let mut ws: Vec<f32> = rows.iter().take(500).map(|r| r.get(i).map(|v| text_width(v, p.body_size, false)).unwrap_or(0.0) + pad).collect();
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

/// Subtítulo del apartado principal: el contexto que no es dominio, autor ni fecha.
fn main_subtitle(t: &ExportTable) -> String {
    t.meta
        .iter()
        .filter(|(k, v)| !v.is_empty() && !matches!(k.as_str(), "Dominio" | "Generado por" | "Fecha" | "Filtro LDAP"))
        .map(|(k, v)| match k.as_str() {
            "Filas" => format!("{v} filas"),
            "Resultados" => format!("{v} resultados"),
            _ => v.clone(),
        })
        .collect::<Vec<_>>()
        .join(" · ")
}

/// Genera el PDF completo: portada (según el estilo) y un apartado por tabla, cada uno en su página.
pub fn render(t: &ExportTable, style: &dyn PdfStyle) -> Vec<u8> {
    let (pw, ph) = (841.89_f32, 595.28_f32); // A4 apaisado
    let m = 36.0_f32;
    let p = style.palette();
    let row_h = p.body_size + 7.0;
    let head_h = p.header_size + 9.0;
    let only = t.sections.is_empty();
    let mut blocks: Vec<Block> = Vec::new();
    if !t.headers.is_empty() || only {
        blocks.push(Block { index: 0, title: &t.title, subtitle: main_subtitle(t), kpis: &t.kpis, headers: &t.headers, rows: &t.rows, only, main: true });
    }
    for s in &t.sections {
        blocks.push(Block { index: blocks.len(), title: &s.title, subtitle: s.subtitle.clone(), kpis: &s.kpis, headers: &s.headers, rows: &s.rows, only: false, main: false });
    }
    // Sin tabla principal, las cifras generales van en el primer apartado.
    if t.headers.is_empty() && !only && !t.kpis.is_empty() {
        if let Some(b) = blocks.first_mut() {
            if b.kpis.is_empty() {
                b.kpis = &t.kpis;
            }
        }
    }

    let mut pages: Vec<Canvas> = Vec::new();
    let bottom = ph - m - style.footer_height();
    let new_page = |pages: &mut Vec<Canvas>| -> f32 {
        let first = pages.is_empty();
        let mut cv = Canvas::new(pw, ph);
        style.draw_header(&mut cv, t, pages.len() + 1, first, m);
        pages.push(cv);
        m + style.header_height(first, t)
    };

    for b in &blocks {
        let mut y = new_page(&mut pages);
        let cv = pages.last_mut().unwrap();
        style.draw_section(cv, b, m, y);
        y += style.section_height(b);
        if !b.kpis.is_empty() {
            style.draw_kpis(cv, b.kpis, m, y, pw - 2.0 * m);
            y += style.kpi_height();
        }
        if b.headers.is_empty() {
            continue;
        }
        let widths = column_widths(b.headers, b.rows, pw - 2.0 * m, &p);
        let table_head = |cv: &mut Canvas, y: f32| {
            cv.fill_rect(m, y, pw - 2.0 * m, head_h, p.header_bg);
            let mut x = m;
            for (h, w) in b.headers.iter().zip(&widths) {
                let h = if p.upper_headers { h.to_uppercase() } else { h.clone() };
                cv.text(x + 4.0, y + head_h - 5.5, p.header_size, true, p.header_fg, &fit(&h, w - 8.0, p.header_size, true));
                x += w;
            }
        };
        table_head(pages.last_mut().unwrap(), y);
        y += head_h;
        if b.rows.is_empty() {
            pages.last_mut().unwrap().text(m + 4.0, y + row_h, p.body_size, false, p.muted, "Sin resultados");
        }
        let mut stripe = 0;
        for r in b.rows {
            if y + row_h > bottom {
                pages.last_mut().unwrap().hline(m, pw - m, y, 0.5, p.line);
                y = new_page(&mut pages);
                table_head(pages.last_mut().unwrap(), y);
                y += head_h;
                stripe = 0;
            }
            let cv = pages.last_mut().unwrap();
            if stripe % 2 == 1 {
                cv.fill_rect(m, y, pw - 2.0 * m, row_h, p.zebra);
            }
            stripe += 1;
            let mut x = m;
            for (ci, w) in widths.iter().enumerate() {
                let v = r.get(ci).map(String::as_str).unwrap_or("");
                cv.text(x + 4.0, y + row_h - 4.5, p.body_size, false, p.text, &fit(v, w - 8.0, p.body_size, false));
                x += w;
            }
            y += row_h;
        }
        pages.last_mut().unwrap().hline(m, pw - m, y, 0.5, p.line);
    }
    if pages.is_empty() {
        new_page(&mut pages);
    }
    let total = pages.len();
    for (i, cv) in pages.iter_mut().enumerate() {
        style.draw_footer(cv, t, i + 1, total, m);
    }
    if style.has_cover() {
        let mut cover = Canvas::new(pw, ph);
        style.draw_cover(&mut cover, t);
        pages.insert(0, cover);
    }

    finish(pages, pw, ph, &t.title)
}

/// Junta las páginas en un PDF con las tres Helvetica estándar.
fn finish(pages: Vec<Canvas>, pw: f32, ph: f32, title: &str) -> Vec<u8> {
    let mut pdf = Pdf::new();
    let catalog = Ref::new(1);
    let tree = Ref::new(2);
    let f1 = Ref::new(3);
    let f2 = Ref::new(4);
    let f3 = Ref::new(5);
    let info = Ref::new(6);
    let shield = Ref::new(7);
    let with_shield = pages.iter().any(|p| p.shield);
    let mut next = 8;
    let mut page_ids = Vec::new();
    let mut contents = Vec::new();
    for cv in pages {
        let pid = Ref::new(next);
        let cid = Ref::new(next + 1);
        next += 2;
        page_ids.push(pid);
        contents.push((pid, cid, cv.shield, cv.c.finish().into_vec()));
    }

    pdf.catalog(catalog).pages(tree);
    pdf.pages(tree).kids(page_ids.iter().copied()).count(page_ids.len() as i32);
    for (pid, cid, has_shield, data) in &contents {
        let mut page = pdf.page(*pid);
        page.media_box(Rect::new(0.0, 0.0, pw, ph));
        page.parent(tree);
        page.contents(*cid);
        let mut res = page.resources();
        let mut fonts = res.fonts();
        fonts.pair(Name(b"F1"), f1);
        fonts.pair(Name(b"F2"), f2);
        fonts.pair(Name(b"F3"), f3);
        fonts.finish();
        if *has_shield {
            res.x_objects().pair(Name(b"Escudo"), shield);
        }
        res.finish();
        page.finish();
        pdf.stream(*cid, data);
    }
    if with_shield {
        let data = png_idat(SHIELD);
        let mut img = pdf.image_xobject(shield, &data);
        img.filter(Filter::FlateDecode);
        img.width(SHIELD_W).height(SHIELD_H).bits_per_component(8);
        img.color_space().device_gray();
        img.decode_parms().predictor(Predictor::PngOptimum).colors(1).bits_per_component(8).columns(SHIELD_W);
        img.finish();
    }
    pdf.type1_font(f1).base_font(Name(b"Helvetica")).encoding_predefined(Name(b"WinAnsiEncoding"));
    pdf.type1_font(f2).base_font(Name(b"Helvetica-Bold")).encoding_predefined(Name(b"WinAnsiEncoding"));
    pdf.type1_font(f3).base_font(Name(b"Helvetica-Oblique")).encoding_predefined(Name(b"WinAnsiEncoding"));
    pdf.document_info(info).title(TextStr(title)).creator(TextStr("Consola AD"));
    pdf.finish()
}

/// Datos de la hoja de entrega de una cuenta.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Handover {
    pub name: String,
    pub account: String,
    pub mail: String,
    pub department: String,
    pub title: String,
    /// Contraseña provisional; vacía si se escribe a mano.
    pub password: String,
    pub centre: Option<String>,
    #[serde(default)]
    pub centre_org: Option<String>,
    /// Con membrete oficial (el estilo de PDF elegido es el institucional).
    #[serde(default)]
    pub letterhead: bool,
    pub given_by: String,
    pub date: String,
}

/// Hoja de entrega de credenciales (A4 vertical, estilo institucional): datos, contraseña
/// provisional, instrucciones y firmas.
pub fn handover(hv: &Handover) -> Vec<u8> {
    let (pw, ph) = (595.28_f32, 841.89_f32);
    let m = 50.0;
    let mut cv = Canvas::new(pw, ph);
    let official = hv.letterhead;
    let centre = hv.centre.clone().filter(|c| !c.trim().is_empty()).unwrap_or_else(|| "Consola AD".into());
    let dark = hex(0x1a1a1a);
    // Con membrete todo va en negro y gris; sin él, con los colores del estilo con portada.
    let accent = if official { hex(GRIS_TEXTO) } else { hex(NARANJA) };
    // Cabecera.
    let top;
    if official {
        draw_letterhead(&mut cv, hv.centre_org.as_deref(), hv.centre.as_deref(), m, m - 6.0);
        cv.text(m, m + 98.0, 17.0, true, dark, "ENTREGA DE CREDENCIALES");
        cv.text(m, m + 115.0, 11.0, false, hex(GRIS_TEXTO), &fit(&hv.name, pw - 2.0 * m, 11.0, false));
        top = m + 148.0;
    } else {
        cv.text(m, m, 8.5, false, hex(GRIS_TEXTO), &fit(&centre, pw / 2.0, 8.5, false));
        cv.text_right(pw - m, m, 8.5, true, hex(AZUL_PRIMARIO), "ENTREGA DE CREDENCIALES");
        cv.hline(m, pw - m, m + 7.0, 0.8, hex(AZUL_PRIMARIO));
        // Título.
        cv.text(m + 12.0, m + 40.0, 8.0, false, hex(AZUL_CLARO), &spaced("CUENTA DE USUARIO"));
        cv.fill_rect(m, m + 46.0, 4.0, 32.0, hex(NARANJA));
        cv.text(m + 12.0, m + 72.0, 24.0, true, dark, &fit(&hv.name, pw - 2.0 * m - 12.0, 24.0, true));
        top = m + 112.0;
    }
    // Datos.
    let mut y = top;
    for (k, v) in [("Usuario", hv.account.as_str()), ("Correo", hv.mail.as_str()), ("Departamento", hv.department.as_str()), ("Cargo", hv.title.as_str())] {
        cv.text(m, y, 10.0, false, hex(GRIS_CLARO), k);
        cv.text(m + 120.0, y, 10.5, true, dark, &fit(if v.is_empty() { "—" } else { v }, pw - 2.0 * m - 120.0, 10.5, true));
        y += 20.0;
    }
    // Contraseña provisional.
    y += 12.0;
    let (box_bg, box_fg, pw_fg) = if official { (hex(0xeeeeee), hex(GRIS_TEXTO), dark) } else { (hex(AZUL_FONDO), hex(0xc6d3ea), hex(0xffb38a)) };
    cv.fill_rect(m, y, pw - 2.0 * m, 96.0, box_bg);
    cv.text(m + 18.0, y + 22.0, 9.0, false, box_fg, "Contraseña provisional");
    if hv.password.is_empty() {
        cv.hline(m + 18.0, pw - m - 18.0, y + 56.0, 1.0, box_fg);
    } else {
        cv.text(m + 18.0, y + 54.0, 24.0, true, pw_fg, &fit(&hv.password, pw - 2.0 * m - 36.0, 24.0, true));
    }
    cv.text(m + 18.0, y + 80.0, 8.5, false, box_fg, "Windows te pedirá cambiarla la primera vez que inicies sesión.");
    y += 126.0;
    // Instrucciones.
    cv.text(m, y, 11.0, true, dark, "Primer inicio de sesión");
    y += 20.0;
    for (i, l) in [
        "Pulsa Ctrl+Alt+Supr e inicia sesión con tu usuario y la contraseña provisional.",
        "Escribe una contraseña nueva que solo conozcas tú y confírmala.",
        "No la compartas ni la apuntes. Si la olvidas o se bloquea la cuenta, avisa a Informática.",
    ]
    .iter()
    .enumerate()
    {
        cv.text(m, y, 10.0, true, accent, &format!("{}.", i + 1));
        cv.text(m + 16.0, y, 10.0, false, hex(GRIS_TEXTO), &fit(l, pw - 2.0 * m - 16.0, 10.0, false));
        y += 18.0;
    }
    // Firmas.
    y += 60.0;
    let w = (pw - 2.0 * m - 40.0) / 3.0;
    for (i, (k, v)) in [("Entrega", hv.given_by.as_str()), ("Recibí", hv.name.as_str()), ("Fecha", hv.date.as_str())].iter().enumerate() {
        let x = m + i as f32 * (w + 20.0);
        cv.text(x, y - 46.0, 8.5, false, hex(GRIS_CLARO), k);
        cv.hline(x, x + w, y, 0.6, hex(GRIS_CLARO));
        cv.text(x, y + 13.0, 8.5, false, hex(GRIS_TEXTO), &fit(v, w, 8.5, false));
    }
    // Pie.
    cv.hline(m, pw - m, ph - m - 10.0, 0.5, if official { hex(BORDE) } else { hex(AZUL_CLARO) });
    cv.text_f(m, ph - m + 2.0, 8.0, Font::Italic, hex(GRIS_CLARO), "Documento con datos personales. Destrúyelo después del primer inicio de sesión.");
    finish(vec![cv], pw, ph, &format!("Entrega de credenciales · {}", hv.name))
}

