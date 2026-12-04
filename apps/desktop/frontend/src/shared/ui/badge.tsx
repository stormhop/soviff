import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import * as Slot from "radix-ui/slot";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        dot: "bg-background text-foreground border-border shadow-xs dark:bg-secondary dark:border-white/20",
        destructive:
          "bg-destructive text-white focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40 [a&]:hover:bg-destructive/90",
        outline:
          "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",

        hostContext:
          "h-4 rounded border-border bg-[var(--host-badge,var(--accent))] px-1.5 py-0 text-[10px] leading-3.5 text-[var(--host-badge-foreground,var(--muted-foreground))] dark:border-border/50 dark:bg-[var(--host-badge,color-mix(in_oklab,var(--accent)_80%,transparent))]",

        referenceLabel:
          "h-3.5 border-border px-1 py-0 text-3xs font-normal text-muted-foreground",

        paneLabel:
          "h-4 border-current/30 px-1.5 py-0 align-[1px] text-3xs font-semibold tracking-wider uppercase",

        accountTag:
          "h-4 gap-1 rounded border-transparent bg-foreground px-1.5 py-0 text-3xs font-semibold leading-none text-background",

        accountRuntimeTag:
          "h-4 rounded border-border px-1.5 text-3xs leading-none text-foreground/70",

        accountAttentionTag:
          "h-4 rounded bg-destructive px-1.5 text-3xs leading-none text-white dark:bg-destructive/60",

        warning:
          "border-status-warning-border bg-status-warning-background text-status-warning-text",

        promptPill:
          "max-w-full border-border bg-secondary px-1.5 py-0 align-baseline text-muted-foreground data-[selected=true]:ring-1 data-[selected=true]:ring-ring data-[muted=true]:border-dashed data-[muted=true]:opacity-70",

        comingSoon: "border-border font-normal text-muted-foreground",

        chatSender:
          "h-5 max-w-full border-chat-user-border px-2 text-2xs font-normal text-chat-foreground-faint focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [button&]:cursor-pointer [button&]:hover:bg-accent",

        chatContextSender:
          "h-5 max-w-full border-dashed border-chat-user-border px-2 text-2xs font-normal text-chat-foreground-faint",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span";

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge };
