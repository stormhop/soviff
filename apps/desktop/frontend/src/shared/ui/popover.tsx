import { useEffect, useState, type ComponentProps } from "react";
import * as Radix from "radix-ui/popover";
import { useComposedRefs } from "radix-ui/internal";
import { escapeOutsideIme } from "../lib/ime";
import { cn } from "../lib/utils";
import { wheelPixels } from "../lib/wheel-scroll-delta";
import { MENU_SCROLL_CLASS, MENU_SURFACE_CLASS, useMenuBounds } from "./menu-surface";
import { floating, popIn, undraggable } from "./overlay";
import { PortalContainerContext, usePortalContainer } from "./portal-container-context";

const tones = {
  default: cn(floating, MENU_SCROLL_CLASS),
  menu: cn(MENU_SURFACE_CLASS, MENU_SCROLL_CLASS),
  panel: cn(floating, "overflow-hidden rounded-lg"),
};

export const Popover = Radix.Root;
export const PopoverAnchor = Radix.Anchor;
export const PopoverTrigger = Radix.Trigger;

function scrollerAt(target: EventTarget | null, limit: HTMLElement) {
  for (let node = target instanceof Element ? target : null; node && limit.contains(node); node = node.parentElement)
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
}

export function PopoverContent({ className, style, tone = "default", wheelScroll, portalContainer, ref, ...props }: ComponentProps<typeof Radix.Content> & {
  tone?: keyof typeof tones;
  wheelScroll?: boolean;
  portalContainer?: HTMLElement | null;
}) {
  const container = usePortalContainer(portalContainer);
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const manual = wheelScroll || !!className?.includes("popover-wheel-scroll");
  useEffect(() => {
    if (!panel || !manual) return;
    const scroll = (event: WheelEvent) => {
      const scroller = event.defaultPrevented ? undefined : scrollerAt(event.target, panel);
      if (!scroller) return;
      const before = scroller.scrollTop;
      scroller.scrollTop += wheelPixels(event, scroller.clientHeight);
      if (scroller.scrollTop !== before) event.preventDefault();
    };
    panel.addEventListener("wheel", scroll, { passive: false });
    return () => panel.removeEventListener("wheel", scroll);
  }, [panel, manual]);
  return (
    <PortalContainerContext value={container}>
      <Radix.Portal container={container ?? undefined}>
        <Radix.Content
          sideOffset={4}
          {...useMenuBounds()}
          {...props}
          ref={useComposedRefs(ref, setPanel)}
          data-slot="popover-content"
          style={undraggable(style)}
          onEscapeKeyDown={escapeOutsideIme(props.onEscapeKeyDown)}
          className={cn(
            "z-[60] max-h-(--radix-popover-content-available-height) max-w-(--radix-popover-content-available-width) outline-none",
            tones[tone],
            popIn,
            className,
          )}
        />
      </Radix.Portal>
    </PortalContainerContext>
  );
}
