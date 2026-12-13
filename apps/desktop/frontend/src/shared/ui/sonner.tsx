import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { cn } from "../lib/utils";

export { toast } from "sonner";

export const INLINE_ACTION_CLASS_NAMES = {
  content: "!basis-0",
  actionButton: "!m-0 !self-center",
};

const TOASTER_OFFSET = {
  bottom:
    "calc(2.5rem + env(safe-area-inset-bottom, 0px) + var(--notification-card-stack-height, 0px))",
  right: "1rem",
};

const TOASTER_STYLE: React.CSSProperties & Record<`--${string}`, string> = {
  "--normal-bg": "var(--notice-surface)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--notice-border)",
  "--border-radius": "var(--radius)",
  "--width": "min(26rem, calc(100vw - 2rem))",
};

export function Toaster({ className, ...props }: ToasterProps) {
  return (
    <Sonner
      position="bottom-right"
      offset={TOASTER_OFFSET}
      mobileOffset={TOASTER_OFFSET}
      className={cn("toaster group", className)}
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={TOASTER_STYLE}
      {...props}
    />
  );
}
