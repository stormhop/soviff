import type { SearchAddon } from '@xterm/addon-search'

type SearchOptions = Parameters<SearchAddon['findNext']>[1]


export function safeFind(
  search: (term: string, options?: SearchOptions) => boolean,
  term: string,
  options?: SearchOptions
): boolean {
  try {
    return search(term, options)
  } catch (error) {
    if (isDecorationPositiveIntegerError(error)) {
      return false
    }
    throw error
  }
}

function isDecorationPositiveIntegerError(error: unknown): boolean {
  return error instanceof Error && /only accepts positive integers/i.test(error.message)
}
