import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'apps/desktop/packaging/icon.svg'), 'utf8');
const output = join(root, 'apps/desktop/internal/remote/icons');
const viewBox = 'viewBox="0 0 1254 1254"';
const clip = ' clip-path="url(#tile)"';
const fill = 'd="M0 0H1254V1254H0Z"';
for (const part of [viewBox, clip, fill]) if (source.split(part).length !== 2) throw new Error(`Unexpected icon source: ${part}`);

const render = (box, size, name) =>
  sharp(Buffer.from(source.replace(viewBox, `viewBox="${box}"`).replace(clip, '').replace(fill, 'd="M-400 -400H1700V1700H-400Z"')), { density: 144 })
    .resize(size, size)
    .flatten({ background: '#ffc400' })
    .png({ compressionLevel: 9 })
    .toFile(join(output, name));

await render('37 47 1160 1160', 192, 'icon-192.png');
await render('37 47 1160 1160', 512, 'icon-512.png');
await render('-176 -50 1430 1430', 512, 'icon-maskable.png');
console.log('wrote icon-192.png, icon-512.png, icon-maskable.png');
