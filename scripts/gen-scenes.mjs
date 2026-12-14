import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'apps', 'web', 'src', 'assets', 'scenes');

const W = 1600;
const H = 1000;

const random = seed => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

const toRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const toHex = rgb => `#${rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, t) => toHex(toRgb(a).map((v, i) => v + (toRgb(b)[i] - v) * t));
const shade = (hex, amount) => toHex(toRgb(hex).map(v => (amount >= 0 ? v + (255 - v) * amount : v * (1 + amount))));
const f = n => n.toFixed(1);

const gradientAt = (stops, t) => {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      return mix(c0, c1, (t - t0) / (t1 - t0));
    }
  }
  return stops[stops.length - 1][1];
};

const palettes = {
  dusk: {
    seed: 42,
    sky: [
      [0, '#162523'],
      [0.24, '#213a36'],
      [0.46, '#485b52'],
      [0.64, '#b8824c'],
      [0.8, '#f0b654'],
      [0.95, '#ffcf70'],
    ],
    sun: { x: 1200, y: 585, r: 96, core: '#ffd452', glow: '#ffc43d' },
    clouds: { top: '#7f8c81', bottom: '#f5be78' },
    ridges: ['#3d4a44', '#26312d', '#181412'],
    rim: '#ffcb74',
    lit: 0.14,
    stars: 26,
    moon: false,
  },
  night: {
    seed: 733,
    sky: [
      [0, '#0a1211'],
      [0.32, '#112220'],
      [0.6, '#1c3531'],
      [0.84, '#2c4a43'],
    ],
    sun: { x: 1210, y: 250, r: 58, core: '#fff2cf', glow: '#f8dfa0' },
    clouds: { top: '#1d312e', bottom: '#2f4b44' },
    ridges: ['#1d2d29', '#141e1b', '#0d0b0a'],
    rim: '#82cbb5',
    lit: 0.24,
    texture: 0.16,
    stars: 110,
    moon: true,
  },
};

const pineRidge = (r, baseH, amp, stepMin, stepMax) => {
  let d = `M -40 ${H}`;
  let x = -40;
  const crests = [];
  while (x < W + 60) {
    const span = stepMin + r() * (stepMax - stepMin);
    const y = H - (baseH + Math.sin(x * 0.0032 + amp) * amp * 0.45 + r() * amp * 0.55);
    d += ` L ${f(x)} ${f(y)}`;
    if (r() < 0.72) {
      const treeH = 26 + r() * 44;
      const treeW = 14 + r() * 14;
      const tx = x + span * 0.45;
      d += ` L ${f(tx - treeW * 0.5)} ${f(y)} L ${f(tx - treeW * 0.22)} ${f(y - treeH * 0.42)} L ${f(tx - treeW * 0.36)} ${f(y - treeH * 0.4)} L ${f(tx)} ${f(y - treeH)} L ${f(tx + treeW * 0.36)} ${f(y - treeH * 0.4)} L ${f(tx + treeW * 0.22)} ${f(y - treeH * 0.42)} L ${f(tx + treeW * 0.5)} ${f(y)}`;
      crests.push({ x: tx, y: y - treeH, w: treeW * 1.4 });
    } else {
      crests.push({ x: x + span * 0.5, y, w: span * 0.6 });
    }
    x += span;
  }
  d += ` L ${W + 60} ${H} Z`;
  return { d, crests };
};

const cabins = (r, litChance) => {
  const windows = [];
  const roofs = [];
  let d = `M -40 ${H}`;
  let x = -40;
  while (x < W + 40) {
    const isPine = r() < 0.42;
    if (isPine) {
      const w = 28 + r() * 32;
      const top = H - (90 + r() * 120);
      const mid = H - 36;
      d += ` L ${f(x)} ${f(mid)} L ${f(x + w * 0.28)} ${f(mid - (mid - top) * 0.45)} L ${f(x + w * 0.14)} ${f(mid - (mid - top) * 0.42)} L ${f(x + w * 0.5)} ${f(top)} L ${f(x + w * 0.86)} ${f(mid - (mid - top) * 0.42)} L ${f(x + w * 0.72)} ${f(mid - (mid - top) * 0.45)} L ${f(x + w)} ${f(mid)}`;
      x += w * 0.82;
      continue;
    }
    const w = 84 + r() * 110;
    const top = H - (58 + r() * 88);
    d += ` L ${f(x)} ${f(top)}`;
    if (r() < 0.55) {
      const peak = top - 22 - r() * 24;
      d += ` L ${f(x + w / 2)} ${f(peak)}`;
      roofs.push({ x, w, top: peak + 8 });
    } else {
      const cx = x + w * (0.22 + r() * 0.45);
      const ch = 14 + r() * 18;
      d += ` L ${f(cx)} ${f(top)} L ${f(cx)} ${f(top - ch)} L ${f(cx + 12)} ${f(top - ch)} L ${f(cx + 12)} ${f(top)}`;
      roofs.push({ x, w, top });
    }
    d += ` L ${f(x + w)} ${f(top)}`;
    if (litChance > 0) {
      for (let wy = top + 18; wy < H - 18; wy += 28) {
        for (let wx = x + 14; wx < x + w - 20; wx += 24) {
          if (r() < litChance) windows.push({ x: wx, y: wy });
        }
      }
    }
    x += w + (r() < 0.45 ? 10 + r() * 28 : 4);
    d += ` L ${f(x)} ${H}`;
  }
  d += ` L ${W + 40} ${H} Z`;
  return { d, windows, roofs };
};

const stroke = (x, y, length, width, angle, color, opacity, bend = 0) => {
  const a = (angle * Math.PI) / 180;
  const dx = (Math.cos(a) * length) / 2;
  const dy = (Math.sin(a) * length) / 2;
  return `<path d="M ${f(x - dx)} ${f(y - dy)} Q ${f(x)} ${f(y + bend)} ${f(x + dx)} ${f(y + dy)}" stroke="${color}" stroke-width="${f(width)}" stroke-opacity="${opacity.toFixed(2)}" stroke-linecap="round" fill="none"/>`;
};

const painting = name => {
  const p = palettes[name];
  const r = random(p.seed);
  const sky = t => gradientAt(p.sky, t);
  const parts = [];

  const skyStrokes = [];
  for (let i = 0; i < 1050; i++) {
    const y = r() * 880 - 40;
    const x = r() * (W + 200) - 100;
    const base = sky(y / H);
    const color = shade(base, (r() - 0.5) * (p.texture ?? 0.26));
    skyStrokes.push(stroke(x, y, 120 + r() * 440, 5 + r() * 24, (r() - 0.5) * 6, color, 0.16 + r() * 0.36, (r() - 0.5) * 16));
  }

  const cloudStrokes = [];
  const clusters = [[280, 275, 310], [960, 210, 360], [1390, 385, 240], [640, 455, 220]];
  for (const [cx, cy, spread] of clusters) {
    const rows = 7;
    for (let row = 0; row < rows; row++) {
      const t = row / (rows - 1);
      const y = cy + 32 - t * 74;
      const width = spread * (1.24 - t * 0.72) * (0.85 + r() * 0.3);
      const offset = (r() - 0.5) * spread * 0.32;
      const color = mix(p.clouds.bottom, p.clouds.top, t);
      const count = 8 + Math.round(r() * 6);
      for (let i = 0; i < count; i++) {
        const x = cx + offset + (r() - 0.5) * width;
        cloudStrokes.push(stroke(x, y + (r() - 0.5) * 12, 40 + r() * width * 0.48, 12 + r() * 15, (r() - 0.5) * 5, shade(color, (r() - 0.5) * 0.14), 0.28 + r() * 0.36, (r() - 0.5) * 8));
      }
    }
  }

  const stars = [];
  for (let i = 0; i < p.stars; i++) {
    stars.push(`<circle cx="${f(r() * W)}" cy="${f(r() * (p.moon ? 540 : 340))}" r="${(0.7 + r() * 1.7).toFixed(2)}" fill="#fff5df" opacity="${(0.35 + r() * 0.55).toFixed(2)}"/>`);
  }

  const sunStrokes = [];
  for (let i = 0; i < 42; i++) {
    const a = r() * Math.PI * 2;
    const d = r() * p.sun.r * 0.8;
    sunStrokes.push(stroke(p.sun.x + Math.cos(a) * d, p.sun.y + Math.sin(a) * d, 30 + r() * 70, 6 + r() * 12, (r() - 0.5) * 30, shade(p.sun.core, p.moon ? -r() * 0.06 : (r() - 0.4) * 0.22), 0.38 + r() * 0.38));
  }

  const ridgeFar = pineRidge(random(p.seed + 7), 220, 95, 26, 52);
  const ridgeMid = pineRidge(random(p.seed + 31), 145, 78, 22, 46);
  const foreground = cabins(random(p.seed + 101), p.lit);

  const ridgeLayers = [
    { ...ridgeFar, color: p.ridges[0], glow: 0.45 },
    { ...ridgeMid, color: p.ridges[1], glow: 0.35 },
  ].map((layer, i) => {
    const daubs = [];
    for (let k = 0; k < 420; k++) {
      const y = H - r() * 340;
      daubs.push(stroke(r() * W, y, 22 + r() * 82, 4 + r() * 11, (r() - 0.5) * 32, shade(layer.color, (r() - 0.5) * 0.22), 0.22 + r() * 0.3));
    }
    const rim = layer.crests
      .filter(() => r() < 0.7)
      .map(c => stroke(c.x, c.y + 4, c.w, 2.5 + r() * 2.5, 0, p.rim, layer.glow * (0.4 + r() * 0.5)));
    return `
      <clipPath id="ridge-${i}"><path d="${layer.d}"/></clipPath>
      <path d="${layer.d}" fill="${layer.color}"/>
      <g clip-path="url(#ridge-${i})" filter="url(#bristle)">${daubs.join('')}${rim.join('')}</g>`;
  });

  const fgDaubs = [];
  for (let k = 0; k < 460; k++) {
    const y = H - r() * 260;
    fgDaubs.push(stroke(r() * W, y, 20 + r() * 86, 4 + r() * 12, (r() - 0.5) * 30 + (r() < 0.5 ? 0 : 90), shade(p.ridges[2], (r() - 0.5) * 0.25), 0.24 + r() * 0.34));
  }
  const fgRim = foreground.roofs
    .filter(() => r() < 0.85)
    .map(roof => stroke(roof.x + roof.w / 2, roof.top + 3, roof.w * 0.65, 3, 0, p.rim, 0.3));
  const fgWindows = foreground.windows.map(w => `<rect x="${f(w.x)}" y="${f(w.y)}" width="9" height="14" rx="1.5" fill="#ffd278" opacity="${(0.68 + r() * 0.32).toFixed(2)}"/>`);
  const fgSvg = `
    <clipPath id="fg-clip"><path d="${foreground.d}"/></clipPath>
    <path d="${foreground.d}" fill="${p.ridges[2]}"/>
    <g clip-path="url(#fg-clip)" filter="url(#bristle)">${fgDaubs.join('')}${fgRim.join('')}</g>
    ${fgWindows.length ? `<g filter="url(#glow)">${fgWindows.join('')}</g><g>${fgWindows.join('')}</g>` : ''}`;

  const branchInk = p.ridges[2];
  const branch = `
    <path d="M 1640 538 Q 1420 555 1245 588 Q 1120 612 1035 596" fill="none" stroke="${branchInk}" stroke-width="11" stroke-linecap="round"/>
    <path d="M 1390 558 Q 1340 520 1286 508" fill="none" stroke="${branchInk}" stroke-width="5.5" stroke-linecap="round"/>
    <path d="M 1210 594 Q 1165 628 1118 644" fill="none" stroke="${branchInk}" stroke-width="4.5" stroke-linecap="round"/>`;

  parts.push(`<rect x="-80" y="-80" width="${W + 160}" height="${H + 160}" fill="url(#sky)"/>`);
  parts.push(stars.join(''));
  parts.push(`<g filter="url(#bristle)">${skyStrokes.join('')}</g>`);
  parts.push(`<circle cx="${p.sun.x}" cy="${p.sun.y}" r="330" fill="url(#sunglow)"/>`);
  parts.push(`<circle cx="${p.sun.x}" cy="${p.sun.y}" r="${p.sun.r}" fill="${p.sun.core}"/>`);
  parts.push(`<g clip-path="url(#sunclip)" filter="url(#bristle)">${sunStrokes.join('')}</g>`);
  parts.push(`<g filter="url(#soft)">${cloudStrokes.join('')}</g>`);
  parts.push(ridgeLayers.join(''));
  parts.push(fgSvg);
  parts.push(branch);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="2688" height="1680" viewBox="-40 -25 ${W + 80} ${H + 50}">
  <defs>
    <linearGradient id="sky" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}">${p.sky.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>
    <radialGradient id="sunglow"><stop offset="0" stop-color="${p.sun.glow}" stop-opacity="0.72"/><stop offset="0.45" stop-color="${p.sun.glow}" stop-opacity="0.22"/><stop offset="1" stop-color="${p.sun.glow}" stop-opacity="0"/></radialGradient>
    <clipPath id="sunclip"><circle cx="${p.sun.x}" cy="${p.sun.y}" r="${p.sun.r}"/></clipPath>
    <filter id="bristle" filterUnits="userSpaceOnUse" x="-50" y="-50" width="${W + 100}" height="${H + 100}">
      <feTurbulence type="fractalNoise" baseFrequency="0.006 0.22" numOctaves="2" seed="${p.seed}" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="11" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="soft" filterUnits="userSpaceOnUse" x="-50" y="-50" width="${W + 100}" height="${H + 100}">
      <feTurbulence type="fractalNoise" baseFrequency="0.008 0.18" numOctaves="2" seed="${p.seed + 3}" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="15" xChannelSelector="R" yChannelSelector="G"/>
      <feGaussianBlur stdDeviation="0.7"/>
    </filter>
    <filter id="glow" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="6"/></filter>
    <filter id="canvas" filterUnits="userSpaceOnUse" x="-80" y="-80" width="${W + 160}" height="${H + 160}">
      <feTurbulence type="fractalNoise" baseFrequency="0.01 0.016" numOctaves="3" seed="${p.seed + 5}" result="wobble"/>
      <feDisplacementMap in="SourceGraphic" in2="wobble" scale="6.5" xChannelSelector="R" yChannelSelector="G" result="painted"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.004 0.07" numOctaves="4" seed="${p.seed + 9}" result="ridges"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="2" seed="${p.seed + 13}" result="weave"/>
      <feComposite in="ridges" in2="weave" operator="arithmetic" k1="0" k2="0.8" k3="0.35" k4="0" result="bump"/>
      <feDiffuseLighting in="bump" surfaceScale="4.5" diffuseConstant="1" lighting-color="#ffffff" result="light">
        <feDistantLight azimuth="235" elevation="48"/>
      </feDiffuseLighting>
      <feComponentTransfer in="light" result="relief">
        <feFuncR type="linear" slope="0.5" intercept="0.56"/>
        <feFuncG type="linear" slope="0.5" intercept="0.56"/>
        <feFuncB type="linear" slope="0.5" intercept="0.56"/>
      </feComponentTransfer>
      <feBlend in="painted" in2="relief" mode="multiply"/>
    </filter>
  </defs>
  <g filter="url(#canvas)">${parts.join('\n')}</g>
</svg>`;
};

mkdirSync(output, { recursive: true });
const only = process.argv.slice(2);
for (const name of Object.keys(palettes).filter(name => !only.length || only.includes(name))) {
  const started = Date.now();
  const path = join(output, `${name}.webp`);
  await sharp(Buffer.from(painting(name)), { limitInputPixels: false })
    .extract({ left: 64, top: 40, width: 2560, height: 1600 })
    .webp({ quality: 86, effort: 6 })
    .toFile(path);
  console.log('wrote', path, `${Date.now() - started} ms`);
}
