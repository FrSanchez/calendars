import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist-site');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.cpSync(path.join(root, 'fonts'), path.join(out, 'fonts'), { recursive: true });
// Placeholder so SST StaticSite registers /config.json in CloudFront KVS; SiteConfig overwrites it in S3.
fs.writeFileSync(path.join(out, 'config.json'), '{}\n');
console.log(`Built static site into ${out}`);
