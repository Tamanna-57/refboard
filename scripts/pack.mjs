// Packs the extension into dist/refboard-v<version>.zip: the file to attach to a
// GitHub release, or to upload to the Chrome Web Store. Only what Chrome needs.
//   npm run pack
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from '../src/lib/zip.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const files = [];
const add = (rel) => {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return;
  if (fs.statSync(abs).isDirectory()) return fs.readdirSync(abs).sort().forEach((f) => add(path.join(rel, f)));
  if (path.basename(rel) === '.DS_Store') return;
  files.push({ name: rel.split(path.sep).join('/'), data: new Uint8Array(fs.readFileSync(abs)) });
};
['manifest.json', 'src', 'icons', 'README.md', 'LICENSE'].forEach(add);
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
const out = path.join(ROOT, 'dist', `refboard-v${version}.zip`);
fs.writeFileSync(out, createZip(files));
console.log(`${path.relative(ROOT, out)}: ${files.length} files, ${Math.round(fs.statSync(out).size / 1024)} KB`);
