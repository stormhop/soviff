import type { ReactNode } from "react";

export function NativeChatCardFrame({ avatar, heading, title, children }: { avatar?: ReactNode; heading?: ReactNode; title?: ReactNode; children?: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={typeof title === "string" ? title : undefined}
      className="flex w-full min-w-0 gap-3 rounded-xl border border-border bg-chat-user-surface p-3 text-sm text-chat-foreground"
    >
      {avatar}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {heading && <div className="text-xs text-muted-foreground">{heading}</div>}
        {title && <div className="font-semibold">{title}</div>}
        {children}
      </div>
    </div>
  );
}
