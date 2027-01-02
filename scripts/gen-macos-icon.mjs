import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const packaging = join(import.meta.dirname, '..', 'apps', 'desktop', 'packaging');
const assets = join(packaging, 'darwin', 'icon.icon', 'Assets');
const tile = readFileSync(join(packaging, 'icon.svg'), 'utf8');
const small = readFileSync(join(packaging, 'icon-small.svg'), 'utf8');
const foreground = readFileSync(join(packaging, 'icon-ibex.svg'), 'utf8');
for (const [source, viewBox] of [[tile, 'viewBox="0 0 100 100"'], [small, 'viewBox="0 0 100 100"'], [foreground, 'viewBox="0 0 100 100"']]) {
  if (!source.startsWith('<svg ') || !source.includes(viewBox) || !source.includes('</svg>'))
    throw new Error('Check the SVG icon sources before exporting macOS icons.');
}
mkdirSync(assets, { recursive: true });
await sharp(Buffer.from(foreground)).png().toFile(join(assets, 'ibex.png'));

const temp = mkdtempSync(join(tmpdir(), 'tovvu-icon-'));
try {
  const iconset = join(temp, 'icon.iconset');
  mkdirSync(iconset);
  for (const points of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = points * scale;
      const suffix = scale === 2 ? '@2x' : '';
      const source = pixels <= 32 ? small : tile;
      const inset = Math.round(pixels * 100 / 1024);
      const side = pixels - 2 * inset;
      await sharp(Buffer.from(source)).resize(side, side)
        .extend({ top: inset, bottom: inset, left: inset, right: inset, background: '#0000' })
        .png().toFile(join(iconset, `icon_${points}x${points}${suffix}.png`));
    }
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(packaging, 'icon.icns')], { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}
