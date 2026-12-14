import fs from 'node:fs/promises';
import path from 'node:path';
import { FONTS_DIR } from '../config.js';

/** Reads a bundled font from the fonts/ folder (works in Node and in a Lambda that ships the folder). */
export const loadFontFromDisk = (file: string): Promise<Uint8Array> => fs.readFile(path.join(FONTS_DIR, path.basename(file)));
