export function formatNativeChatFileReference(filePath: string): string {
  if (!/[\s@]/.test(filePath) && !/^["']/.test(filePath)) {
    return `@${filePath}`
  }
  if (!filePath.includes('"')) {
    return `@"${filePath}"`
  }
  if (!filePath.includes("'")) {
    return `@'${filePath}'`
  }
  const escaped = filePath.replace(/"/g, '\\"')
  return `@"${escaped}"`
}

export function promptTokens(line: string): string[] {
  return line.match(/@"(?:\\"|[^"])*"|@'[^']*'|\s+|\S+/g) ?? []
}

export function mentionedFileTokens(value: string) {
  return new Set(value.split("\n").flatMap(promptTokens).filter(token => token.startsWith("@")))
}
