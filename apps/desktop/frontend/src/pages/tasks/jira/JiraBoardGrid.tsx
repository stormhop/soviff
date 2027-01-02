import type { ReactNode } from "react";

export function JiraBoardGrid({ columns, grouped, children }: { columns: number; grouped?: boolean; children: ReactNode }) {
  return (
    <div
      className="jira-board-grid"
      data-grouped={grouped || undefined}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(208px, 1fr))`, minWidth: columns * 218 - 10 }}
    >
      {Array.from({ length: columns }, (_, index) => (
        <div key={index} aria-hidden="true" className="jira-column" style={{ gridColumn: `${index + 1} / span 1` }} />
      ))}
      {children}
    </div>
  );
}
