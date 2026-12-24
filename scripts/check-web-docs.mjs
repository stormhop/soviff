import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCS_SECTIONS, docsSectionPages } from '../apps/web/docs.sidebar.mjs';
import { SITE_BASE_PATH } from '../apps/web/site.config.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'apps/web');
const dist = join(web, 'dist');
const content = join(web, 'src/content/docs');
const shots = join(web, 'src/assets/screenshots');
const errors = [];

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);
const read = file => readFileSync(file, 'utf8');
const ids = new Map();
function idsOf(file) {
  if (!ids.has(file)) ids.set(file, new Set([...read(file).matchAll(/\bid="([^"]+)"/g)].map(match => match[1])));
  return ids.get(file);
}
function built(path) {
  const clean = decodeURIComponent(path).replace(/^\/+|\/+$/g, '');
  return [join(dist, clean, 'index.html'), join(dist, clean)].find(file => existsSync(file) && /\.[a-z0-9]+$/i.test(file));
}

if (!existsSync(dist)) {
  console.error('Run npm run web:build first.');
  process.exit(1);
}

const pages = walk(content).filter(file => /\.mdx?$/.test(file));
const listed = new Set(DOCS_SECTIONS.flatMap(section => [section.link, ...docsSectionPages(section).map(page => page.link)]));
for (const link of listed) if (link.startsWith('/') && !built(link)) errors.push(`Sidebar links to a missing page: ${link}`);
for (const file of pages) {
  const link = `/${relative(content, file).replace(/(^|\/)index\.mdx?$/, '$1').replace(/\.mdx?$/, '/')}`;
  if (link.startsWith('/docs/') && link !== '/docs/' && !listed.has(link)) errors.push(`Page is not in the sidebar: ${link}`);
}

for (const file of walk(dist).filter(path => path.endsWith('.html'))) {
  const page = relative(dist, file);
  for (const [, path, hash] of read(file).matchAll(/\bhref="(\/(?!\/)[^"#?]*)(?:\?[^"#]*)?(?:#([^"]*))?"/g)) {
    const inside = path === SITE_BASE_PATH || path.startsWith(`${SITE_BASE_PATH}/`);
    const target = inside && built(path.slice(SITE_BASE_PATH.length));
    if (!target) errors.push(`${page} links to a missing page: ${path}`);
    else if (hash && target.endsWith('.html') && !idsOf(target).has(decodeURIComponent(hash))) errors.push(`${page} links to a missing heading: ${path}#${hash}`);
  }
}

const used = new Set([...pages, join(root, 'README.md')].flatMap(file => [...read(file).matchAll(/screenshots\/([\w-]+\.png)/g)].map(match => match[1])));
for (const name of readdirSync(shots)) if (!used.has(name)) errors.push(`Unused screenshot: ${name}`);

for (const error of new Set(errors)) console.error(error);
if (errors.length) process.exit(1);
console.log(`Checked ${pages.length} pages and ${used.size} screenshots.`);
