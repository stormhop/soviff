import type { ComponentProps } from "react";
import * as Radix from "radix-ui/switch";
import { cn } from "../lib/utils";
import { focusRing } from "./overlay";

const track = "inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted-foreground/30";
const thumb = "block aspect-square h-full rounded-full bg-switch-thumb shadow-sm transition-transform data-[state=checked]:translate-x-full";
const sizes = { default: "h-5 w-9", compact: "h-3.5 w-6" };

export function Switch({ className, ...props }: ComponentProps<typeof Radix.Root>) {
  return (
    <Radix.Root data-slot="switch" className={cn(track, sizes.default, "cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50", focusRing, className)} {...props}>
      <Radix.Thumb data-slot="switch-thumb" className={thumb} />
    </Radix.Root>
  );
}

export function SwitchIndicator({ checked, className, size = "default", ...props }: Omit<ComponentProps<"span">, "children"> & { checked: boolean; size?: keyof typeof sizes }) {
  const state = checked ? "checked" : "unchecked";
  return (
    <span aria-hidden data-state={state} className={cn(track, sizes[size], className)} {...props}>
      <span data-state={state} className={thumb} />
    </span>
  );
}
