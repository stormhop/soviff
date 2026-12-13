import PreviewWorker from "./diff-preview.worker?worker";
import type { PreviewBlock } from "./preview-lines";
import type { DiskFile } from "../editor/document";
import { sectionQueue } from "./section-queue";

type Content = { original: DiskFile; modified: DiskFile };
const previews = new WeakMap<Content, { collapse: boolean; blocks: PreviewBlock[] }>();
const schedule = sectionQueue(1);
let worker: Worker | undefined;
let timer: number | undefined;

export function readPreview(content: Content, collapse: boolean) {
  const cached = previews.get(content);
  if (cached?.collapse === collapse) return cached.blocks;
}

export function preparePreview(content: Content, collapse: boolean, visible: boolean, signal: AbortSignal) {
  return schedule(signal, visible, async () => {
    const cached = readPreview(content, collapse);
    if (cached) return cached;
    const original = content.original.content;
    const modified = content.modified.content;
    if (original.length + modified.length > 512 * 1024) return;
    clearTimeout(timer);
    const blocks = await new Promise<PreviewBlock[] | undefined>((resolve) => {
      const current = (worker ??= new PreviewWorker());
      current.onmessage = ({ data }) => resolve(data);
      current.onerror = () => {
        current.terminate();
        worker = undefined;
        resolve(undefined);
      };
      current.postMessage({ original, modified, collapse });
    });
    timer = window.setTimeout(() => {
      worker?.terminate();
      worker = undefined;
    }, 30000);
    if (blocks) previews.set(content, { collapse, blocks });
    return blocks;
  });
}
