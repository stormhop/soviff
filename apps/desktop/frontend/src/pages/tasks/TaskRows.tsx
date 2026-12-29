import type { ReactNode, Ref } from "react";
import { VirtualizedList, type ListHandle, type ListPosition } from "../../shared/ui/virtualized-list";
import type { Task } from "./data";

const taskKey = (item: Task) => `${item.projectId}:${item.kind}:${item.id}:${item.url}`;

export function TaskRows({
  rows,
  viewport,
  rowHeight,
  className,
  children,
  list,
  position,
}: {
  rows: readonly Task[];
  viewport: HTMLDivElement | null;
  rowHeight: number;
  className: string;
  children: (item: Task) => ReactNode;
  list?: Ref<ListHandle>;
  position?: ListPosition;
}) {
  return (
    <div className={className}>
      <VirtualizedList
        ref={list}
        initialPosition={position}
        rows={rows}
        scrollElement={viewport}
        getRowKey={taskKey}
        estimateRowHeightPx={rowHeight}
        renderRow={children}
      />
    </div>
  );
}
