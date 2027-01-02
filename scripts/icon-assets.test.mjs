import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

test('icon variants are packaged with the matching generator', () => {
  const sources = {
    'icon.svg': 'viewBox="-12.136 -12.136 124.272 124.272"',
    'icon-full.svg': 'viewBox="0 0 100 100"',
    'icon-small.svg': 'viewBox="0 0 100 100"',
    'icon-owl.svg': 'viewBox="0 0 100 100"',
    'icon-mono.svg': 'viewBox="0 7 100 100"',
  };
  for (const [file, viewBox] of Object.entries(sources)) {
    const source = read('../apps/desktop/packaging/' + file);
    assert.ok(source.startsWith('<svg '), file);
    assert.ok(source.includes(viewBox), file);
    assert.ok(source.trimEnd().endsWith('</svg>'), file);
  }
  const windows = read('./gen-windows-icon.mjs');
  const mac = read('./gen-macos-icon.mjs');
  const remote = read('./gen-remote-icons.mjs');
  const brand = read('./gen-brand-assets.mjs');
  assert.match(windows, /icon-full\.svg/);
  assert.match(windows, /icon-small\.svg/);
  assert.match(mac, /icon-owl\.svg/);
  assert.match(mac, /icon-small\.svg/);
  assert.match(remote, /icon-full\.svg/);
  assert.match(brand, /icon-mono\.svg/);
  assert.match(brand, /frontend', 'public'/);
});

test('Icon Composer uses the dark app background and a separate owl layer', () => {
  const icon = JSON.parse(read('../apps/desktop/packaging/darwin/icon.icon/icon.json'));
  const fill = icon.fill['linear-gradient'];
  assert.deepEqual(fill, [
    'srgb:0.16078,0.14118,0.12157,1.00000',
    'srgb:0.08627,0.07451,0.05882,1.00000',
    'srgb:0.05098,0.04314,0.03529,1.00000',
  ]);
  assert.equal(icon.groups[0].layers[0]['image-name'], 'owl.png');
  assert.equal(icon.groups[0].layers[0].glass, false);
  assert.equal(icon.groups[0].shadow.kind, 'none');
});

test('website assets keep using their separate existing logo source', () => {
  assert.match(read('./gen-web-assets.mjs'), /assetsDir, 'site-logo\.svg'/);
});
