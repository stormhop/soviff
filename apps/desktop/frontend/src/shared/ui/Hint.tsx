import type { ReactElement } from "react";
import { formatKeys } from "../../app/platform";
import { Tooltip, TooltipTrigger, TooltipContent } from "./tooltip";

export function Hint({ label, keys, children }: { label?: string; keys?: string; children: ReactElement }) {
  if (!label) return children;
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent sideOffset={4}>{label}{keys && "  " + formatKeys(keys.split(","))}</TooltipContent>
  </Tooltip>;
}
