import type { ReactNode } from "react";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import type { Task } from "./data";

const taskKey = (item: Task) => `${item.projectId}:${item.kind}:${item.id}:${item.url}`;

export function TaskRows({
  rows,
  viewport,
  rowHeight,
  className,
  children,
}: {
  rows: readonly Task[];
  viewport: HTMLDivElement | null;
  rowHeight: number;
  className: string;
  children: (item: Task) => ReactNode;
}) {
  return (
    <div className={"divide-y " + className}>
      <VirtualizedList
        rows={rows}
        scrollElement={viewport}
        getRowKey={taskKey}
        estimateRowHeightPx={rowHeight}
        renderRow={children}
      />
    </div>
  );
}
