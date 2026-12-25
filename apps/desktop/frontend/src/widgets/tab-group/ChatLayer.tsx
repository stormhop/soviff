import { Activity, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PaneErrorBoundary } from "../../shared/ui/pane-error-boundary";
import { useThreadsStore } from "../../entities/session/model/threads-store";

const BUSY = new Set(["starting", "running", "paused", "waiting_approval"]);

export type RenderChatLayer = (id: string, visible: boolean, focused: boolean) => ReactNode;

function freeze(layer: HTMLElement) {
  layer.style.width = layer.style.height = "";
  const { offsetWidth, offsetHeight } = layer;
  if (!offsetWidth || !offsetHeight) return;
  layer.style.width = `${offsetWidth}px`;
  layer.style.height = `${offsetHeight}px`;
}

function afterPaint(run: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(run);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

export const ChatLayer = memo(function ChatLayer({ threadId, selected, focused, warm, render }: {
  threadId: string;
  selected: boolean;
  focused: boolean;
  warm: boolean;
  render: RenderChatLayer;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const busy = useThreadsStore((s) => BUSY.has(s.threadsById[threadId]?.status));
  const [mounted, setMounted] = useState(selected || warm);
  const [kept, setKept] = useState(selected || warm);
  const [active, setActive] = useState(selected);
  const keep = selected || warm || (kept && !busy);
  if (keep && !mounted) setMounted(true);
  if (keep !== kept) setKept(keep);
  const parked = keep && !selected;

  useLayoutEffect(() => () => setKept(false), []);

  useLayoutEffect(() => {
    const node = layer.current;
    if (!node) return;
    if (!parked) {
      node.style.width = node.style.height = "";
      return;
    }
    freeze(node);
    if (node.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    for (const media of node.querySelectorAll<HTMLMediaElement>("video, audio")) media.pause();
  }, [parked, warm, mounted]);

  useEffect(() => {
    if (active === selected) {
      if (layer.current) layer.current.inert = !selected;
      return;
    }
    return afterPaint(() => {
      if (layer.current) layer.current.inert = !selected;
      setActive(selected);
    });
  }, [active, selected, warm, mounted]);

  const content = useMemo(
    () => render(threadId, active, active && focused),
    [render, threadId, active, active && focused],
  );
  if (!mounted && !keep) return null;
  return (
    <Activity mode={keep ? "visible" : "hidden"}>
      <div ref={layer} className="chat-layer" data-parked={!selected || undefined} aria-hidden={!selected || undefined}>
        <PaneErrorBoundary>{content}</PaneErrorBoundary>
      </div>
    </Activity>
  );
});
