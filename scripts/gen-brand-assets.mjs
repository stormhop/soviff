import sharp from 'sharp';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packaging = join(root, 'apps', 'desktop', 'packaging');
const publicDir = join(root, 'apps', 'desktop', 'frontend', 'public');
const icon = readFileSync(join(packaging, 'icon.svg'));
const menu = readFileSync(join(packaging, 'icon-mono.svg'), 'utf8')
  .replaceAll('fill="currentColor"', 'fill="#ffffff"');

mkdirSync(publicDir, { recursive: true });

await sharp(icon).resize(1024, 1024).png().toFile(join(publicDir, 'soviff.png'));
await sharp(Buffer.from(menu)).resize(128, 128).png().toFile(join(publicDir, 'peek.png'));

console.log('wrote frontend/public/soviff.png and peek.png');
