import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '../apps/desktop/frontend/public/notification-sounds');
const rate = 48000;
const tau = Math.PI * 2;

const tone = ({ at = 0, from, to = from, glide = 0.05, decay, gain = 1, attack = 0.004, partials = [[1, 1]] }) => (t) => {
  const x = t - at;
  if (x < 0) return 0;
  const phase = tau * (to * x + (from - to) * glide * (1 - Math.exp(-x / glide)));
  const envelope = Math.min(1, x / attack) * Math.exp(-x / decay);
  return gain * envelope * partials.reduce((sum, [ratio, level]) => sum + level * Math.sin(phase * ratio) * Math.exp((-x * (ratio - 1)) / decay), 0);
};
const mix = (...voices) => (t) => voices.reduce((sum, voice) => sum + voice(t), 0);
const glass = [[1, 1], [2.76, 0.32], [5.4, 0.12]];
const wood = [[1, 1], [3.9, 0.35], [9.2, 0.1]];
const soft = [[1, 1], [2, 0.18], [3, 0.05]];

const sounds = {
  chime: [1.1, mix(tone({ from: 880, decay: 0.3, partials: glass }), tone({ at: 0.11, from: 1318.5, decay: 0.34, gain: 0.8, partials: glass }))],
  drop: [0.45, tone({ from: 420, to: 1150, glide: 0.06, decay: 0.08 })],
  hoot: [0.95, mix(tone({ from: 370, to: 330, glide: 0.08, decay: 0.09, attack: 0.03, partials: soft }), tone({ at: 0.24, from: 392, to: 311, glide: 0.16, decay: 0.2, attack: 0.045, partials: soft }))],
  knock: [0.45, mix(tone({ from: 540, decay: 0.035, attack: 0.001, partials: wood }), tone({ at: 0.13, from: 610, decay: 0.045, attack: 0.001, partials: wood }))],
  pulse: [0.7, mix(...[0, 0.12, 0.24].map((at, i) => tone({ at, from: 587.3, decay: 0.07, gain: 1 - i * 0.27, partials: soft })))],
  rise: [1, mix(...[523.3, 659.3, 784, 1046.5].map((from, i) => tone({ at: i * 0.075, from, decay: 0.2, gain: 0.7, partials: soft })))],
};

mkdirSync(out, { recursive: true });
for (const file of readdirSync(out)) rmSync(join(out, file));
for (const [name, [seconds, voice]] of Object.entries(sounds)) {
  const samples = Float64Array.from({ length: Math.round(seconds * rate) }, (_, i) => voice(i / rate) * Math.min(1, (seconds - i / rate) / 0.03));
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  const pcm = Buffer.alloc(samples.length * 2);
  samples.forEach((value, i) => pcm.writeInt16LE(Math.round((value / peak) * 0.7 * 32767), i * 2));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', '-', '-map_metadata', '-1', '-b:a', '96k', join(out, `${name}.mp3`)], { input: pcm });
}
