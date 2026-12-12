import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { chromium, type Browser } from 'playwright';
import { CHROMIUM_PATH, FONTS_DIR, PAGE_HEIGHT_IN, PAGE_WIDTH_IN } from './config.js';
import { renderCalendarHtml } from '../public/shared/renderHtml.js';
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

/** Writes a self-contained print layout with relative links to the processed images. */
export async function generatePdf(cal: Calendar, format: CalendarFormat, dir: string): Promise<Buffer> {
  const html = renderCalendarHtml(cal, format, {
    imageHref: (_month: number, file: string) => file,
    fontSrc: (file: string) => {
      const data = readFileSync(path.join(FONTS_DIR, path.basename(file)));
      return `data:font/ttf;base64,${data.toString('base64')}`;
    },
  });
  const htmlFile = path.join(dir, 'calendar.html');
  await fs.writeFile(htmlFile, html);

  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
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
