import type { ComponentProps, MouseEvent } from "react";
import type { DropdownMenuContent } from "../../../shared/ui/dropdown-menu";

type Outside = Parameters<NonNullable<ComponentProps<typeof DropdownMenuContent>["onPointerDownOutside"]>>[0];

const secondary = (event: { button: number; ctrlKey: boolean }) => event.button === 2 || (event.button === 0 && event.ctrlKey);

export function rowMenu(selector: string, id: string, open: boolean) {
  return {
    row: {
      "data-row-menu": id,
      onMouseDown: (event: MouseEvent) => {
        if (open && secondary(event)) event.preventDefault();
      },
    },
    content: {
      onPointerDownOutside: (event: Outside) => {
        const row = (event.target as Element).closest<HTMLElement>(selector);
        if (row?.dataset.rowMenu === id && secondary(event.detail.originalEvent)) event.preventDefault();
      },
    },
  };
}
