import { createContext, useContext, useMemo, type ComponentProps } from "react";
import * as Radix from "radix-ui/dropdown-menu";
import { useControllableState } from "radix-ui/internal";
import { createMenuKit } from "./menu-kit";

const Close = createContext(() => {});
const kit = createMenuKit("dropdown-menu", Radix);

export const useDropdownMenuClose = () => useContext(Close);

export function DropdownMenu({ open, defaultOpen = false, onOpenChange, ...props }: ComponentProps<typeof Radix.Root>) {
  const [shown, show] = useControllableState({ prop: open, defaultProp: defaultOpen, onChange: onOpenChange });
  const close = useMemo(() => () => show(false), [show]);
  return (
    <Close value={close}>
      <Radix.Root {...props} open={shown} onOpenChange={show} />
    </Close>
  );
}

export const DropdownMenuTrigger = Radix.Trigger;
export const DropdownMenuRadioGroup = Radix.RadioGroup;
export const DropdownMenuSub = Radix.Sub;
export const DropdownMenuContent = kit.Content;
export const DropdownMenuSubContent = kit.SubContent;
export const DropdownMenuSubTrigger = kit.SubTrigger;
export const DropdownMenuItem = kit.Item;
export const DropdownMenuCheckboxItem = kit.CheckboxItem;
export const DropdownMenuRadioItem = kit.RadioItem;
export const DropdownMenuLabel = kit.Label;
export const DropdownMenuSeparator = kit.Separator;
