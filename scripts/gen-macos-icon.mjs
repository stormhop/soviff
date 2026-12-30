import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const packaging = join(import.meta.dirname, '..', 'apps', 'desktop', 'packaging');
const assets = join(packaging, 'darwin', 'icon.icon', 'Assets');
const tile = readFileSync(join(packaging, 'icon.svg'), 'utf8')
  .replace('viewBox="0 0 1254 1254"', 'viewBox="37 51 1163 1152" preserveAspectRatio="none"');
const foreground = tile.replace('clip-path="url(#tile)"', '').replace('fill="url(#sun)"', 'fill="none"');
if (!tile.includes('viewBox="37 51 1163 1152"') || !foreground.includes('fill="none"') || foreground.includes('clip-path='))
  throw new Error('Check the icon.svg tile, background and mask before exporting macOS icons.');
mkdirSync(assets, { recursive: true });
await sharp(Buffer.from(foreground)).png().toFile(join(assets, 'owl.png'));

const temp = mkdtempSync(join(tmpdir(), 'soviff-icon-'));
try {
  const iconset = join(temp, 'icon.iconset');
  mkdirSync(iconset);
  for (const points of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = points * scale;
      const margin = Math.floor(pixels * 100 / 1024);
      const size = pixels - 2 * margin;
      const suffix = scale === 2 ? '@2x' : '';
      await sharp(Buffer.from(tile)).resize(size, size)
        .extend({ top: margin, bottom: margin, left: margin, right: margin, background: '#00000000' })
        .png().toFile(join(iconset, `icon_${points}x${points}${suffix}.png`));
    }
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(packaging, 'icon.icns')], { stdio: 'inherit' });
} finally {
  rmSync(temp, { recursive: true, force: true });
}
