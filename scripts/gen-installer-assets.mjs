import sharp from 'sharp';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { ibex, ibexBox } from './lib-ibex.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packaging = join(root, 'apps/desktop/packaging');
const scenes = join(root, 'apps/web/src/assets/scenes');
const art = join(packaging, 'windows/installer/setup/art');
const darwin = join(packaging, 'darwin/assets');
mkdirSync(art, { recursive: true });
mkdirSync(darwin, { recursive: true });

const svg = (width, height, content, box = `0 0 ${width} ${height}`) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box}">${content}</svg>`);

function sfnt(woff) {
  const count = woff.readUInt16BE(12);
  const tables = Array.from({ length: count }, (_, i) => {
    const at = 44 + i * 20;
    const [offset, packed, size, sum] = [4, 8, 12, 16].map((n) => woff.readUInt32BE(at + n));
    const raw = woff.subarray(offset, offset + packed);
    return { tag: woff.subarray(at, at + 4), sum, size, data: packed < size ? inflateSync(raw) : raw };
  });
  const power = Math.floor(Math.log2(count));
  const header = Buffer.alloc(12 + count * 16);
  woff.copy(header, 0, 4, 8);
  [count, 2 ** power * 16, power, (count - 2 ** power) * 16].forEach((value, i) => header.writeUInt16BE(value, 4 + i * 2));
  let offset = header.length;
  const bodies = tables.map(({ tag, sum, size, data }, i) => {
    const at = 12 + i * 16;
    tag.copy(header, at);
    [sum, offset, size].forEach((value, n) => header.writeUInt32BE(value, at + 4 + n * 4));
    const padded = Buffer.alloc(Math.ceil(size / 4) * 4);
    data.copy(padded);
    offset += padded.length;
    return padded;
  });
  return Buffer.concat([header, ...bodies]);
}

const fonts = join(root, 'node_modules/@fontsource/ibm-plex-sans');
for (const [subset, weight] of [['latin', 400], ['latin', 500], ['latin', 600], ['cyrillic', 400]]) {
  const woff = readFileSync(join(fonts, `files/ibm-plex-sans-${subset}-${weight}-normal.woff`));
  writeFileSync(join(art, `plex-${subset}-${weight}.ttf`), sfnt(woff));
}
writeFileSync(join(art, 'OFL.txt'), readFileSync(join(fonts, 'LICENSE')));

await sharp(join(scenes, 'night.webp'))
  .extract({ left: 420, top: 270, width: 2140, height: 696 })
  .resize(1132, 368)
  .webp({ quality: 86 })
  .toFile(join(art, 'night.webp'));

const cell = 240;
const framesCount = 10;
const frames = await Promise.all(
  Array.from({ length: framesCount }, async (_, i) => ({
    input: await sharp(svg(cell, cell, ibex({ fill: '#f6f1e6', lift: Math.sin(i / (framesCount - 1) * Math.PI * 2) * 9 }), ibexBox)).png().toBuffer(),
    left: i * cell,
    top: 0,
  })),
);
await sharp({ create: { width: cell * framesCount, height: cell, channels: 4, background: '#0000' } })
  .composite(frames)
  .png({ compressionLevel: 9 })
  .toFile(join(art, 'ibex.png'));

const [width, height] = [720, 500];
const font = "'IBM Plex Sans', 'Helvetica Neue', Helvetica, sans-serif";
const dmg = (scale) => svg(width * scale, height * scale, `
  <defs>
    <linearGradient id="paper" x2="0" y2="1"><stop stop-color="#fdf9f1"/><stop offset="1" stop-color="#f4ead9"/></linearGradient>
    <radialGradient id="sun" cx="360" cy="560" r="420" gradientUnits="userSpaceOnUse"><stop stop-color="#ffc400" stop-opacity=".5"/><stop offset="1" stop-color="#ffc400" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="720" height="500" fill="url(#paper)"/>
  <rect width="720" height="500" fill="url(#sun)"/>
  <text x="360" y="84" text-anchor="middle" font-family="${font}" font-size="34" font-weight="600" letter-spacing="-.6" fill="#291411">Tovvu</text>
  <text x="360" y="114" text-anchor="middle" font-family="${font}" font-size="15" fill="#6d5a4c">Drag Tovvu to Applications</text>
  <path d="M278 262C322 226 398 226 440 258" fill="none" stroke="#291411" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="1 10"/>
  <path d="M438.5 244.500L444 261.500L426.500 259.500" fill="none" stroke="#291411" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
`, '0 0 720 500');
const village = async (scale) => {
  const [w, h] = [width * scale, 150 * scale];
  const strip = await sharp(join(scenes, 'dusk.webp')).extract({ left: 0, top: 1066, width: 2560, height: 534 }).resize(w, h).ensureAlpha().toBuffer();
  const fade = svg(w, h, `<defs><linearGradient id="f" x2="0" y2="1"><stop stop-opacity="0"/><stop offset=".6"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#f)"/>`);
  return sharp(strip).composite([{ input: fade, blend: 'dest-in' }]).png().toBuffer();
};
for (const [scale, name] of [[1, 'dmg-background.png'], [2, 'dmg-background@2x.png']]) {
  await sharp(dmg(scale))
    .composite([{ input: await village(scale), left: 0, top: 350 * scale }])
    .withMetadata({ density: 72 * scale })
    .png()
    .toFile(join(darwin, name));
}
console.log('Installer artwork regenerated.');
