import type { ComponentProps } from "react";
import { ImeInput, ImeTextarea } from "../lib/ime";
import { cn } from "../lib/utils";
import { invalid } from "./overlay";

const field = [
  "w-full min-w-0 rounded-md border border-input bg-card px-3 text-ui font-normal text-foreground outline-none transition-[border-color,box-shadow]",
  "placeholder:text-muted-foreground enabled:hover:border-muted-foreground/50 enabled:focus:border-ring enabled:focus:ring-2 enabled:focus:ring-ring/15",
  "enabled:aria-invalid:focus:border-destructive enabled:aria-invalid:focus:ring-destructive/20 enabled:aria-invalid:hover:border-destructive",
  "disabled:cursor-not-allowed disabled:opacity-50",
  invalid,
];
const densities = { default: "h-7.5", compact: "h-7 border-border px-2 text-xs shadow-none", row: "h-7.5 text-settings-detail" };

export function Input({ className, variant, surface, density = "default", inset, ...props }: ComponentProps<"input"> & {
  variant?: "code";
  surface?: "embedded";
  density?: keyof typeof densities;
  inset?: "leadingIcon";
}) {
  return (
    <ImeInput
      data-slot="input"
      className={cn(
        field,
        densities[density],
        variant && "font-mono text-xs",
        surface && "h-auto border-0 bg-transparent px-0 text-sm shadow-none enabled:focus:ring-0",
        inset && "pl-8",
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({ className, variant, ...props }: ComponentProps<"textarea"> & { variant?: "code" }) {
  return <ImeTextarea data-slot="textarea" className={cn(field, "block min-h-16 resize-y py-2 scrollbar-sleek", variant && "font-mono", className)} {...props} />;
}
