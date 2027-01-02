import { readFileSync } from 'node:fs';

export const ibexBox = '0 0 412 412';
const source = readFileSync(new URL('../apps/desktop/packaging/icon-ibex.svg', import.meta.url), 'utf8');
const ibexPath = source.match(/<path [^>]* d="([^"]+)"/)[1];

export function ibex({ lift = 0, fill = '#252428' } = {}) {
  return `<path fill="${fill}" fill-rule="evenodd" d="${ibexPath}" transform="translate(0 ${lift})"/>`;
}
