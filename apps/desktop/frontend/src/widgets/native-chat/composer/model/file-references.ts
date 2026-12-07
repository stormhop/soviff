export function formatNativeChatFileReference(filePath: string): string {
  if (!/[\s@]/.test(filePath) && !/^["']/.test(filePath)) {
    return `@${filePath}`;
  }
  if (!filePath.includes('"')) {
    return `@"${filePath}"`;
  }
  if (!filePath.includes("'")) {
    return `@'${filePath}'`;
  }
  const escaped = filePath.replace(/"/g, '\\"');
  return `@"${escaped}"`;
}

export function formatNativeChatImageReference(index: number): string {
  return `[Image #${index}]`;
}

export function promptTokens(line: string): string[] {
  return (
    line.match(/\[Image #\d+\]|@"(?:\\"|[^"])*"|@'[^']*'|\s+|\S+/g) ?? []
  );
}

export function mentionedFileTokens(value: string) {
  return new Set(
    value
      .split("\n")
      .flatMap(promptTokens)
      .filter((token) => token.startsWith("@")),
  );
}

export function appendInlineReference(prompt: string, token: string): string {
  if (!token) return prompt;
  if (prompt && !/\s$/.test(prompt)) {
    return `${prompt} ${token} `;
  }
  return `${prompt}${token} `;
}

export function removeImageReferenceToken(
  prompt: string,
  removedIndex: number,
): string {
  const target = formatNativeChatImageReference(removedIndex);
  const stripped = prompt
    .replace(new RegExp(` ?${target.replace(/[[\]#]/g, "\\$&")} ?`, "g"), (match) =>
      match.startsWith(" ") && match.endsWith(" ") ? " " : "",
    )
    .replace(/\[Image #(\d+)\]/g, (full, num) => {
      const current = Number(num);
      return current > removedIndex
        ? formatNativeChatImageReference(current - 1)
        : full;
    });
  return stripped.trim() === "" ? "" : stripped;
}
