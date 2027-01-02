import { MovingPill } from "./moving-pill";
import { createContext, useContext, type ComponentProps } from "react";
import * as Radix from "radix-ui/toggle-group";
import { cn } from "../lib/utils";
import { toggleVariants, type ToggleLook } from "./toggle";

const Look = createContext<ToggleLook>({});

export function ToggleGroup({ className, variant, size, spacing = 0, children, style, ...props }: ComponentProps<typeof Radix.Root> & ToggleLook & { spacing?: number }) {
  const moving = props.type === "single" && variant !== "underline";
  return (
    <Radix.Root
      data-slot="toggle-group"
      data-variant={variant}
      style={{ ...style, gap: variant === "underline" ? undefined : `calc(var(--spacing) * ${spacing})` }}
      className={cn("flex w-fit items-center rounded-md", moving && "pill-host", variant === "outline" && "bg-control", variant === "underline" && "h-full shrink-0 items-stretch gap-4.5", className)}
      {...props}
    >
      <Look value={{ variant, size }}>{children}</Look>
      {moving && <MovingPill selector=':scope > [data-state="on"]' watch="data-state" />}
    </Radix.Root>
  );
}

export function ToggleGroupItem({ className, ...props }: ComponentProps<typeof Radix.Item>) {
  const { variant, size } = useContext(Look);
  return (
    <Radix.Item
      data-slot="toggle-group-item"
      data-variant={variant}
      data-size={size}
      className={cn(
        toggleVariants({ variant, size }),
        "min-w-0 focus-visible:z-10",
        className,
      )}
      {...props}
    />
  );
}
