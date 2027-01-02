import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import sharp from 'sharp';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

test('icon variants use the Ibex mark across desktop and phone platforms', () => {
  const sources = {
    'icon.svg': 'viewBox="0 0 100 100"',
    'icon-full.svg': 'viewBox="0 0 100 100"',
    'icon-small.svg': 'viewBox="0 0 100 100"',
    'icon-ibex.svg': 'viewBox="0 0 100 100"',
    'icon-mono.svg': 'viewBox="0 0 100 100"',
  };
  for (const [file, viewBox] of Object.entries(sources)) {
    const source = read('../apps/desktop/packaging/' + file);
    assert.ok(source.startsWith('<svg '), file);
    assert.ok(source.includes(viewBox), file);
    assert.ok(source.trimEnd().endsWith('</svg>'), file);
  }
  const ibex = read('../apps/desktop/packaging/icon-ibex.svg');
  assert.match(ibex, /fill="#252428"/);
  const geometry = source => source.match(/<path [^>]* d="([^"]+)"/)[1];
  for (const file of ['icon.svg', 'icon-full.svg']) {
    const source = read('../apps/desktop/packaging/' + file);
    assert.ok(source.includes('fill="#f6f1e6"'));
    assert.equal(geometry(source), geometry(ibex));
  }
  const mac = read('./gen-macos-icon.mjs');
  const windows = read('./gen-windows-icon.mjs');
  const remote = read('./gen-remote-icons.mjs');
  const brand = read('./gen-brand-assets.mjs');
  assert.match(mac, /icon-ibex\.svg/);
  assert.match(mac, /ibex\.png/);
  assert.match(mac, /icon-small\.svg/);
  assert.match(windows, /icon-full\.svg/);
  assert.match(windows, /icon-small\.svg/);
  assert.match(remote, /icon-full\.svg/);
  assert.match(brand, /icon-mono\.svg/);
  assert.match(brand, /tovvu\.png/);
  assert.match(brand, /frontend', 'public'/);
});

test('Icon Composer uses an ivory base with a separate Ibex layer', () => {
  const icon = JSON.parse(read('../apps/desktop/packaging/darwin/icon.icon/icon.json'));
  assert.deepEqual(icon.fill['linear-gradient'], ['srgb:0.96471,0.94510,0.90196,1.00000','srgb:0.96078,0.94118,0.89804,1.00000']);
  assert.equal(icon.groups[0].layers[0].name, 'Ibex');
  assert.equal(icon.groups[0].layers[0]['image-name'], 'ibex.png');
  assert.equal(icon.groups[0].layers[0].glass, false);
  assert.equal(icon.groups[0].shadow.kind, 'none');
});

test('website assets keep using their separate existing logo source', () => {
  assert.match(read('./gen-web-assets.mjs'), /assetsDir, 'site-logo\.svg'/);
});

test('the horn, face and ivory eye fit inside the tile at desktop and phone sizes', async () => {
  for (const file of ['../apps/desktop/packaging/icon.svg', '../apps/desktop/packaging/icon-full.svg', '../apps/web/src/assets/site-logo.svg']) {
    const { data, info } = await sharp(Buffer.from(read(file))).resize(100, 100).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixel = (x, y) => data[(y * info.width + x) * info.channels];
    assert.ok(pixel(18, 12) > 210, file);
    assert.ok(pixel(7, 52) < 70, file);
    assert.ok(pixel(74, 46) < 70, file);
    assert.ok(pixel(79, 47) > 210, file);
    assert.ok(pixel(53, 90) < 70, file);
  }
});
