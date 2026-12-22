import type { ReactNode } from "react";
import { AlertCircle, AlertTriangle, ChevronRight, Info, type LucideIcon } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { cn } from "../../../shared/lib/utils";

export type NativeChatNoticeTone = "warning" | "error" | "notice";

const tones: Record<NativeChatNoticeTone, { color: string; icon: LucideIcon }> = {
  warning: { color: "text-chat-warning", icon: AlertTriangle },
  error: { color: "text-destructive", icon: AlertCircle },
  notice: { color: "text-chat-foreground-faint", icon: Info },
};

export function NativeChatDetailsDisclosure({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  return (
    <details className="group text-xs text-chat-foreground-faint">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 font-mono hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 truncate">{summary}</span>
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none group-open:rotate-90"
        />
      </summary>
      <pre
        data-native-chat-code-content
        className="scrollbar-sleek mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted p-2 font-mono text-xs text-foreground"
      >
        {children}
      </pre>
    </details>
  );
}

export function NativeChatNoticeRow({
  tone,
  text,
  detail,
  action,
  footer,
  resolved = false,
  messageId,
}: {
  tone: NativeChatNoticeTone | null;
  text: string;
  detail?: string;
  action?: ReactNode;
  footer?: ReactNode;
  resolved?: boolean;
  messageId?: string;
}) {
  const Icon = tone && tones[tone].icon;
  const trimmed = detail?.trim();
  return (
    <div
      data-native-chat-notice={tone ?? "plain"}
      data-native-chat-message-id={messageId}
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "space-y-2 text-sm text-chat-foreground",
        tone && !resolved && "rounded-lg border border-border p-3",
        tone && tones[resolved ? "notice" : tone].color,
      )}
    >
      <div className="flex items-start gap-2">
        {Icon ? <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> : null}
        <p className="min-w-0 flex-1 select-text whitespace-pre-wrap break-words">{text}</p>
        {action}
      </div>
      {footer}
      {trimmed && trimmed !== text.trim() ? (
        <NativeChatDetailsDisclosure summary={msg("Details")}>{trimmed}</NativeChatDetailsDisclosure>
      ) : null}
    </div>
  );
}
