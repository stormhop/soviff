import { createContext, useContext, type ComponentProps } from "react";
import * as Radix from "radix-ui/toggle-group";
import { cn } from "../lib/utils";
import { toggleVariants, type ToggleLook } from "./toggle";

const Look = createContext<ToggleLook & { joined?: boolean }>({});

export function ToggleGroup({ className, variant, size, spacing = 0, children, style, ...props }: ComponentProps<typeof Radix.Root> & ToggleLook & { spacing?: number }) {
  return (
    <Radix.Root
      data-slot="toggle-group"
      data-variant={variant}
      style={{ ...style, gap: variant === "underline" ? undefined : `calc(var(--spacing) * ${spacing})` }}
      className={cn("flex w-fit items-center rounded-md", variant === "underline" && "h-full shrink-0 items-stretch gap-4.5", className)}
      {...props}
    >
      <Look value={{ variant, size, joined: !spacing && variant !== "underline" }}>{children}</Look>
    </Radix.Root>
  );
}

export function ToggleGroupItem({ className, ...props }: ComponentProps<typeof Radix.Item>) {
  const { variant, size, joined } = useContext(Look);
  return (
    <Radix.Item
      data-slot="toggle-group-item"
      data-variant={variant}
      data-size={size}
      className={cn(
        toggleVariants({ variant, size }),
        "min-w-0 focus-visible:z-10",
        joined && "rounded-none shadow-none first:rounded-l-md last:rounded-r-md not-first:border-l-0",
        className,
      )}
      {...props}
    />
  );
}
