import type { ComponentProps, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Badge } from "../../../shared/ui/badge";

export function NativeChatPromptPill({ icon: Icon, avatar, label, spokenLabel, muted, selected, detail, trailing, ...props }: Omit<ComponentProps<typeof Badge>, "children"> & {
  icon: LucideIcon;
  avatar?: ReactNode;
  label: string;
  spokenLabel?: ReactNode;
  muted?: boolean;
  selected: boolean;
  detail?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <Badge dir="ltr" data-selected={selected} data-muted={muted} {...props}>
      {avatar ? <span aria-hidden className="grid size-3.5 shrink-0 place-items-center">{avatar}</span> : <Icon aria-hidden />}
      {spokenLabel && <span className="sr-only">{spokenLabel}</span>}
      <span aria-hidden={!!spokenLabel} className="min-w-0 truncate">
        {label}
        {detail !== undefined && <span className="opacity-70"> › {detail}</span>}
      </span>
      {trailing}
    </Badge>
  );
}
