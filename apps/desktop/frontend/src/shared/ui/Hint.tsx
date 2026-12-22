import type { ReactElement } from "react";
import { formatKeys } from "../../app/platform";
import { Tooltip, TooltipTrigger, TooltipContent } from "./tooltip";

export function Hint({ label, keys, side, children }: { label?: string; keys?: string; side?: "top" | "right" | "bottom" | "left"; children: ReactElement }) {
  if (!label) return children;
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent side={side} sideOffset={4}>{label}{keys && "  " + formatKeys(keys.split(","))}</TooltipContent>
  </Tooltip>;
}
