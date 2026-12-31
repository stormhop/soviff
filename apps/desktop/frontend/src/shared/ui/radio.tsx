import type { ComponentProps } from "react";
import { cn } from "../lib/utils";
import { focusRing } from "./overlay";

export function Radio({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  return (
    <input
      type="radio"
      data-slot="radio"
      className={cn(
        "grid size-4 shrink-0 appearance-none place-items-center rounded-full border border-muted-foreground/60 bg-background",
        "checked:border-primary checked:bg-primary checked:before:size-1.5 checked:before:rounded-full checked:before:bg-primary-foreground checked:before:content-['']",
        "disabled:cursor-not-allowed disabled:opacity-50",
        focusRing,
        className,
      )}
      {...props}
    />
  );
}
