import type { CSSProperties } from "react";

const enter = "duration-(--motion-fast) ease-(--motion-ease) motion-safe:data-[state=open]:animate-in data-[state=open]:fade-in-0";
const leave = "motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0";
export const popIn = `${enter} data-[state=open]:zoom-in-[0.97]`;
export const fade = `${enter} ${leave}`;
export const dialogMotion = `${popIn} ${leave} duration-(--motion-normal) data-[state=closed]:zoom-out-[0.97]`;
export const floating =
  "rounded-xl bg-floating-surface text-ui text-popover-foreground shadow-floating backdrop-blur-2xl";
export const focusRing =
  "outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-composer-ring";
export const invalid = "aria-invalid:border-destructive aria-invalid:ring-destructive/30";
export const icons = "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

export const undraggable = (style?: CSSProperties) => ({ ...style, "--wails-draggable": "no-drag" }) as CSSProperties;
