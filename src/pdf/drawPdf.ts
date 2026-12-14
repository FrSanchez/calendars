import { PDFDocument, PDFFont, PDFPage, clip, degrees, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb, type PDFImage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { PAGE_HEIGHT_IN, PAGE_WIDTH_IN, STANDARD_MARGIN_IN } from '../../public/shared/config.js';
import { isoDate, monthGrid } from '../../public/shared/calendarMath.js';
import { holidaysFor } from '../../public/shared/holidays.js';
import { placePicture } from '../../public/shared/layout.js';
import { getLocale } from '../../public/shared/locale.js';
import { log } from '../log.js';
import type { CalendarFormat, Holiday, ImageFit, MarginMode } from '../types.js';

/**
 * Draws the calendar PDF directly with pdf-lib (pure JavaScript, no browser), mirroring the layout rules of
 * public/shared/renderHtml.js. Page order: cover, then picture + month for each month, then a blank page.
 *
 * All geometry below is in points with the origin at the TOP-LEFT of the page (y grows downwards) and is converted
 * to PDF coordinates only when drawing.
 */

export interface PdfPhoto {
  /** JPEG or PNG bytes. JPEG is embedded as is (cheap); PNG is decoded by pdf-lib (slower). */
  bytes: Uint8Array;
  fit?: ImageFit;
  panX?: number;
  panY?: number;
}

export interface DrawPdfInput {
  name: string;
  year: number;
  holidays: string[];
  margin: MarginMode;
  format: CalendarFormat;
  /** Keys "1".."12". */
  photos: Record<string, PdfPhoto | undefined>;
  /** Returns the bytes of a bundled font file (the names listed in format.font.files). */
  loadFont: (file: string) => Promise<Uint8Array>;
}

const PT = 72;
const PW = PAGE_WIDTH_IN * PT;
const PH = PAGE_HEIGHT_IN * PT;
const SYNTHETIC_ITALIC_DEG = 14; // what browsers use when a font has no italic

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function color(hex: string) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/* ---------- fonts ---------- */

interface Face {
  pdf: PDFFont;
  weight: number;
  italic: boolean;
  /** Vertical metrics as fractions of the font size (hhea table, like browsers on most platforms). */
  ascent: number;
  descent: number;
  lineGap: number;
}

interface Style {
  weight: number;
  italic?: boolean;
}

class FontSet {
  private faces: Face[] = [];

  static async load(doc: PDFDocument, format: CalendarFormat, loadFont: DrawPdfInput['loadFont']): Promise<FontSet> {
    const set = new FontSet();
    doc.registerFontkit(fontkit);
    for (const f of format.font.files ?? []) {
      const bytes = await loadFont(f.file);
      const pdf = await doc.embedFont(bytes, { subset: true });
      const fk = fontkit.create(bytes);
      const [lo] = f.weight.split(/\s+/).map(Number);
      set.faces.push({
        pdf,
        weight: lo ?? 400,
        italic: f.style === 'italic',
        ascent: fk.ascent / fk.unitsPerEm,
        descent: Math.abs(fk.descent) / fk.unitsPerEm,
        lineGap: fk.lineGap / fk.unitsPerEm,
      });
    }
    if (!set.faces.length) {
      // No bundled files: fall back to a standard PDF font so the document is still produced.
      const { StandardFonts } = await import('pdf-lib');
      for (const [name, weight, italic] of [[StandardFonts.TimesRoman, 400, false], [StandardFonts.TimesRomanBold, 700, false], [StandardFonts.TimesRomanItalic, 400, true]] as const) {
        set.faces.push({ pdf: await doc.embedFont(name), weight, italic, ascent: 0.891, descent: 0.216, lineGap: 0 });
      }
    }
    return set;
  }

  /** Picks the face the way CSS font matching does. Reports whether italic must be simulated. */
  pick(style: Style): { face: Face; skew: boolean } {
    const wantItalic = !!style.italic;
    let pool = this.faces.filter((f) => f.italic === wantItalic);
    const skew = wantItalic && pool.length === 0;
    if (!pool.length) pool = this.faces.filter((f) => !f.italic);
    if (!pool.length) pool = this.faces;
    const w = style.weight;
    const order = (f: Face) => {
      // Preferred direction as in CSS: >500 looks upwards first, <400 downwards first, 400-500 around 400/500.
      const d = f.weight - w;
      if (w > 500) return d >= 0 ? d : 1000 - d;
      if (w < 400) return d <= 0 ? -d : 1000 + d;
      if (w === 400) return f.weight === 500 ? 1 : d <= 0 ? -d + 2 : 1000 + d;
      return d <= 0 ? -d + 2 : f.weight === 400 ? 1 : 1000 + d;
    };
    const face = [...pool].sort((a, b) => order(a) - order(b))[0]!;
    return { face, skew };
  }
}

/* ---------- drawing helpers ---------- */

class Canvas {
  constructor(private page: PDFPage, private fonts: FontSet) {}

  fillRect(x: number, y: number, w: number, h: number, c: ReturnType<typeof rgb>) {
    if (w <= 0 || h <= 0) return;
    this.page.drawRectangle({ x, y: PH - y - h, width: w, height: h, color: c });
  }

  clipTo(x: number, y: number, w: number, h: number, draw: () => void) {
    this.page.pushOperators(pushGraphicsState(), rectangle(x, PH - y - h, w, h), clip(), endPath());
    draw();
    this.page.pushOperators(popGraphicsState());
  }

  /** Metrics of a style at a size, in points. */
  metrics(style: Style, size: number) {
    const { face } = this.fonts.pick(style);
    return { asc: face.ascent * size, desc: face.descent * size, gap: face.lineGap * size };
  }

  /** Height of a "line-height: normal" line. */
  normalLine(style: Style, size: number) {
    const m = this.metrics(style, size);
    return m.asc + m.desc + m.gap;
  }

  width(text: string, style: Style, size: number, letterSpacing = 0) {
    const { face } = this.fonts.pick(style);
    return face.pdf.widthOfTextAtSize(text, size) + letterSpacing * [...text].length;
  }

  /** Greedy word wrap, like a browser would for a block of the given width. */
  wrap(text: string, style: Style, size: number, maxWidth: number): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && this.width(candidate, style, size) > maxWidth) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    if (line) lines.push(line);
    return lines;
  }

  /**
   * Draws one line of text whose line box starts at `top` and has height `lineHeight` (half-leading is split above and below,
   * as in CSS). `x` is the left edge of the text.
   */
  text(text: string, x: number, top: number, lineHeight: number, style: Style, size: number, c: ReturnType<typeof rgb>, letterSpacing = 0) {
    const { face, skew } = this.fonts.pick(style);
    const asc = face.ascent * size;
    const desc = face.descent * size;
    const baseline = top + (lineHeight - (asc + desc)) / 2 + asc;
    const y = PH - baseline;
    const opts = { y, size, font: face.pdf, color: c, ...(skew ? { ySkew: degrees(SYNTHETIC_ITALIC_DEG) } : {}) };
    if (!letterSpacing) {
      this.page.drawText(text, { ...opts, x });
      return;
    }
    let cx = x;
    for (const ch of text) {
      this.page.drawText(ch, { ...opts, x: cx });
      cx += face.pdf.widthOfTextAtSize(ch, size) + letterSpacing;
    }
  }
}

