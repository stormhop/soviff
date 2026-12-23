import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');
const source = join(desktop, 'packaging', 'icon.png');
const target = join(desktop, 'packaging', 'icon.ico');
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];

const images = await Promise.all(sizes.map((size) => sharp(source).resize(size, size).png().toBuffer()));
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
