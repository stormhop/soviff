import { createContext, useContext } from "react";

export const MenuBoundary = createContext<HTMLElement | null>(null);

export function useMenuBounds() {
  const boundary = useContext(MenuBoundary);
  return {
    collisionBoundary: boundary ?? undefined,
    collisionPadding: 8,
    sticky: "always" as const,
  };
}

export const MENU_SURFACE_CLASS =
  "rounded-menu border border-menu-border bg-popover p-1 text-ui text-popover-foreground shadow-floating";

export const MENU_SCROLL_CLASS =
  "overflow-x-hidden overflow-y-auto overscroll-contain scrollbar-sleek";
