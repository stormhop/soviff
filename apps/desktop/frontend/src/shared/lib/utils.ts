import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["ui", "caption", "detail", "heading", "display", "settings-detail", "settings-heading", "chat-code"],
      shadow: ["floating", "dialog", "notice"],
      radius: ["row", "icon", "control", "panel", "menu"],
    },
  },
});

export function cn(...values: ClassValue[]) {
  return twMerge(clsx(values));
}
