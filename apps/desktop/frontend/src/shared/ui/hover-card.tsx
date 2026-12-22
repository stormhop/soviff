import { createContext, useContext, useRef, type ComponentProps } from "react";
import * as Radix from "radix-ui/hover-card";
import { useControllableState } from "radix-ui/internal";
import { cn } from "../lib/utils";
import { floating, popIn } from "./overlay";
import { usePortalContainer } from "./portal-container-context";

const Press = createContext((_: boolean) => {});

export function HoverCard({ open, defaultOpen = false, onOpenChange, ...props }: ComponentProps<typeof Radix.Root>) {
  const [shown, show] = useControllableState({ prop: open, defaultProp: defaultOpen, onChange: onOpenChange });
  const pressed = useRef(false);
  return (
    <Press value={(down) => {
      pressed.current = down;
      if (down) show(false);
    }}>
      <Radix.Root {...props} open={shown} onOpenChange={(next) => show(next && !pressed.current)} />
    </Press>
  );
}

export function HoverCardTrigger(props: ComponentProps<typeof Radix.Trigger>) {
  const press = useContext(Press);
  return (
    <Radix.Trigger
      {...props}
      onPointerDown={(event) => { props.onPointerDown?.(event); press(true); }}
      onContextMenu={(event) => { props.onContextMenu?.(event); press(true); }}
      onPointerLeave={(event) => { props.onPointerLeave?.(event); press(false); }}
      onBlur={(event) => { props.onBlur?.(event); press(false); }}
      onFocus={(event) => {
        props.onFocus?.(event);
        if (!event.target.matches(":focus-visible")) event.preventDefault();
      }}
    />
  );
}

export function HoverCardContent({ className, ...props }: ComponentProps<typeof Radix.Content>) {
  return (
    <Radix.Portal container={usePortalContainer() ?? undefined}>
      <Radix.Content data-slot="hover-card-content" sideOffset={4} className={cn(floating, "z-50 w-64 p-4 outline-hidden", popIn, className)} {...props} />
    </Radix.Portal>
  );
}
