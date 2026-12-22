import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Command as Cmdk } from "cmdk";
import { Search } from "lucide-react";
import * as Radix from "radix-ui/dialog";
import { useComposedRefs } from "radix-ui/internal";
import { osPlatform } from "../../app/platform";
import { msg } from "../i18n/use-translate";
import { escapeOutsideIme, useImeFieldProps } from "../lib/ime";
import { cn } from "../lib/utils";
import { wheelPixels } from "../lib/wheel-scroll-delta";
import { DialogOverlay } from "./dialog";
import { dialogMotion, icons } from "./overlay";
import { usePortalContainer } from "./portal-container-context";

const surfaces = { default: "bg-popover text-popover-foreground", inline: "text-foreground", menu: "rounded-none text-foreground" };
const densities = {
  default: "",
  menu: "[&_[cmdk-empty]]:text-xs [&_[cmdk-input]]:h-8 [&_[cmdk-input]]:text-xs [&_[cmdk-item]]:py-1 [&_[cmdk-item]]:text-xs",
  card: "rounded-xl border border-border [&_[cmdk-input]]:h-10 [&_[cmdk-item]]:h-9 [&_[cmdk-item]]:gap-2.5 [&_[cmdk-item]]:px-2.5 [&_[cmdk-list]]:h-[196px] [&_[cmdk-list]]:p-2",
};

export function Command({ className, surface = "default", density = "default", ...props }: ComponentProps<typeof Cmdk> & {
  surface?: keyof typeof surfaces;
  density?: keyof typeof densities;
}) {
  return <Cmdk data-slot="command" className={cn("flex size-full flex-col overflow-hidden rounded-md outline-none", surfaces[surface], densities[density], className)} {...props} />;
}

export function CommandDialog({ children, title, description, shouldFilter, contentClassName, overlayClassName, surface, commandProps, onOpenAutoFocus, onCloseAutoFocus, ...props }: ComponentProps<typeof Radix.Root> &
  Pick<ComponentProps<typeof Radix.Content>, "onOpenAutoFocus" | "onCloseAutoFocus"> & {
    title?: string;
    description?: string;
    shouldFilter?: boolean;
    contentClassName?: string;
    overlayClassName?: string;
    surface?: "palette";
    commandProps?: ComponentProps<typeof Command>;
  }) {
  return (
    <Radix.Root {...props}>
      <Radix.Portal container={usePortalContainer() ?? undefined}>
        <DialogOverlay className={overlayClassName} />
        <Radix.Content
          data-slot="command-dialog-content"
          className={cn(
            "fixed top-[20%] left-1/2 z-50 w-[660px] max-w-[90vw] -translate-x-1/2 border border-floating-border bg-dialog-surface text-foreground shadow-dialog outline-none",
            surface ? "rounded-xl" : "rounded-lg",
            dialogMotion,
            contentClassName,
          )}
          onEscapeKeyDown={escapeOutsideIme()}
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <Radix.Title className="sr-only">{title ?? msg("Command Palette")}</Radix.Title>
          <Radix.Description className="sr-only">{description ?? msg("Search for a command to run...")}</Radix.Description>
          <Command shouldFilter={shouldFilter} {...commandProps}>{children}</Command>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

export function CommandInput({ className, variant, wrapperClassName, iconClassName, leading, trailing, ...props }: ComponentProps<typeof Cmdk.Input> & {
  variant?: "menu" | "palette";
  wrapperClassName?: string;
  iconClassName?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  const ime = useImeFieldProps<HTMLInputElement>(props);
  return (
    <div
      data-cmdk-input-wrapper=""
      className={cn(
        "flex items-center gap-2 border-b border-border px-3",
        variant === "menu" && "h-8 border-menu-separator px-2.5",
        variant === "palette" && "gap-3 rounded-lg border bg-muted/30",
        wrapperClassName,
      )}
    >
      {variant !== "menu" && <Search className={cn("size-4 shrink-0 text-muted-foreground", iconClassName)} />}
      {leading}
      <Cmdk.Input
        data-slot="command-input"
        className={cn("h-10 w-full min-w-0 bg-transparent text-sm text-ellipsis outline-none placeholder:text-muted-foreground disabled:opacity-50", variant === "menu" && "h-8 text-ui", className)}
        {...props}
        {...ime}
        onKeyDown={(event) => {
          const caret = event.key === "Home" || event.key === "End";
          const modified = event.metaKey || event.ctrlKey || event.altKey;
          if (caret && !modified && (event.shiftKey || osPlatform !== "mac")) event.stopPropagation();
          ime.onKeyDown(event);
        }}
      />
      {trailing}
    </div>
  );
}

export function CommandList({ className, variant, ref, ...props }: ComponentProps<typeof Cmdk.List> & { variant?: "palette" }) {
  const [list, setList] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!list) return;
    const scroll = (event: WheelEvent) => {
      if (list.scrollHeight <= list.clientHeight) return;
      event.preventDefault();
      list.scrollTop += wheelPixels(event, list.clientHeight);
    };
    list.addEventListener("wheel", scroll, { passive: false });
    return () => list.removeEventListener("wheel", scroll);
  }, [list]);
  return (
    <Cmdk.List
      data-slot="command-list"
      className={cn("max-h-[min(400px,60vh)] scroll-py-3 overflow-x-hidden overflow-y-auto scrollbar-sleek", variant && "p-2.5 [scrollbar-gutter:stable]", className)}
      {...props}
      ref={useComposedRefs(ref, setList)}
    />
  );
}

export function CommandEmpty({ className, ...props }: ComponentProps<typeof Cmdk.Empty>) {
  return <Cmdk.Empty data-slot="command-empty" className={cn("p-6 text-center text-sm text-muted-foreground", className)} {...props} />;
}

export function CommandGroup({ className, ...props }: ComponentProps<typeof Cmdk.Group>) {
  return (
    <Cmdk.Group
      data-slot="command-group"
      className={cn("p-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground", className)}
      {...props}
    />
  );
}

export function CommandItem({ className, ...props }: ComponentProps<typeof Cmdk.Item>) {
  return (
    <Cmdk.Item
      data-slot="command-item"
      className={cn("flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-accent", icons, className)}
      {...props}
    />
  );
}
