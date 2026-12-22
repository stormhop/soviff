import type { ComponentProps } from "react";
import { Check, Minus } from "lucide-react";
import * as Radix from "radix-ui/checkbox";
import { cn } from "../lib/utils";
import { focusRing } from "./overlay";

export function Checkbox({ className, checked, size, ...props }: ComponentProps<typeof Radix.Root> & { size?: "sm" }) {
  const Mark = checked === "indeterminate" ? Minus : Check;
  return (
    <Radix.Root
      data-slot="checkbox"
      checked={checked}
      className={cn(
        "grid shrink-0 place-items-center rounded-row border border-muted-foreground/60 bg-background disabled:cursor-not-allowed disabled:opacity-50",
        "not-data-[state=unchecked]:border-primary not-data-[state=unchecked]:bg-primary not-data-[state=unchecked]:text-primary-foreground",
        size ? "size-3" : "size-4",
        focusRing,
        className,
      )}
      {...props}
    >
      <Radix.Indicator><Mark strokeWidth={3} className={size ? "size-2" : "size-3"} /></Radix.Indicator>
    </Radix.Root>
  );
}
