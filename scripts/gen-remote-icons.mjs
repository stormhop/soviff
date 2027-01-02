import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'apps/desktop/packaging/icon-full.svg'), 'utf8');
const output = join(root, 'apps/desktop/internal/remote/icons');
if (!source.includes('viewBox="0 0 100 100"') || !source.includes('fill="#f6f1e6"') || !source.includes('fill="#252428"'))
  throw new Error('Unexpected app icon SVG source.');

const render = (size, name) =>
  sharp(Buffer.from(source), { density: 144 })
    .resize(size, size)
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(join(output, name));

await render(192, 'icon-192.png');
await render(512, 'icon-512.png');
await render(512, 'icon-maskable.png');
console.log('wrote icon-192.png, icon-512.png, icon-maskable.png');