/* ---------- pages ---------- */

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function contentBox(marginIn: number): Box {
  const m = marginIn * PT;
  return { x: m, y: m, w: PW - 2 * m, h: PH - 2 * m };
}

function drawCover(cv: Canvas, input: DrawPdfInput, box: Box) {
  const f = input.format;
  const sz = f.fontSizesPt;
  const c = f.colors;
  const lw = f.grid.lineWidthPt;
  const locale = getLocale(f.language);
  const nameStyle: Style = { weight: 600 };
  const subSize = sz.weekday * 1.3;
  const yearSize = sz.cover * 1.5;
  const gap = 0.25 * PT;

  const nameLines = cv.wrap(input.name, nameStyle, sz.cover, Math.min(9 * PT, box.w));
  const nameLH = sz.cover * 1.05;
  const nameH = nameLines.length * nameLH;
  const subLH = cv.normalLine({ weight: 400, italic: true }, subSize);
  const total = nameH + lw + yearSize + subLH + 3 * gap;
  let y = box.y + (box.h - total) / 2;
  const cx = box.x + box.w / 2;

  for (const line of nameLines) {
    cv.text(line, cx - cv.width(line, nameStyle, sz.cover) / 2, y, nameLH, nameStyle, sz.cover, color(c.ink));
    y += nameLH;
  }
  y += gap;
  cv.fillRect(cx - 0.8 * PT, y, 1.6 * PT, lw, color(c.ink));
  y += lw + gap;
  const ls = 0.04 * yearSize;
  const yearText = String(input.year);
  // Letter spacing is added after every character, including the last, so the text sits slightly left of center (as in CSS).
  cv.text(yearText, cx - cv.width(yearText, { weight: 400 }, yearSize, ls) / 2, y, yearSize, { weight: 400 }, yearSize, color(c.ink), ls);
  y += yearSize + gap;
  const sub = locale.coverSubtitle;
  cv.text(sub, cx - cv.width(sub, { weight: 400, italic: true }, subSize) / 2, y, subLH, { weight: 400, italic: true }, subSize, color(c.muted));
}

