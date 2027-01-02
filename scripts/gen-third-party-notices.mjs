import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps/desktop');
const frontend = join(desktop, 'frontend');
const output = process.argv[2];
if (!output) {
  console.error('usage: gen-third-party-notices.mjs <output-file>');
  process.exit(1);
}

const licenseFiles = (dir) =>
  readdirSync(dir)
    .filter((name) => /^(licen[sc]e|copying|notice)([.-]|$)/i.test(name))
    .sort()
    .map((name) => readFileSync(join(dir, name), 'utf8').trim());

const repositoryURL = (value) => {
  const url = typeof value === 'string' ? value : value?.url;
  if (!url) return '';
  const cleaned = url.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/\.git$/, '');
  return /^https?:/.test(cleaned) ? cleaned : `https://github.com/${cleaned.replace(/^github:/, '')}`;
};

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(frontend, 'package-lock.json'), 'utf8'));
  const found = new Map();
  for (const [path, entry] of Object.entries(lock.packages)) {
    const dir = join(frontend, path);
    if (!path || entry.dev || entry.link) continue;
    if (!existsSync(join(dir, 'package.json'))) {
      if (entry.optional || entry.peer) continue;
      throw new Error(`${path} is not installed. Run npm ci in apps/desktop/frontend.`);
    }
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const texts = licenseFiles(dir);
    const license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? '';
    if (!license && !texts.length) throw new Error(`${pkg.name} declares no license`);
    found.set(`${pkg.name}@${pkg.version}`, {
      name: `${pkg.name} ${pkg.version}`,
      license: license || 'See the text below',
      source: repositoryURL(pkg.repository) || `https://www.npmjs.com/package/${pkg.name}`,
      texts,
    });
  }
  return [...found.values()];
}

function goModules() {
  const format = '{{with .Module}}{{if not .Main}}{{.Path}}\t{{.Version}}\t{{.Dir}}{{end}}{{end}}';
  const listed = execFileSync('go', ['list', '-deps', '-tags', 'production', '-f', format, '.', './cmd/soviff'], {
    cwd: desktop,
    encoding: 'utf8',
  });
  const modules = [...new Set(listed.split('\n').filter(Boolean))].map((line) => {
    const [path, version, dir] = line.split('\t');
    const texts = licenseFiles(dir);
    if (!texts.length) throw new Error(`${path} has no license file`);
    return { name: `${path} ${version}`, license: 'See the text below', source: `https://pkg.go.dev/${path}`, texts };
  });
  const goRoot = execFileSync('go', ['env', 'GOROOT'], { cwd: desktop, encoding: 'utf8' }).trim();
  const goLicense = [join(goRoot, 'LICENSE'), join(goRoot, '..', 'LICENSE')].find(existsSync);
  if (!goLicense) throw new Error('The Go toolchain license was not found');
  modules.push({
    name: 'Go standard library',
    license: 'BSD-3-Clause',
    source: 'https://go.dev',
    texts: [readFileSync(goLicense, 'utf8').trim()],
  });
  return modules;
}

const rule = '='.repeat(80);
const section = ({ name, license, source, texts }) =>
  [rule, name, `License: ${license}`, `Source: ${source}`, '', ...texts.flatMap((text) => [text, ''])].join('\n');
const byName = (a, b) => a.name.localeCompare(b.name, 'en');
const packages = npmPackages().sort(byName);
const modules = goModules().sort(byName);
const notices = ['agents', 'fonts', 'speech'].map((name) => readFileSync(join(frontend, 'public', name, 'THIRD_PARTY_NOTICES.md'), 'utf8').trim());

writeFileSync(
  output,
  [
    'npm packages, Go modules, icons, fonts and the speech model distributed with Soviff',
    '',
    ...packages.map(section),
    ...modules.map(section),
    ...notices.flatMap((text) => [rule, text]),
    '',
  ].join('\n'),
);
console.log(`${output}: ${packages.length} npm packages, ${modules.length} Go modules`);
