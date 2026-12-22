import { msg } from "../../shared/i18n/use-translate";
import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useDndContext, useDroppable } from "@dnd-kit/core";
import { clampSplitRatio, type TabGroupLayoutNode } from "../../entities/workspace-layout/model/layout";
import type { TabDropTarget } from "./tab-drop-target";
import { beginTerminalResizeHold, endTerminalResizeHold } from "../terminal-pane/resize";
const dropLabels = { left: "Split left", right: "Split right", up: "Split up", down: "Split down", center: "Move here" };

export function PaneDropOverlay({ group }: { group: string }) {
  const { setNodeRef } = useDroppable({ id: "pane:" + group });
  const { collisions } = useDndContext();
  const target: TabDropTarget | undefined = collisions?.[0]?.data?.target;
  const zone = target?.group === group ? target.zone : undefined;
  return (
    <div ref={setNodeRef} className="workspace-drop-layer" aria-hidden="true">
      {zone && (
        <div key={zone} className={"workspace-drop " + zone} data-over="true">
          <div className="workspace-drop-overlay"><span>{msg(dropLabels[zone])}</span></div>
        </div>
      )}
    </div>
  );
}
type Props = {
  node: TabGroupLayoutNode;
  path?: string;
  render: (id: string, edges: { top: boolean; topLeft: boolean; topRight: boolean }) => ReactNode;
  top?: boolean;
  topLeft?: boolean;
  topRight?: boolean;
  resize: (path: string, ratio: number) => void;
};
function splitTracks(ratio: number) {
  return `minmax(0,${ratio}fr) 1px minmax(0,${1 - ratio}fr)`;
}

export function SplitTree({ node, path = "", render, resize, top = true, topLeft = true, topRight = true }: Props) {
  const cancelDrag = useRef<(() => void) | null>(null);
  const direction = node.type === "split" ? node.direction : null;
  const ratio = node.type === "split" ? node.ratio ?? 0.5 : 0.5;
  useLayoutEffect(() => () => cancelDrag.current?.(), [path, direction, ratio]);
  if (node.type === "leaf") return render(node.groupId, { top, topLeft, topRight });
  const horizontal = direction === "horizontal";
  const grid = horizontal ? "gridTemplateColumns" : "gridTemplateRows";

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const handle: HTMLDivElement = event.currentTarget;
    const container = handle.parentElement;
    if (!container || event.button !== 0 || !event.isPrimary || cancelDrag.current) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    const bounds = container.getBoundingClientRect();
    const available = (horizontal ? bounds.width : bounds.height) - 1;
    if (available <= 0) return;
    const { pointerId } = event;
    const origin = horizontal ? event.clientX : event.clientY;
    const ratioAt = (e: PointerEvent) =>
      clampSplitRatio(ratio + ((horizontal ? e.clientX : e.clientY) - origin) / available);
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let frame = 0;
    let draft = ratio;
    const draw = () => {
      frame = 0;
      container.style[grid] = splitTracks(draft);
      handle.setAttribute("aria-valuenow", String(Math.round(100 * draft)));
    };
    const finish = (next: number) => {
      listeners.abort();
      cancelAnimationFrame(frame);
      cancelDrag.current = null;
      delete handle.dataset.resizing;
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      draft = next;
      draw();
      endTerminalResizeHold();
      if (next !== ratio) resize(path, next);
    };
    const cancel = () => finish(ratio);
    handle.setPointerCapture(pointerId);
    handle.dataset.resizing = "";
    beginTerminalResizeHold();
    cancelDrag.current = cancel;
    handle.addEventListener("pointermove", e => {
      if (e.pointerId !== pointerId) return;
      const next = ratioAt(e);
      if (next === draft) return;
      draft = next;
      if (!frame) frame = requestAnimationFrame(draw);
    }, options);
    handle.addEventListener("pointerup", e => {
      if (e.pointerId === pointerId) finish(ratioAt(e));
    }, options);
    const abort = (e: PointerEvent) => {
      if (e.pointerId === pointerId) cancel();
    };
    handle.addEventListener("pointercancel", abort, options);
    handle.addEventListener("lostpointercapture", abort, options);
    window.addEventListener("blur", cancel, options);
    window.addEventListener("resize", cancel, options);
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    }, { ...options, capture: true });
  }
  return (
    <div className="workspace-split" style={{ [grid]: splitTracks(ratio) }}>
      <SplitTree
        top={top}
        topLeft={topLeft}
        topRight={topRight && !horizontal}
        node={node.first}
        path={path + "0"}
        render={render}
        resize={resize}
      />
      <div
        role="separator"
        aria-label={msg("Resize split")}
        aria-orientation={horizontal ? "vertical" : "horizontal"}
        aria-valuemin={15}
        aria-valuemax={85}
        aria-valuenow={Math.round(100 * ratio)}
        tabIndex={0}
        className="workspace-divider"
        onDoubleClick={() => resize(path, 0.5)}
        onPointerDown={startDrag}
        onKeyDown={(e) => {
          if (cancelDrag.current) return;
          if (
            ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)
          ) {
            e.preventDefault();
            resize(
              path,
              ratio +
                (["ArrowRight", "ArrowDown"].includes(e.key) ? 0.05 : -0.05),
            );
          }
        }}
      ><span className="workspace-divider-grab" /><span className="workspace-divider-band" /></div>
      <SplitTree
        top={top && horizontal}
        topLeft={false}
        topRight={topRight && horizontal}
        node={node.second}
        path={path + "1"}
        render={render}
        resize={resize}
      />
    </div>
  );
}
