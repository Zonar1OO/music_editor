/* Copies the zero-bundler static web app into www/ for Capacitor. */
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');

const files = [
  'index.html',
  'styles.css',
  'app.js',
  'artwork.js',
  'id3.js',
  'share.js',
  'storage.js',
];

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

for (const file of files) {
  await cp(join(root, file), join(out, file));
}

console.log(`Web assets copied to www/: ${files.join(', ')}`);
