import { type ComponentProps, type ReactNode } from "react";
import { X } from "lucide-react";
import * as Radix from "radix-ui/dialog";
import { useTranslate } from "../i18n/use-translate";
import { escapeOutsideIme } from "../lib/ime";
import { cn } from "../lib/utils";
import { dialogMotion, fade } from "./overlay";
import { usePortalContainer } from "./portal-container-context";

const widths = {
  confirm: "max-w-[420px]",
  form: "max-w-[480px]",
  list: "max-w-[520px]",
  default: "max-w-lg",
  flush: "max-w-lg gap-0 p-0",
};
const surfaces = {
  default: "",
  panel: "gap-0 p-0",
  media: "size-full max-h-none max-w-none rounded-none border-0 bg-transparent p-0 shadow-none",
};

export const Dialog = Radix.Root;
export const DialogTrigger = Radix.Trigger;

export function DialogOverlay({ className, ...props }: ComponentProps<typeof Radix.Overlay>) {
  return <Radix.Overlay data-slot="dialog-overlay" className={cn("fixed inset-0 z-50 bg-scrim/55", fade, className)} {...props} />;
}

export function DialogContent({
  className, children, overlayClassName, size = "default", surface = "default", scrollable, busy = false,
  showCloseButton = size === "default" || size === "flush", initialFocus, ...props
}: ComponentProps<typeof Radix.Content> & {
  overlayClassName?: string;
  size?: keyof typeof widths;
  surface?: keyof typeof surfaces;
  scrollable?: boolean | "body";
  busy?: boolean;
  showCloseButton?: boolean;
  initialFocus?: "cancel";
}) {
  const { msg } = useTranslate();
  const unlessBusy = <E extends Event>(next?: (event: E) => void) => (event: E) => {
    if (busy) event.preventDefault();
    next?.(event);
  };
  return (
    <Radix.Portal container={usePortalContainer() ?? document.body}>
      <DialogOverlay className={cn(surface === "media" && "bg-scrim/80", overlayClassName)} />
      <Radix.Content
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] -translate-1/2 grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-floating-border bg-dialog-surface p-5 text-ui text-foreground shadow-dialog outline-none",
          dialogMotion,
          scrollable === "body"
            ? "flex max-h-[min(80vh,calc(100vh-3rem))] flex-col"
            : (scrollable || size === "confirm" || size === "form") && "max-h-[calc(100vh-3rem)] overflow-y-auto scrollbar-sleek",
          widths[size],
          surfaces[surface],
          className,
        )}
        {...props}
        onOpenAutoFocus={(event) => {
          props.onOpenAutoFocus?.(event);
          if (event.defaultPrevented || initialFocus !== "cancel") return;
          const cancel = (event.target as HTMLElement).querySelector<HTMLElement>("[data-dialog-cancel]:enabled");
          if (!cancel) return;
          event.preventDefault();
          cancel.focus();
        }}
        onPointerDownOutside={unlessBusy(props.onPointerDownOutside)}
        onInteractOutside={unlessBusy(props.onInteractOutside)}
        onEscapeKeyDown={busy ? (event) => event.preventDefault() : escapeOutsideIme(props.onEscapeKeyDown)}
      >
        {children}
        {showCloseButton && !busy && (
          <Radix.Close
            data-slot="dialog-close"
            aria-label={msg("Close")}
            className="absolute top-3.5 right-3.5 grid size-6 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X size={15} />
          </Radix.Close>
        )}
      </Radix.Content>
    </Radix.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={cn("flex flex-col gap-1 pr-8", className)} {...props} />;
}

export function DialogBody({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="dialog-body" className={cn("scrollbar-sleek -mx-5 min-h-0 overflow-y-auto px-5", className)} {...props} />;
}

export function DialogFooter({ className, start, variant, children, ...props }: ComponentProps<"div"> & { start?: ReactNode; variant?: "bar" }) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("mt-2 flex flex-wrap items-center justify-end gap-2", variant && "mt-0 border-t border-border px-4 py-3", className)}
      {...props}
    >
      {start && <div className="mr-auto flex min-w-0 items-center gap-2">{start}</div>}
      {children}
    </div>
  );
}

export function DialogTitle({ className, size, ...props }: ComponentProps<typeof Radix.Title> & { size?: "compact" }) {
  return <Radix.Title data-slot="dialog-title" className={cn("font-semibold break-words", size ? "text-sm" : "text-heading leading-snug", className)} {...props} />;
}

export function DialogDescription({ className, size, ...props }: ComponentProps<typeof Radix.Description> & { size?: "compact" }) {
  return <Radix.Description data-slot="dialog-description" className={cn("text-muted-foreground", size ? "text-xs" : "text-ui", className)} {...props} />;
}
