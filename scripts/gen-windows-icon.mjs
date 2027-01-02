import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');
const packaging = join(desktop, 'packaging');
const source = join(packaging, 'icon-full.svg');
const small = join(packaging, 'icon-small.svg');
const target = join(desktop, 'packaging', 'icon.ico');
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];

const largeSvg = readFileSync(source);
const smallSvg = readFileSync(small);
if (!largeSvg.toString().startsWith('<svg ') || !smallSvg.toString().startsWith('<svg '))
  throw new Error('Unexpected Windows icon SVG source.');
await sharp(largeSvg).resize(1024, 1024).png().toFile(join(packaging, 'icon.png'));
const images = await Promise.all(sizes.map((size) => sharp(size <= 32 ? smallSvg : largeSvg).resize(size, size).png().toBuffer()));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, index) => {
  const entry = 6 + 16 * index;
  header.writeUInt8(size % 256, entry);
  header.writeUInt8(size % 256, entry + 1);
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(images[index].length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += images[index].length;
});
writeFileSync(target, Buffer.concat([header, ...images]));
execFileSync('go', ['run', './packaging/windows/resources'], { cwd: desktop, stdio: 'inherit' });

console.log('wrote icon.ico, rsrc_windows_amd64.syso, rsrc_windows_arm64.syso');
