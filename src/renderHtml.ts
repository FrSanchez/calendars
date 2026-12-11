import fs from 'node:fs';
import path from 'node:path';
import { FONTS_DIR, PAGE_HEIGHT_IN, PAGE_WIDTH_IN, STANDARD_MARGIN_IN } from './config.js';
import { monthGrid, isoDate } from './calendarMath.js';
import { holidaysFor } from './holidays.js';
import { placePicture } from './layout.js';
import { getLocale } from './locale.js';
import type { Calendar, CalendarFormat, Holiday } from './types.js';

export interface RenderOptions {
  /** URL to use for the picture of a month (1-12). Must be resolvable by the browser rendering the page. */
  imageHref: (month: number, file: string) => string;
  /** How to reference bundled font files. */
  fontSrc: (file: string) => string;
  /** Adds screen-only styling (grey desk, shadows) for browser previews. Printing is unaffected. */
  preview?: boolean;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const IN = (n: number) => `${+n.toFixed(4)}in`;

export function fontDataUri(file: string): string {
  const data = fs.readFileSync(path.join(FONTS_DIR, path.basename(file)));
  return `data:font/ttf;base64,${data.toString('base64')}`;
}

function fontFaces(format: CalendarFormat, opts: RenderOptions): string {
  const family = format.font.family.split(',')[0]!.trim().replace(/^['"]|['"]$/g, '');
  return (format.font.files ?? [])
    .map((f) => `@font-face{font-family:'${family}';src:url('${opts.fontSrc(f.file)}') format('truetype');font-weight:${f.weight};font-style:${f.style ?? 'normal'};}`)
    .join('\n');
}

const NUM_POS: Record<string, string> = {
  'top-left': 'top:.07in;left:.09in;',
  'top-center': 'top:.07in;left:50%;transform:translateX(-50%);',
  'top-right': 'top:.07in;right:.09in;',
  center: 'top:50%;left:50%;transform:translate(-50%,-50%);',
  'bottom-left': 'bottom:.07in;left:.09in;',
  'bottom-center': 'bottom:.07in;left:50%;transform:translateX(-50%);',
  'bottom-right': 'bottom:.07in;right:.09in;',
};

function css(format: CalendarFormat, marginIn: number, opts: RenderOptions): string {
  const f = format;
  const sz = f.fontSizesPt;
  const c = f.colors;
  const [vert, horiz] = f.dayNumberPosition === 'center' ? ['center', 'center'] : (f.dayNumberPosition.split('-') as [string, string]);
  const numberOnTop = vert === 'top';
  const holAlign = horiz === 'right' ? 'right' : horiz === 'center' ? 'center' : 'left';
  const cols = f.grid.columnWidths.map((w) => `${w}fr`).join(' ');
  const lw = `${f.grid.lineWidthPt}pt`;
  return `
${fontFaces(f, opts)}
@page{size:${PAGE_WIDTH_IN}in ${PAGE_HEIGHT_IN}in;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{font-family:${f.font.family};color:${c.ink};-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:${PAGE_WIDTH_IN}in;height:${PAGE_HEIGHT_IN}in;padding:${IN(marginIn)};break-after:page;overflow:hidden;position:relative;background:#fff}
.page:last-child{break-after:auto}
.cover{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:.25in}
.cover .name{font-size:${sz.cover}pt;font-weight:600;line-height:1.05;max-width:9in}
.cover .rule{width:1.6in;border-top:${lw} solid ${c.ink}}
.cover .year{font-size:${sz.cover * 1.5}pt;line-height:1;letter-spacing:.04em}
.cover .sub{font-size:${sz.weekday * 1.3}pt;font-style:italic;color:${c.muted}}
.frame{position:relative;overflow:hidden;width:${IN(PAGE_WIDTH_IN - 2 * marginIn)};height:${IN(PAGE_HEIGHT_IN - 2 * marginIn)}}
.frame img{position:absolute;display:block;max-width:none;max-height:none}
.month{display:grid;grid-template-columns:1fr;grid-template-rows:${IN(f.grid.titleHeightIn)} ${IN(f.grid.weekdayRowHeightIn)} minmax(0,1fr)}
.title{display:flex;align-items:center;justify-content:space-between;padding:0 .08in;font-size:${sz.title}pt;font-weight:600;line-height:1}
.title .year{font-size:${sz.year}pt;font-weight:400;color:${c.muted}}
.weekdays,.grid{display:grid;grid-template-columns:${cols}}
.weekdays div{display:flex;align-items:center;justify-content:center;font-size:${sz.weekday}pt;font-weight:600;border:${lw} solid ${c.line};border-left-width:0}
.weekdays div:first-child{border-left-width:${lw}}
.grid{align-content:start;min-height:0}
.cell{position:relative;overflow:hidden;border-right:${lw} solid ${c.line};border-bottom:${lw} solid ${c.line}}
.cell:nth-child(7n+1){border-left:${lw} solid ${c.line}}
.cell.we{background:${c.weekend}}
.num{position:absolute;${NUM_POS[f.dayNumberPosition]}font-size:${sz.dayNumber}pt;line-height:1;font-weight:600}
.hol{position:absolute;left:.09in;right:.09in;${numberOnTop ? 'bottom' : 'top'}:.07in;display:flex;flex-direction:column;gap:.01in;text-align:${holAlign};font-size:${sz.holiday}pt;line-height:1.15}
.hol .fed{color:${c.holiday};font-weight:600}
.hol .ob{color:${c.obligation};font-style:italic}
.hol .ob b{font-weight:600;font-style:normal}
${opts.preview ? `@media screen{body{background:#6b7280;padding:.4in 0}.page{margin:0 auto .4in;box-shadow:0 .03in .2in rgba(0,0,0,.35)}}` : ''}`;
}

function holidayHtml(list: Holiday[], obligationLabel: string): string {
  if (!list.length) return '';
  const lines = list
    .map((h) =>
      h.kind === 'federal'
        ? `<div class="fed">${esc(h.name)}</div>`
        : `<div class="ob">${h.name ? `<b>${esc(h.name)}</b><br>` : ''}${esc(obligationLabel)}</div>`,
    )
    .join('');
  return `<div class="hol">${lines}</div>`;
}

function monthPage(cal: Calendar, format: CalendarFormat, month: number): string {
  const locale = getLocale(format.language);
  const holidays = holidaysFor(cal.year, cal.holidays, format.language);
  const weeks = monthGrid(cal.year, month, format.weekStart, format.grid.rows === 6 ? 6 : 0);
  const heads = Array.from({ length: 7 }, (_, c) => `<div>${esc(cap(locale.weekdays[(format.weekStart + c) % 7]!))}</div>`).join('');
  const cells = weeks
    .flat()
    .map((day, i) => {
      const weekday = (format.weekStart + (i % 7)) % 7;
      const we = weekday === 0 || weekday === 6 ? ' we' : '';
      if (day === null) return `<div class="cell${we}"></div>`;
      const hol = holidayHtml(holidays.get(isoDate(cal.year, month, day)) ?? [], locale.obligation);
      return `<div class="cell${we}"><span class="num">${day}</span>${hol}</div>`;
    })
    .join('');
  const rowSize = format.grid.rowHeightIn === 'fill' ? 'minmax(0,1fr)' : IN(format.grid.rowHeightIn);
  return `<section class="page month"><div class="title"><span>${esc(cap(locale.months[month - 1]!))}</span><span class="year">${cal.year}</span></div><div class="weekdays">${heads}</div><div class="grid" style="grid-template-rows:repeat(${weeks.length},${rowSize})">${cells}</div></section>`;
}

/**
 * Builds the whole document as one HTML file. Page order (printed double-sided):
 * 1 cover, then for each month a picture page followed by the month page, and a blank last page.
 */
export function renderCalendarHtml(cal: Calendar, format: CalendarFormat, opts: RenderOptions): string {
  const marginIn = cal.margin === 'none' ? 0 : STANDARD_MARGIN_IN;
  const locale = getLocale(format.language);
  const pages: string[] = [];
  pages.push(`<section class="page cover"><div class="name">${esc(cal.name)}</div><div class="rule"></div><div class="year">${cal.year}</div><div class="sub">${esc(locale.coverSubtitle)}</div></section>`);
  for (let m = 1; m <= 12; m++) {
    const img = cal.images[String(m)];
    const label = esc(`${cap(locale.months[m - 1]!)} ${cal.year}`);
    let picture = '';
    if (img) {
      const p = placePicture({ ...img, fit: img.fit ?? 'contain', panX: img.panX ?? 0.5, panY: img.panY ?? 0.5 }, PAGE_WIDTH_IN - 2 * marginIn, PAGE_HEIGHT_IN - 2 * marginIn);
      picture = `<div class="frame"><img src="${esc(opts.imageHref(m, img.file))}" alt="${label}" style="left:${IN(p.x)};top:${IN(p.y)};width:${IN(p.w)};height:${IN(p.h)}"></div>`;
    }
    pages.push(`<section class="page picture">${picture}</section>`);
    pages.push(monthPage(cal, format, m));
  }
  pages.push('<section class="page blank"></section>');
  return `<!doctype html>
<html lang="${format.language}"><head><meta charset="utf-8"><title>${esc(cal.name)} ${cal.year}</title>
<style>${css(format, marginIn, opts)}</style></head>
<body>${pages.join('\n')}</body></html>`;
}
