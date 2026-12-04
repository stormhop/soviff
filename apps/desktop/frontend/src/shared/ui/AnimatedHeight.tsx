import type { ReactNode } from "react";

export function AnimatedHeight({
  open,
  className = "",
  children,
}: {
  open: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`anim-height${open ? " open" : ""}${className ? ` ${className}` : ""}`}
      data-open={open ? "true" : "false"}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
    >
      <div className="anim-height-inner">{children}</div>
    </div>
  );
}
