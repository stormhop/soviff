import { CornerDownLeft } from "lucide-react";

export function ButtonKeyHint({ modifierLabel }: { modifierLabel?: string }) {
  return (
    <kbd aria-hidden className="ml-1 inline-flex items-center gap-0.5 rounded-sm bg-current/10 px-1 py-0.5 font-sans text-3xs">
      {modifierLabel}
      <CornerDownLeft className="size-3" />
    </kbd>
  );
}
