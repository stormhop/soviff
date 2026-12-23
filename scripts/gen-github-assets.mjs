import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { owl, owlBox } from './lib-owl.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '.github/assets');
const scenes = join(root, 'apps/web/src/assets/scenes');
mkdirSync(out, { recursive: true });
const font = "'IBM Plex Sans', 'Helvetica Neue', Helvetica, sans-serif";

async function banner({ file, width, height, crop, bird, title, lines, x, y }) {
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="${font}">
    <defs><linearGradient id="shade"><stop stop-color="#0d1715" stop-opacity=".8"/><stop offset=".75" stop-color="#0d1715" stop-opacity="0"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#shade)"/>
    <text x="${x}" y="${y}" font-size="${title}" font-weight="700" letter-spacing="-3" fill="#fff5e7">Soviff</text>
    ${lines.map((line, i) => `<text x="${x}" y="${y + title * 0.62 + i * title * 0.36}" font-size="${title * 0.26}" fill="${i ? '#a9c4ba' : '#ffc94d'}">${line}</text>`).join('')}
  </svg>`;
  const owlImage = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bird.size}" height="${bird.size}" viewBox="${owlBox}">${owl({ gaze: -1.4, lift: 0.4 })}</svg>`)).png().toBuffer();
  const scene = await sharp(join(scenes, 'night.webp')).extract(crop).resize(width, height).toBuffer();
  await sharp(scene)
    .composite([{ input: Buffer.from(text) }, { input: owlImage, left: bird.left, top: bird.top }])
    .png({ palette: true, quality: 92 })
    .toFile(join(out, file));
}

const lines = ['One window for your coding agents.', 'Codex, Claude Code and Antigravity, side by side in Git worktrees.'];
await banner({
  file: 'banner.png', width: 1600, height: 520, title: 150, lines, x: 96, y: 240,
  crop: { left: 0, top: 268, width: 2560, height: 832 },
  bird: { size: 250, left: 1230, top: 154 },
});
await banner({
  file: 'social-preview.png', width: 1280, height: 640, title: 150, lines: ['One window for your coding agents.', 'Codex, Claude Code, Antigravity.'], x: 88, y: 300,
  crop: { left: 400, top: 160, width: 2160, height: 1080 },
  bird: { size: 260, left: 930, top: 184 },
});
for (const [source, file] of [['chat', 'chat'], ['diff', 'review'], ['chats-panel', 'agents']]) {
  const input = process.argv[2] && join(process.argv[2], `${source}.png`);
  if (input) await sharp(input).resize(1800).png({ palette: true, quality: 90 }).toFile(join(out, `${file}.png`));
}
