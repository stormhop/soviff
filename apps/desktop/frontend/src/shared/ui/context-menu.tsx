import type { ComponentProps } from "react";
import * as Radix from "radix-ui/context-menu";
import { createMenuKit } from "./menu-kit";

const kit = createMenuKit("context-menu", Radix as unknown as Parameters<typeof createMenuKit>[1]);

export function ContextMenu(props: ComponentProps<typeof Radix.Root>) {
  return <Radix.Root modal={false} {...props} />;
}

export const ContextMenuTrigger = Radix.Trigger;
export const ContextMenuSub = Radix.Sub;
export const ContextMenuContent = kit.Content as (props: Omit<ComponentProps<typeof kit.Content>, "side" | "align" | "sideOffset">) => React.ReactNode;
export const ContextMenuSubContent = kit.SubContent;
export const ContextMenuSubTrigger = kit.SubTrigger;
export const ContextMenuItem = kit.Item;
export const ContextMenuCheckboxItem = kit.CheckboxItem;
export const ContextMenuLabel = kit.Label;
export const ContextMenuSeparator = kit.Separator;
