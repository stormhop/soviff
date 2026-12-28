import { isAbsoluteFilePath } from "../../../../shared/lib/local-path";

export function formatNativeChatFileReference(path: string) {
  const plain = !/[\s@]|^["']/.test(path);
  if (plain) return "@" + path;
  const quote = path.includes('"') && !path.includes("'") ? "'" : '"';
  return "@" + quote + path.replaceAll(quote, "\\" + quote) + quote;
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

export function shortenStoredReferences(
  text: string,
  attachments: { kind: string; path?: string; label?: string }[] = [],
) {
  return attachments.reduce(
    (result, { kind, path, label }) =>
      (kind === "file" || kind === "folder") && label && isAbsoluteFilePath(path)
        ? result.replaceAll(formatNativeChatFileReference(path!), () => formatNativeChatFileReference(label))
        : result,
    text,
  );
}
