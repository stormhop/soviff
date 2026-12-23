import type { Workspace } from "./generated-workspace";
import emojiRegex from "emoji-regex";
import shortcodes from "emojibase-data/en/shortcodes/emojibase.json";

let shortcodeIndex: Map<string, string> | undefined;
export function displayName(name: string) {
  return name.replace(/:([a-z0-9_+-]+):/gi, (original, code: string) => {
    if (!shortcodeIndex) {
      shortcodeIndex = new Map();
      for (const [hex, aliases] of Object.entries(shortcodes)) {
        const emoji = String.fromCodePoint(...hex.split("-").map((n) => parseInt(n, 16)));
        for (const alias of typeof aliases === "string" ? [aliases] : aliases)
          shortcodeIndex.set(alias, emoji);
      }
    }
    return shortcodeIndex.get(code.toLowerCase()) ?? original;
  });
}

export function splitWorkspaceName(value: string) {
  const title = displayName(value).trim();
  const first = emojiRegex().exec(title);
  const emoji = first?.index === 0 && title !== first[0] ? first[0] : "";
  return { emoji, name: title.slice(emoji.length).trim() };
}

export function workspaceLabel(workspace: Pick<Workspace, "displayName" | "isMain" | "path">, projectName?: string) {
  const name = displayName(workspace.displayName);
  const [parent, folder] = (workspace.path ?? "").split(/[\\/]/).filter(Boolean).slice(-2);
  const ambiguous = !workspace.isMain && name === folder && name.toLowerCase() === projectName?.toLowerCase();
  return ambiguous ? parent + "/" + folder : name;
}
