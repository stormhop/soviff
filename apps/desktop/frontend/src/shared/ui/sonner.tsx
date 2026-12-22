import type { CSSProperties } from "react";
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert } from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

export { toast } from "sonner";

export const INLINE_ACTION_CLASS_NAMES = { content: "!basis-0", actionButton: "!m-0 !self-center" };

const corner = { right: 16, bottom: "calc(40px + var(--notification-card-stack-height, 0px))" };
const icons = {
  success: <CircleCheck size={16} />,
  info: <Info size={16} />,
  warning: <TriangleAlert size={16} />,
  error: <CircleAlert size={16} />,
  loading: <LoaderCircle size={16} className="animate-spin" />,
};
const theme = {
  "--normal-bg": "var(--notice-surface)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--notice-border)",
  "--border-radius": "var(--radius)",
  "--width": "min(416px, calc(100vw - 32px))",
} as CSSProperties;

export function Toaster(props: ToasterProps) {
  return <Sonner position="bottom-right" offset={corner} mobileOffset={corner} icons={icons} style={theme} {...props} />;
}
