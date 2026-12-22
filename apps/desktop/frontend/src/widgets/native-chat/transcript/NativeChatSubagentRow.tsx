import { memo } from "react";
import { AlertCircle, Bot, Check, Loader2, X } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useSubagentPanelStore } from "../model/subagent-panel-store";
import { formatDurationMs } from "./lib/activity-summary";
import { SubagentQuiet } from "./SubagentQuiet";
import { formatSubagentTokens, subagentStepText, subagentView } from "./lib/subagent-view";

export const NativeChatSubagentRow = memo(function NativeChatSubagentRow({
  threadId,
  itemId,
}: {
  threadId: string;
  itemId: string;
}) {
  const item = useThreadsStore((s) => s.itemsById[itemId]);
  const openSubagent = useSubagentPanelStore((s) => s.openSubagent);
  if (!item) return null;
  const view = subagentView(item);
  const live = view.state === "working" || view.state === "needs-you";
  const dur = formatDurationMs(view.durationMs);
  const tokens = formatSubagentTokens(view.tokenCount);
  const latest = live && view.latest && view.latest.kind !== "message" ? subagentStepText(view.latest) : "";
  return (
    <button
      type="button"
      data-native-chat-subagent-row={view.state}
      aria-label={msg("Show subagent {{v0}}", { v0: view.name })}
      className="group flex w-fit max-w-full items-center gap-2 rounded-lg border border-border/70 bg-muted/30 px-2.5 py-1 text-left text-xs text-chat-foreground hover:bg-accent"
      onClick={() => openSubagent(threadId, itemId)}
    >
      {view.state === "needs-you" ? (
        <AlertCircle className="size-3.5 shrink-0 text-status-warning-text" />
      ) : live ? (
        <Loader2 className="size-3.5 shrink-0 animate-spin text-status-warning-text" />
      ) : view.state === "failed" ? (
        <X className="size-3.5 shrink-0 text-destructive" />
      ) : view.state === "stopped" ? (
        <Bot className="size-3.5 shrink-0 text-chat-foreground-faint" />
      ) : (
        <Check className="size-3.5 shrink-0 text-status-success" />
      )}
      <span className={`truncate font-medium ${live ? "shimmer" : ""}`}>
        {msg("Subagent · ")}
        {view.name}
      </span>
      {view.state === "needs-you" && (
        <span className="shrink-0 rounded bg-status-warning/15 px-1.5 py-0.5 text-3xs font-medium leading-none text-status-warning-text">
          {msg("Needs you")}
        </span>
      )}
      {view.background && live && (
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium leading-none text-muted-foreground">
          {msg("Background")}
        </span>
      )}
      <SubagentQuiet since={view.quietSince} />
      {latest && <span className="min-w-0 truncate text-chat-foreground-faint">{latest}</span>}
      {view.state === "stopped" && <span className="shrink-0 text-chat-foreground-faint">{msg("Stopped")}</span>}
      {dur && <span className="shrink-0 tabular-nums text-chat-foreground-faint">{dur}</span>}
      {tokens && (
        <span className="shrink-0 tabular-nums text-chat-foreground-faint">
          {msg("{{v0}} tok", { v0: tokens })}
        </span>
      )}
    </button>
  );
});
