import { msg } from "../../shared/i18n/use-translate";
import { useRef, type ReactNode } from "react";
import { useDndContext, useDroppable } from "@dnd-kit/core";
import type { TabGroupLayoutNode } from "../../entities/workspace-layout/model/layout";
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
  render: (id: string, topLeft: boolean, topRight: boolean) => ReactNode;
  topLeft?: boolean;
  topRight?: boolean;
  resize: (path: string, ratio: number) => void;
};
export function SplitTree({ node, path = "", render, resize, topLeft = true, topRight = true }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const grabOffset = useRef(0);
  const holdingResize = useRef(false);
  function releaseHold() {
    if (!holdingResize.current) return;
    holdingResize.current = false;
    endTerminalResizeHold();
  }
  if (node.type === "leaf") return render(node.groupId, topLeft, topRight);
  const horizontal = node.direction === "horizontal",
    ratio = node.ratio ?? 0.5;
  function adjust(x: number, y: number) {
    const rect = container.current!.getBoundingClientRect();
    const available = (horizontal ? rect.width : rect.height) - 1;
    const offset = horizontal ? x - rect.left : y - rect.top;
    if (available > 0) resize(path, (offset - grabOffset.current) / available);
  }
  return (
    <div
      ref={container}
      className="workspace-split"
      style={{
        [horizontal ? "gridTemplateColumns" : "gridTemplateRows"]:
          `minmax(0,${ratio}fr) 1px minmax(0,${1 - ratio}fr)`,
      }}
    >
      <SplitTree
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
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const rect = container.current!.getBoundingClientRect();
          const available = (horizontal ? rect.width : rect.height) - 1;
          grabOffset.current = (horizontal ? e.clientX - rect.left : e.clientY - rect.top) - ratio * available;
          if (!holdingResize.current) {
            holdingResize.current = true;
            beginTerminalResizeHold();
          }
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            adjust(e.clientX, e.clientY);
        }}
        onPointerUp={releaseHold}
        onPointerCancel={releaseHold}
        onLostPointerCapture={releaseHold}
        onKeyDown={(e) => {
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
