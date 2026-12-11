import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { CHROMIUM_PATH, PAGE_HEIGHT_IN, PAGE_WIDTH_IN } from './config.js';
import { buildDir } from './storage.js';
import { fontDataUri, renderCalendarHtml } from './renderHtml.js';
import type { Calendar, CalendarFormat } from './types.js';

let browserPromise: Promise<Browser> | null = null;

function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({ executablePath: CHROMIUM_PATH }).catch((e) => {
      browserPromise = null;
      throw new Error(`Could not start Chromium (${e.message.split('\n')[0]}). Run "npx playwright install chromium" or set CHROMIUM_PATH.`);
    });
  }
  return browserPromise;
}

export async function closeBrowser(): Promise<void> {
  if (!browserPromise) return;
  const b = await browserPromise.catch(() => null);
  browserPromise = null;
  await b?.close();
}

/**
 * Writes the intermediate HTML (data/calendars/<id>/build/calendar.html, images linked by relative path,
 * fonts embedded) and prints it to an 11 x 8.5 in PDF with Chromium.
 */
export async function generatePdf(cal: Calendar, format: CalendarFormat): Promise<Buffer> {
  const dir = buildDir(cal.id);
  await fs.mkdir(dir, { recursive: true });
  const html = renderCalendarHtml(cal, format, {
    imageHref: (_m, file) => `../images/${file}`,
    fontSrc: fontDataUri,
  });
  const htmlFile = path.join(dir, 'calendar.html');
  await fs.writeFile(htmlFile, html);

  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.goto(`file://${htmlFile}`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const pdf = await page.pdf({
      width: `${PAGE_WIDTH_IN}in`,
      height: `${PAGE_HEIGHT_IN}in`,
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    });
    return Buffer.from(pdf);
  } finally {
    await page.close();
  }
}
