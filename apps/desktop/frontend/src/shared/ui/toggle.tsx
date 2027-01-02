import type { ComponentProps } from "react";
import * as Radix from "radix-ui/toggle";
import { cn } from "../lib/utils";
import { focusRing, icons } from "./overlay";

const variants = {
  default: "hover:bg-muted data-[state=on]:bg-accent data-[state=on]:text-accent-foreground",
  outline: "text-muted-foreground hover:text-foreground data-[state=on]:bg-control-hover data-[state=on]:text-foreground",
  chip: "border border-transparent bg-control text-muted-foreground hover:bg-accent/50 hover:text-foreground data-[pressed=true]:border-transparent data-[pressed=true]:bg-accent data-[pressed=true]:text-foreground data-[state=on]:border-transparent data-[state=on]:bg-accent data-[state=on]:text-foreground",
  underline: "relative h-full rounded-none px-0 text-xs text-muted-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-t-sm hover:text-foreground data-[state=on]:text-foreground data-[state=on]:after:bg-(--workspace-accent) aria-[current=page]:text-foreground aria-[current=page]:after:bg-(--workspace-accent)",
};
const sizes = { default: "h-[26px] min-w-[26px] px-2 text-sm", sm: "h-8 min-w-8 px-3 text-sm", xs: "h-6 min-w-6 px-2 text-xs", "toolbar-compact": "h-6 min-w-6 gap-1 px-2 text-xs" };
export type ToggleLook = { variant?: keyof typeof variants; size?: keyof typeof sizes };

export function toggleVariants({ variant = "default", size = "default" }: ToggleLook) {
  return cn(
    "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50",
    focusRing, icons, sizes[size], variants[variant],
  );
}

export function Toggle({ className, variant, size, ...props }: ComponentProps<typeof Radix.Root> & ToggleLook) {
  return <Radix.Root data-slot="toggle" className={cn(toggleVariants({ variant, size }), className)} {...props} />;
}