function drawPicture(cv: Canvas, image: PDFImage | undefined, photo: PdfPhoto | undefined, box: Box, page: PDFPage) {
  if (!image) return;
  const p = placePicture(
    { width: image.width, height: image.height, fit: photo?.fit ?? 'contain', panX: photo?.panX ?? 0.5, panY: photo?.panY ?? 0.5 },
    box.w / PT,
    box.h / PT,
  );
  cv.clipTo(box.x, box.y, box.w, box.h, () => {
    page.drawImage(image, { x: box.x + p.x * PT, y: PH - (box.y + p.y * PT) - p.h * PT, width: p.w * PT, height: p.h * PT });
  });
}

function drawMonth(cv: Canvas, input: DrawPdfInput, box: Box, month: number) {
  const f = input.format;
  const sz = f.fontSizesPt;
  const col = f.colors;
  const lw = f.grid.lineWidthPt;
  const locale = getLocale(f.language);
  const line = color(col.line);
  const ink = color(col.ink);

  /* Title: month on the left, year on the right, vertically centered (line-height 1). */
  const titleH = f.grid.titleHeightIn * PT;
  const pad = 0.08 * PT;
  const titleStyle: Style = { weight: 600 };
  const yearStyle: Style = { weight: 400 };
  cv.text(cap(locale.months[month - 1]!), box.x + pad, box.y + (titleH - sz.title) / 2, sz.title, titleStyle, sz.title, ink);
  const yt = String(input.year);
  cv.text(yt, box.x + box.w - pad - cv.width(yt, yearStyle, sz.year), box.y + (titleH - sz.year) / 2, sz.year, yearStyle, sz.year, color(col.muted));

  /* Column positions: seven tracks sharing the width in proportion to columnWidths. */
  const total = f.grid.columnWidths.reduce((a, b) => a + b, 0);
  const xs: number[] = [box.x];
  for (const w of f.grid.columnWidths) xs.push(xs[xs.length - 1]! + (box.w * w) / total);

  /* Weekday names row. Borders: top, right, bottom on every cell; left only on the first. */
  const wdY = box.y + titleH;
  const wdH = f.grid.weekdayRowHeightIn * PT;
  const wdStyle: Style = { weight: 600 };
  for (let c = 0; c < 7; c++) {
    const x = xs[c]!;
    const w = xs[c + 1]! - x;
    const left = c === 0 ? lw : 0;
    cv.fillRect(x, wdY, w, lw, line);
    cv.fillRect(x, wdY + wdH - lw, w, lw, line);
    cv.fillRect(x + w - lw, wdY, lw, wdH, line);
    if (c === 0) cv.fillRect(x, wdY, lw, wdH, line);
    const name = cap(locale.weekdays[(f.weekStart + c) % 7]!);
    const lh = cv.normalLine(wdStyle, sz.weekday);
    const innerTop = wdY + lw;
    const innerH = wdH - 2 * lw;
    const cx = (x + left + (x + w - lw)) / 2;
    cv.text(name, cx - cv.width(name, wdStyle, sz.weekday) / 2, innerTop + (innerH - lh) / 2, lh, wdStyle, sz.weekday, ink);
  }

  /* Day cells. Borders: right and bottom on every cell; left on the first column. */
  const weeks = monthGrid(input.year, month, f.weekStart, f.grid.rows === 6 ? 6 : 0);
  const gridY = wdY + wdH;
  const rowH = f.grid.rowHeightIn === 'fill' ? (box.y + box.h - gridY) / weeks.length : f.grid.rowHeightIn * PT;
  const holidays = holidaysFor(input.year, input.holidays, f.language);
  const [vert, horiz] = f.dayNumberPosition === 'center' ? ['center', 'center'] : (f.dayNumberPosition.split('-') as [string, string]);
  const numberOnTop = vert === 'top';
  const numStyle: Style = { weight: 600 };
  const edgeX = 0.09 * PT;
  const edgeY = 0.07 * PT;

  weeks.forEach((week, r) => {
    const y = gridY + r * rowH;
    week.forEach((day, c) => {
      const x = xs[c]!;
      const w = xs[c + 1]! - x;
      const weekday = (f.weekStart + c) % 7;
      if (weekday === 0 || weekday === 6) cv.fillRect(x, y, w, rowH, color(col.weekend));
      cv.fillRect(x + w - lw, y, lw, rowH, line);
      cv.fillRect(x, y + rowH - lw, w, lw, line);
      if (c === 0) cv.fillRect(x, y, lw, rowH, line);
      if (day === null) return;

      // Content is positioned inside the borders and clipped to the cell (overflow: hidden).
      const inner = { l: x + (c === 0 ? lw : 0), r: x + w - lw, t: y, b: y + rowH - lw };
      cv.clipTo(inner.l, inner.t, inner.r - inner.l, inner.b - inner.t, () => {
        const text = String(day);
        const tw = cv.width(text, numStyle, sz.dayNumber);
        let nx: number;
        if (horiz === 'left') nx = inner.l + edgeX;
        else if (horiz === 'right') nx = inner.r - edgeX - tw;
        else nx = (inner.l + inner.r) / 2 - tw / 2;
        let ny: number;
        if (vert === 'top') ny = inner.t + edgeY;
        else if (vert === 'bottom') ny = inner.b - edgeY - sz.dayNumber;
        else ny = (inner.t + inner.b) / 2 - sz.dayNumber / 2;
        cv.text(text, nx, ny, sz.dayNumber, numStyle, sz.dayNumber, ink);

        const list = holidays.get(isoDate(input.year, month, day)) ?? [];
        if (list.length) drawHolidays(cv, list, locale.obligation, f, inner, numberOnTop, horiz);
      });
    });
  });
}

