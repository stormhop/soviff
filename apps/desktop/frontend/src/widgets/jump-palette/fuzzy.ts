export type TextRange = { start: number; end: number };
export type FieldMatch = { score: number; ranges: TextRange[] };

type Word = { text: string; start: number };
type Folded = { text: string; offsets: number[]; words: Word[] };

const cache = new Map<string, Folded>();

function fold(source: string): Folded {
  const cached = cache.get(source);
  if (cached) return cached;
  let text = "";
  const offsets: number[] = [];
  const starts: number[] = [];
  let previous = "";
  let index = 0;
  for (const char of source) {
    const plain = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    const letter = /[\p{L}\p{N}]/u.test(char);
    const camel = /\p{Lu}/u.test(char) && /\p{Ll}/u.test(previous);
    if (letter && (camel || !/[\p{L}\p{N}]/u.test(previous))) starts.push(text.length);
    for (let i = 0; i < plain.length; i++) offsets.push(index);
    text += plain;
    index += char.length;
    previous = char;
  }
  offsets.push(source.length);
  const words = starts.map((start, i) => ({
    start,
    text: text.slice(start, starts[i + 1]).match(/^[\p{L}\p{N}]+/u)?.[0] ?? "",
  }));
  if (cache.size > 20_000) cache.clear();
  const folded = { text, offsets, words };
  cache.set(source, folded);
  return folded;
}

function oneEditApart(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let head = 0;
  while (head < a.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < Math.min(a.length, b.length) - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  const left = a.slice(head, a.length - tail);
  const right = b.slice(head, b.length - tail);
  if (left.length <= 1 && right.length <= 1) return true;
  return left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0];
}

function initials(folded: Folded, term: string) {
  for (let from = 0; from + term.length <= folded.words.length; from++) {
    const run = folded.words.slice(from, from + term.length);
    if (run.every((word, i) => word.text[0] === term[i])) return run;
  }
}

export function matchTerm(source: string, term: string): FieldMatch | null {
  const folded = fold(source);
  const range = (start: number, length: number): TextRange => ({
    start: folded.offsets[start],
    end: folded.offsets[start + length],
  });
  if (folded.text === term) return { score: 100, ranges: [range(0, term.length)] };
  const whole = folded.words.find((word) => word.text === term);
  if (whole) return { score: whole.start === 0 ? 92 : 86, ranges: [range(whole.start, term.length)] };
  const prefix = folded.words.find((word) => folded.text.startsWith(term, word.start));
  if (prefix) return { score: prefix.start === 0 ? 80 : 72, ranges: [range(prefix.start, term.length)] };
  const inside = folded.text.indexOf(term);
  if (inside >= 0) return { score: 50, ranges: [range(inside, term.length)] };
  if (term.length >= 2) {
    const run = initials(folded, term);
    if (run) return { score: 44, ranges: run.map((word) => range(word.start, 1)) };
  }
  if (term.length >= 4 && !/\d/.test(term)) {
    const typo = folded.words.find((word) => oneEditApart(word.text, term));
    if (typo) return { score: 25, ranges: [range(typo.start, typo.text.length)] };
  }
  return null;
}

export function queryTerms(query: string) {
  const plain = query.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  return [...new Set(plain.split(/\s+/).filter(Boolean))];
}

export function joinRanges(ranges: TextRange[]) {
  const joined: TextRange[] = [];
  for (const next of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = joined.at(-1);
    if (last && next.start <= last.end) last.end = Math.max(last.end, next.end);
    else joined.push({ ...next });
  }
  return joined;
}
