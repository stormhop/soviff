import type { ComponentProps } from "react";
import { cn } from "../lib/utils";

export function Badge({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="badge"
      className={cn(
        "inline-flex w-fit max-w-full items-center gap-1 overflow-hidden rounded-full border border-border bg-secondary px-1.5 align-baseline text-xs font-medium whitespace-nowrap text-muted-foreground [&>svg]:size-3 [&>svg]:shrink-0",
        "data-[muted=true]:border-dashed data-[muted=true]:opacity-70 data-[selected=true]:ring-1 data-[selected=true]:ring-ring",
        className,
      )}
      {...props}
    />
  );
}
