import type { ComponentProps } from "react";
import * as Radix from "radix-ui/progress";
import { cn } from "../lib/utils";

export function Progress({ className, value, ...props }: ComponentProps<typeof Radix.Root>) {
  return (
    <Radix.Root data-slot="progress" value={value} className={cn("h-2 w-full overflow-hidden rounded-full bg-primary/20", className)} {...props}>
      <Radix.Indicator
        data-slot="progress-indicator"
        className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
        style={{ width: `${value ?? 0}%` }}
      />
    </Radix.Root>
  );
}
