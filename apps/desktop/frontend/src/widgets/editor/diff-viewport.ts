import { monaco } from "./monaco";

const buffer = 144;
const pending = new WeakMap<EventTarget, (editor: monaco.IDisposable) => void>();

export function disposeAfterScroll(scroll: EventTarget, editor: monaco.IDisposable) {
  const enqueue = pending.get(scroll);
  if (enqueue) return enqueue(editor);
  const batch = [editor];
  let timer: ReturnType<typeof setTimeout>;
  const flush = () => {
    clearTimeout(timer);
    scroll.removeEventListener("scroll", schedule);
    pending.delete(scroll);
    batch.forEach((item) => item.dispose());
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, 120);
  };
  pending.set(scroll, (item) => {
    if (batch.push(item) >= 12) flush();
    else schedule();
  });
  scroll.addEventListener("scroll", schedule, { passive: true });
  schedule();
}

export function fitDiffViewport(
  node: HTMLElement,
  scroll: HTMLElement,
  editor: monaco.editor.IStandaloneDiffEditor,
  sideBySide: () => boolean,
  collapse: boolean,
) {
  const track = node.parentElement!;
  const original = editor.getOriginalEditor();
  const modified = editor.getModifiedEditor();
  const sides = [original, modified];
  const header = track.closest("article")!.querySelector<HTMLElement>(".diff-section-header")!;
  let height = 0;
  let viewport = 0;
  let maxTop = 0;
  let top = 0;
  let syncing = false;
  let frame = 0;
  let revealFrame = 0;
  let revealCursor = false;
  let diffReady = editor.getLineChanges() !== null;
  let find: HTMLElement | null = null;
  const offset = () => scroll.getBoundingClientRect().top - track.getBoundingClientRect().top;
  const placeFind = () => {
    if (!find?.isConnected) return;
    const y = Math.max(0, Math.min(height - find.offsetHeight, offset() + header.offsetHeight - top));
    find.style.translate = "0 " + y + "px";
  };
  const focus = (event: FocusEvent) => {
    const widget = (event.target as Element).closest<HTMLElement>(".find-widget");
    if (widget) {
      find = widget;
      placeFind();
    }
  };
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if ((event.target as Element).closest(".monaco-hover, .suggest-widget, .find-widget")) return;
    event.stopPropagation();
  };
  const sync = () => {
    let next = 0;
    if (maxTop > 0) {
      const view = offset();
      if (view >= maxTop + height || view <= -viewport) return;
      const gap = view - top;
      next = top;
      if (gap < buffer / 2) next = view - buffer * 2;
      else if (gap > height - viewport - buffer / 2) next = view - buffer;
      next = Math.min(maxTop, Math.max(0, Math.floor(next)));
    }
    if (next === top && modified.getScrollTop() === next) {
      placeFind();
      return;
    }
    syncing = true;
    top = next;
    node.style.transform = "translateY(" + top + "px)";
    modified.setScrollTop(top, monaco.editor.ScrollType.Immediate);
    if (sideBySide()) original.render();
    modified.render();
    syncing = false;
    placeFind();
  };
  const layout = () => {
    const width = track.clientWidth;
    viewport = scroll.clientHeight;
    if (!width || !viewport) return;
    syncing = true;
    const reserved = diffReady ? 0 : track.clientHeight;
    const content = collapse && !diffReady
      ? Math.max(60, reserved)
      : Math.max(60, reserved, original.getContentHeight(), modified.getContentHeight());
    height = Math.min(content, viewport + buffer * 3);
    maxTop = content - height;
    if (diffReady || !collapse) track.style.height = content + "px";
    node.style.height = height + "px";
    editor.layout({ width, height });
    syncing = false;
    sync();
  };
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      layout();
    });
  };
  const reveal = (side: monaco.editor.ICodeEditor, cursor: boolean) => {
    if (syncing || !side.hasWidgetFocus()) return;
    revealCursor ||= cursor;
    if (revealFrame) return;
    revealFrame = requestAnimationFrame(() => {
      revealFrame = 0;
      const position = revealCursor ? side.getPosition() : null;
      revealCursor = false;
      const view = offset();
      const min = -header.offsetHeight;
      const max = Math.max(min, maxTop + height - scroll.clientHeight);
      let next = view + side.getScrollTop() - top;
      if (position) {
        const y = side.getTopForPosition(position.lineNumber, position.column);
        const inset = find?.classList.contains("visible") ? find.offsetHeight : 0;
        const visible = y >= view - min + inset && y <= view + scroll.clientHeight - 24;
        next = visible ? view : y - Math.round(scroll.clientHeight / 2);
      }
      if (next !== view) scroll.scrollTop += Math.max(min, Math.min(max, next)) - view;
      sync();
    });
  };
  const subscriptions = sides.flatMap((side) => [
    side.onDidContentSizeChange(schedule),
    side.onDidScrollChange((event) => {
      if (event.scrollTopChanged) reveal(side, false);
    }),
    side.onDidChangeCursorPosition(() => reveal(side, true)),
  ]);
  if (!diffReady) subscriptions.push(editor.onDidUpdateDiff(() => {
    if (diffReady) return;
    diffReady = true;
    schedule();
  }));
  const observer = new ResizeObserver(schedule);
  observer.observe(scroll);
  observer.observe(track);
  scroll.addEventListener("scroll", sync, { passive: true });
  node.addEventListener("focusin", focus);
  node.addEventListener("wheel", wheel, { capture: true, passive: true });
  layout();
  return () => {
    node.style.transform = "";
    subscriptions.forEach((s) => s.dispose());
    observer.disconnect();
    cancelAnimationFrame(frame);
    cancelAnimationFrame(revealFrame);
    scroll.removeEventListener("scroll", sync);
    node.removeEventListener("focusin", focus);
    node.removeEventListener("wheel", wheel, true);
  };
}
