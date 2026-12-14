import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  onAction,
  tone = "status",
  size = "page",
  className,
  children,
  ...rest
}: {
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  title: string;
  description?: ReactNode;
  action?: string;
  onAction?: () => void;
  tone?: "status" | "alert";
  size?: "page" | "panel";
  className?: string;
  children?: ReactNode;
  [data: `data-${string}`]: string | undefined;
}) {
  const panel = size === "panel";
  return (
    <div
      data-empty-state={size}
      {...rest}
      className={cn("flex min-h-0 flex-1 overflow-auto", panel ? "px-4 py-6" : "px-6 py-6", className)}
    >
      <div
        className={cn("m-auto flex max-w-sm flex-col items-center text-center", !panel && "pb-[5vh]")}
        role={tone}
      >
        <div
          className={cn(
            "grid place-items-center border border-border bg-muted/50 text-muted-foreground",
            panel ? "mb-3 size-10 rounded-xl" : "mb-4 size-12 rounded-2xl",
          )}
          aria-hidden
        >
          <Icon className={panel ? "size-5" : "size-6"} strokeWidth={1.6} />
        </div>
        <h2 className={cn("font-semibold text-foreground", panel ? "text-ui" : "text-heading")}>{title}</h2>
        {description && (
          <p className="mt-1.5 text-ui leading-5 text-muted-foreground [overflow-wrap:anywhere]">{description}</p>
        )}
        {action && onAction && (
          <Button className={panel ? "mt-3" : "mt-4"} size="sm" variant="outline" onClick={onAction}>
            {action}
          </Button>
        )}
        {children}
      </div>
    </div>
  );
}
