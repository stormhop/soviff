import type { ComponentProps } from "react";
import * as Slot from "radix-ui/slot";
import { cn } from "../lib/utils";
import { focusRing, icons, invalid } from "./overlay";

const hover = "hover:bg-accent hover:text-accent-foreground";
const variants = {
  default: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
  destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
  "theme-accent": "bg-theme-accent-fill text-theme-accent-foreground hover:bg-theme-accent-fill-hover",
  outline: `border border-input bg-card text-foreground shadow-xs hover:border-muted-foreground/35 ${hover}`,
  ghost: hover,
  disclosure: `text-xs ${hover}`,
  "ghost-muted": `text-muted-foreground ${hover}`,
  "ghost-muted-destructive": "text-muted-foreground hover:bg-accent hover:text-destructive",
  link: "text-primary underline-offset-4 hover:underline",
  "chat-tool": "text-chat-foreground-faint hover:bg-accent hover:text-chat-foreground aria-expanded:bg-accent aria-expanded:text-chat-foreground aria-pressed:bg-theme-accent/16 aria-pressed:text-theme-accent",
  "queued-head-steer": `${hover} [[data-native-chat-root]:has([data-native-chat-steer-preview=steer-queued])_&]:bg-primary [[data-native-chat-root]:has([data-native-chat-steer-preview=steer-queued])_&]:text-primary-foreground`,
  "menu-launch": "min-w-0 flex-1 justify-start rounded-r-none text-foreground",
  "menu-segment": "rounded-l-none border-l border-border",
};
const small = "[&_svg:not([class*='size-'])]:size-3";
const sizes = {
  default: "h-[26px] px-2.5 text-xs",
  xs: `h-6 gap-1 px-2 text-xs has-[>svg]:px-1.5 ${small}`,
  sm: "h-8 gap-1.5 px-3 has-[>svg]:px-2.5",
  lg: "h-10 px-6 has-[>svg]:px-4",
  toolbar: "h-7 gap-1.5 px-2.5 text-xs has-[>svg]:px-2",
  "send-notes-sm": "h-6 gap-1.5 px-2.5 text-xs",
  "menu-launch": "h-9 px-2 text-ui",
  icon: "size-9",
  "icon-sm": "size-8",
  "icon-toolbar": "size-7",
  "icon-xs": `size-6 ${small}`,
  "icon-round": "size-8 rounded-full pointer-coarse:size-10",
  "icon-round-compact": "size-6 rounded-full pointer-coarse:size-8",
};

export function Button({ className, variant = "default", size = "default", asChild, ...props }: ComponentProps<"button"> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  asChild?: boolean;
}) {
  const Element = asChild ? Slot.Root : "button";
  return (
    <Element
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50",
        focusRing, invalid, icons, variants[variant], sizes[size], className,
      )}
      {...props}
    />
  );
}
