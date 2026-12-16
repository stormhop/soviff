import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import * as ContextMenuPrimitive from "radix-ui/context-menu";

import { usePortalContainer } from "./portal-container-context";
import { cn } from "@/lib/utils";
import { handleOverlayCloseAutoFocus } from "@/lib/overlay-interaction/overlay-focus-ownership";
import {
  OverlayFocusScope,
  useOverlayFocusScope,
} from "./use-overlay-focus-scope";
import { handleImeOverlayEscape } from "@/lib/text-input/ime/ime-overlay-escape";
import { keepFocusWhileMenuCloses } from "./menu-item-closing-focus";
import { useMenuPointerHighlight } from "./menu-pointer-highlight";
import { MENU_SCROLL_CLASS, MENU_SURFACE_CLASS, useMenuBounds } from "./menu-surface";
import {
  MENU_LABEL_CLASS,
  MENU_ITEM_INDICATOR_CLASS,
  MENU_SUB_TRIGGER_CHEVRON_CLASS,
  MenuDensityProvider,
  menuIndicatorItemVariants,
  menuItemVariants,
  menuSeparatorVariants,
  menuSubTriggerVariants,
  useMenuDensity,
  type MenuDensity,
} from "./menu-item";

function ContextMenu({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return (
    <ContextMenuPrimitive.Root
      data-slot="context-menu"
      modal={false}
      {...props}
    />
  );
}

function ContextMenuTrigger({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  return (
    <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />
  );
}

function ContextMenuSub({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Sub>) {
  return <ContextMenuPrimitive.Sub data-slot="context-menu-sub" {...props} />;
}

function ContextMenuSubTrigger({
  className,
  inset,
  children,
  density,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger> & {
  inset?: boolean;
  density?: MenuDensity;
}) {
  const rowDensity = useMenuDensity(density);
  return (
    <ContextMenuPrimitive.SubTrigger
      data-slot="context-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        menuSubTriggerVariants({ density: rowDensity, menu: "context" }),
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className={MENU_SUB_TRIGGER_CHEVRON_CLASS} />
    </ContextMenuPrimitive.SubTrigger>
  );
}

const contentAnimationVariants = cva("", {
  variants: {
    animation: {
      default:
        "data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-150 data-[state=open]:zoom-in-[0.98]",
      none: "data-[state=closed]:pointer-events-none",
    },
  },
  defaultVariants: { animation: "default" },
});

function ContextMenuSubContent({
  className,
  animation,
  style,
  alignOffset = -5,
  density,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubContent> &
  VariantProps<typeof contentAnimationVariants> & {
    density?: MenuDensity;
  }) {
  const bounds = useMenuBounds();
  const pointerHighlight = useMenuPointerHighlight(props);
  const { ref: focusScopeRef, scope } = useOverlayFocusScope(
    pointerHighlight.ref,
  );
  const subDensity = useMenuDensity(density);
  return (
    <ContextMenuPrimitive.Portal container={usePortalContainer() ?? undefined}>
      <OverlayFocusScope value={scope}>
        <MenuDensityProvider value={subDensity}>
          <ContextMenuPrimitive.SubContent
            {...bounds}
            data-slot="context-menu-sub-content"

            alignOffset={alignOffset}
            className={cn(
              "z-[70] menu-list-bounds origin-(--radix-context-menu-content-transform-origin)",
              MENU_SCROLL_CLASS,
              MENU_SURFACE_CLASS,
              contentAnimationVariants({ animation }),
              className,
            )}

            style={
              {
                ...style,
                "--wails-draggable": "no-drag",
                WebkitAppRegion: "no-drag",
              } as React.CSSProperties
            }
            {...props}
            {...pointerHighlight}
            ref={focusScopeRef}
            onEscapeKeyDown={(event) =>
              handleImeOverlayEscape(event, props.onEscapeKeyDown)
            }
          />
        </MenuDensityProvider>
      </OverlayFocusScope>
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuContent({
  className,
  animation,
  style,
  density = "default",
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content> &
  VariantProps<typeof contentAnimationVariants> & {
    density?: MenuDensity;
  }) {
  const bounds = useMenuBounds();
  const pointerHighlight = useMenuPointerHighlight(props);
  const { ref: focusScopeRef, scope } = useOverlayFocusScope(
    pointerHighlight.ref,
  );
  return (
    <ContextMenuPrimitive.Portal container={usePortalContainer() ?? undefined}>
      <OverlayFocusScope value={scope}>
        <MenuDensityProvider value={density}>
          <ContextMenuPrimitive.Content
            {...bounds}
            data-slot="context-menu-content"
            className={cn(
              "z-[70] menu-list-bounds origin-(--radix-context-menu-content-transform-origin)",
              MENU_SCROLL_CLASS,
              MENU_SURFACE_CLASS,
              contentAnimationVariants({ animation }),
              className,
            )}

            style={
              {
                ...style,
                "--wails-draggable": "no-drag",
                WebkitAppRegion: "no-drag",
              } as React.CSSProperties
            }
            {...props}
            onCloseAutoFocus={(event) =>
              handleOverlayCloseAutoFocus(event, props.onCloseAutoFocus)
            }
            {...pointerHighlight}
            ref={focusScopeRef}
            onEscapeKeyDown={(event) =>
              handleImeOverlayEscape(event, props.onEscapeKeyDown)
            }
          />
        </MenuDensityProvider>
      </OverlayFocusScope>
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuItem({
  className,
  inset,
  variant = "default",
  density,
  onPointerMove,
  onPointerLeave,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  inset?: boolean;
  variant?: "default" | "destructive";
  density?: MenuDensity;
}) {
  const rowDensity = useMenuDensity(density);
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        menuItemVariants({ density: rowDensity, menu: "context" }),
        className,
      )}
      onPointerMove={keepFocusWhileMenuCloses(onPointerMove)}
      onPointerLeave={keepFocusWhileMenuCloses(onPointerLeave)}
      {...props}
    />
  );
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Label> & {
  inset?: boolean;
}) {
  return (
    <ContextMenuPrimitive.Label
      data-slot="context-menu-label"
      data-inset={inset}
      className={cn(MENU_LABEL_CLASS, className)}
      {...props}
    />
  );
}

function ContextMenuCheckboxItem({
  className,
  children,
  density,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.CheckboxItem> & {
  density?: MenuDensity;
}) {
  const rowDensity = useMenuDensity(density);
  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      className={cn(menuIndicatorItemVariants({ density: rowDensity }), className)}
      {...props}
    >
      <span className={MENU_ITEM_INDICATOR_CLASS}>
        <ContextMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-3.5" />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  );
}

function ContextMenuSeparator({
  className,
  density,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator> & {
  density?: MenuDensity;
}) {
  const rowDensity = useMenuDensity(density);
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn(menuSeparatorVariants({ density: rowDensity }), className)}
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuCheckboxItem,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
};
