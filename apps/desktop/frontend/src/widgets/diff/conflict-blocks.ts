export type ConflictBlock = {
  start: number;
  currentStart: number;
  currentEnd: number;
  incomingStart: number;
  incomingEnd: number;
  end: number;
};

export function conflictBlocks(text: string) {
  const blocks: ConflictBlock[] = [];
  let open: { start: number; width: number; currentStart: number; base?: number; split?: number; incomingStart?: number } | undefined;
  let incomplete = false;
  for (const match of text.matchAll(/^(<{7,}|\|{7,}|={7,}|>{7,})(?:[ \t][^\r\n]*)?\r?(?:\n|$)/gm)) {
    const marker = match[1];
    const start = match.index;
    const end = start + match[0].length;
    if (marker[0] === "<") {
      if (open) incomplete = true;
      open = { start, width: marker.length, currentStart: end };
    } else if (marker[0] === "=") {
      if (!open || marker.length !== open.width || match[0].trim() !== marker) continue;
      if (open.split !== undefined) incomplete = true;
      open.split = start;
      open.incomingStart = end;
    } else if (!open || marker.length !== open.width) {
      incomplete = true;
    } else if (marker[0] === "|") {
      if (open.base !== undefined || open.split !== undefined) incomplete = true;
      open.base = start;
    } else {
      if (open.split === undefined || open.incomingStart === undefined) incomplete = true;
      else blocks.push({
        start: open.start,
        currentStart: open.currentStart,
        currentEnd: open.base ?? open.split,
        incomingStart: open.incomingStart,
        incomingEnd: start,
        end,
      });
      open = undefined;
    }
  }
  return { blocks, incomplete: incomplete || !!open };
}

export function acceptConflict(text: string, block: ConflictBlock, choice: "current" | "incoming" | "both") {
  return (choice === "incoming" ? "" : text.slice(block.currentStart, block.currentEnd)) +
    (choice === "current" ? "" : text.slice(block.incomingStart, block.incomingEnd));
}
