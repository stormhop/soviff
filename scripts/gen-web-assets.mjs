import sharp from 'sharp';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconPath = join(root, 'apps', 'desktop', 'packaging', 'icon.svg');
const assetsDir = join(root, 'apps', 'web', 'src', 'assets');
const publicDir = join(root, 'apps', 'web', 'public');

mkdirSync(assetsDir, { recursive: true });
mkdirSync(publicDir, { recursive: true });

const iconSvg = readFileSync(iconPath);

await sharp(iconSvg).resize(128, 128).png().toFile(join(assetsDir, 'logo.png'));
await sharp(iconSvg).resize(32, 32).png().toFile(join(publicDir, 'favicon-32.png'));
await sharp(iconSvg).resize(180, 180).png().toFile(join(publicDir, 'apple-touch-icon.png'));

const iconOverlay = await sharp(iconSvg).resize(210, 210).png().toBuffer();

const ogBackground = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#141311"/>
      <stop offset="55%" stop-color="#192825"/>
      <stop offset="100%" stop-color="#171614"/>
    </linearGradient>
    <radialGradient id="amber" cx="85%" cy="18%" r="55%">
      <stop offset="0%" stop-color="#ffc400" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#ffc400" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="pine" cx="12%" cy="90%" r="55%">
      <stop offset="0%" stop-color="#4fb39a" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#4fb39a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#amber)"/>
  <rect width="1200" height="630" fill="url(#pine)"/>
  <rect x="44" y="44" width="1112" height="542" rx="22" fill="none" stroke="#ece8e1" stroke-opacity="0.12"/>
  <text x="96" y="138" fill="#4fb39a" font-family="ui-monospace, Menlo, monospace" font-size="22" font-weight="600" letter-spacing="3">SOVIFF.DEV · LOCAL-FIRST AGENTIC IDE</text>
  <text x="96" y="292" fill="#ece8e1" font-family="Impact, Arial Narrow, sans-serif" font-size="136" letter-spacing="2">ONE WINDOW.</text>
  <text x="96" y="366" fill="#cbc5b9" font-family="system-ui, -apple-system, sans-serif" font-size="31">Run Codex, Claude Code and Antigravity side by side</text>
  <text x="96" y="410" fill="#cbc5b9" font-family="system-ui, -apple-system, sans-serif" font-size="31">in Git worktrees. Review diffs and ship PRs locally.</text>
  <rect x="96" y="468" width="214" height="44" rx="8" fill="#1f3a33" stroke="#4fb39a" stroke-opacity="0.45"/>
  <text x="120" y="497" fill="#6ac7ad" font-family="ui-monospace, Menlo, monospace" font-size="19" font-weight="600">macOS 15+ · Go</text>
  <rect x="328" y="468" width="292" height="44" rx="8" fill="#24231f" stroke="#ece8e1" stroke-opacity="0.16"/>
  <text x="352" y="497" fill="#ece8e1" font-family="ui-monospace, Menlo, monospace" font-size="19">No account · No cloud</text>
  <text x="96" y="556" fill="#8f887b" font-family="ui-monospace, Menlo, monospace" font-size="19">github.com/stormhop/soviff</text>
</svg>`;

await sharp(Buffer.from(ogBackground))
  .composite([{ input: iconOverlay, left: 892, top: 204 }])
  .png()
  .toFile(join(publicDir, 'og.png'));

console.log('wrote logo.png, favicon-32.png, apple-touch-icon.png, og.png');
