import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [arch, ...payload] = process.argv.slice(2);
if (!['amd64', 'arm64'].includes(arch) || payload.length !== 2) {
  throw new Error('usage: build-setup.mjs <amd64|arm64> <desktop.exe> <cli.exe>');
}
const size = payload.reduce((total, file) => total + statSync(resolve(here, file.replaceAll('\\', '/'))).size, 0);
const out = join(here, 'tmp');
mkdirSync(out, { recursive: true });
execFileSync('go', [
  'build', '-trimpath', '-buildvcs=false',
  '-ldflags', `-H=windowsgui -s -w -X main.payloadSize=${size}`,
  '-o', join(out, `setup-${arch}.exe`), './setup/cmd',
], { cwd: here, stdio: 'inherit', env: { ...process.env, GOOS: 'windows', GOARCH: arch, CGO_ENABLED: '0' } });
