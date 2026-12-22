import type { ComponentProps } from "react";
import * as Radix from "radix-ui/tooltip";
import { usingKeyboard } from "../lib/last-input";
import { cn } from "../lib/utils";
import { PortalContainerContext, usePortalContainer } from "./portal-container-context";

const looks = {
  default: "w-fit max-w-xs bg-foreground px-2.5 py-1.5 text-balance text-background",
  "tab-preview": "w-64 max-w-[calc(100vw-1rem)] border border-border bg-popover p-3 text-popover-foreground shadow-floating",
};

export const Tooltip = Radix.Root;

export function TooltipProvider(props: ComponentProps<typeof Radix.Provider>) {
  return <Radix.Provider delayDuration={600} skipDelayDuration={0} disableHoverableContent {...props} />;
}

export function TooltipTrigger({ onFocus, ...props }: ComponentProps<typeof Radix.Trigger>) {
  return (
    <Radix.Trigger
      {...props}
      onFocus={(event) => {
        onFocus?.(event);
        if (!usingKeyboard()) event.preventDefault();
      }}
    />
  );
}

export function TooltipContent({ className, variant = "default", showArrow = true, portalContainer, children, ...props }: ComponentProps<typeof Radix.Content> & {
  variant?: keyof typeof looks;
  showArrow?: boolean;
  portalContainer?: HTMLElement | null;
}) {
  const container = usePortalContainer(portalContainer);
  return (
    <PortalContainerContext value={container}>
      <Radix.Portal container={container ?? undefined}>
        <Radix.Content
          data-slot="tooltip-content"
          className={cn("pointer-events-none z-[90] rounded-md text-xs motion-safe:animate-in motion-safe:fade-in-0", looks[variant], className)}
          {...props}
        >
          {children}
          {showArrow && <Radix.Arrow width={9} height={4} className="fill-foreground" />}
        </Radix.Content>
      </Radix.Portal>
    </PortalContainerContext>
  );
}