interface HolLine {
  text: string;
  style: Style;
  color: ReturnType<typeof rgb>;
}

function drawHolidays(cv: Canvas, list: Holiday[], obligationLabel: string, f: CalendarFormat, inner: { l: number; r: number; t: number; b: number }, numberOnTop: boolean, horiz: string) {
  const size = f.fontSizesPt.holiday;
  const lh = size * 1.15;
  const gap = 0.01 * PT;
  const maxW = inner.r - inner.l - 2 * 0.09 * PT;
  const fed = color(f.colors.holiday);
  const ob = color(f.colors.obligation);

  // Each holiday is one flex item made of one or more lines.
  const items: HolLine[][] = list.map((h) => {
    if (h.kind === 'federal') return cv.wrap(h.name, { weight: 600 }, size, maxW).map((text) => ({ text, style: { weight: 600 }, color: fed }));
    const lines: HolLine[] = [];
    if (h.name) for (const text of cv.wrap(h.name, { weight: 600 }, size, maxW)) lines.push({ text, style: { weight: 600 }, color: ob });
    for (const text of cv.wrap(obligationLabel, { weight: 400, italic: true }, size, maxW)) lines.push({ text, style: { weight: 400, italic: true }, color: ob });
    return lines;
  });

  const count = items.reduce((n, i) => n + i.length, 0);
  const height = count * lh + (items.length - 1) * gap;
  let y = numberOnTop ? inner.b - 0.07 * PT - height : inner.t + 0.07 * PT;
  items.forEach((lines, i) => {
    for (const l of lines) {
      const w = cv.width(l.text, l.style, size);
      const x = horiz === 'right' ? inner.r - 0.09 * PT - w : horiz === 'center' ? (inner.l + inner.r) / 2 - w / 2 : inner.l + 0.09 * PT;
      cv.text(l.text, x, y, lh, l.style, size, l.color);
      y += lh;
    }
    if (i < items.length - 1) y += gap;
  });
}

/* ---------- entry point ---------- */

export async function drawPdf(input: DrawPdfInput): Promise<Uint8Array> {
  const startedAt = Date.now();
  const photoCount = Object.values(input.photos).filter(Boolean).length;
  log.debug('pdf.start', { year: input.year, formatId: input.format.id, margin: input.margin, photoCount });

  const doc = await PDFDocument.create();
  doc.setTitle(`${input.name} ${input.year}`);
  doc.setProducer('Calendar Builder');
  doc.setCreator('Calendar Builder');
  const fonts = await FontSet.load(doc, input.format, input.loadFont);
  log.debug('pdf.fonts_loaded', { formatId: input.format.id, bundledFiles: input.format.font.files?.length ?? 0 });
  const box = contentBox(input.margin === 'none' ? 0 : STANDARD_MARGIN_IN);

  const newPage = () => {
    const page = doc.addPage([PW, PH]);
    return { page, cv: new Canvas(page, fonts) };
  };

  // Cover
  drawCover(newPage().cv, input, box);
  log.debug('pdf.cover_drawn', { year: input.year });

  for (let m = 1; m <= 12; m++) {
    const photo = input.photos[String(m)];
    const { page, cv } = newPage();
    if (photo) {
      const bytes = photo.bytes;
      const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
      const image = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      drawPicture(cv, image, photo, box, page);
      log.debug('pdf.picture_drawn', {
        month: m,
        kind: isPng ? 'png' : 'jpg',
        width: image.width,
        height: image.height,
        fit: photo.fit ?? 'contain',
      });
    }
    drawMonth(newPage().cv, input, box, m);
    log.debug('pdf.month_drawn', { month: m });
  }

  newPage(); // blank last page
  const out = await doc.save();
  log.debug('pdf.saved', { pages: doc.getPageCount(), bytes: out.byteLength, durationMs: Date.now() - startedAt });
  return out;
}
