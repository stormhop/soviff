import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  ChevronRight,
  Eye,
  Globe,
  ListTodo,
  Loader2,
  MessageSquare,
  Pencil,
  Plug,
  Search,
  Square,
  SquareTerminal,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { SubagentStep } from "../../../entities/session/model/types";
import { stopBackgroundTask } from "../../../shared/api/orchestration";
import { useSubagentPanelStore } from "../model/subagent-panel-store";
import { MarkdownContent } from "./MarkdownContent";
import { formatDurationMs } from "./lib/activity-summary";
import { SubagentQuiet } from "./SubagentQuiet";
import {
  formatSubagentTokens,
  subagentStateLabel,
  subagentView,
} from "./lib/subagent-view";

const STEP_ICONS: Record<string, LucideIcon> = {
  command: SquareTerminal,
  read: Eye,
  file_change: Pencil,
  search: Search,
  web: Globe,
  mcp_tool: Plug,
  tool: Wrench,
  subagent: Bot,
  message: MessageSquare,
  plan: ListTodo,
};

function StepRow({ step }: { step: SubagentStep }) {
  const Glyph = STEP_ICONS[step.kind] || Wrench;
  const running = step.status === "running";
  const failed = step.status === "failed";
  if (step.kind === "message") {
    return (
      <li data-subagent-step="message" className="flex gap-2 px-1 py-1">
        <Glyph aria-hidden className="mt-0.5 size-3.5 shrink-0 text-chat-foreground-faint" />
        <p className="line-clamp-3 min-w-0 whitespace-pre-wrap break-words text-chat-foreground">{step.title}</p>
      </li>
    );
  }
  const dur = running ? "" : formatDurationMs(step.durationMs);
  return (
    <li data-subagent-step={step.kind} data-subagent-step-status={step.status} className="flex min-w-0 items-center gap-2 px-1 py-1">
      <Glyph aria-hidden className={`size-3.5 shrink-0 ${failed ? "text-destructive" : "text-chat-foreground-faint"}`} />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className={`min-w-0 truncate font-mono text-2xs text-chat-foreground ${running ? "shimmer" : ""}`}>{step.title}</span>
        {step.detail && <span className="min-w-0 shrink truncate text-chat-foreground-faint">{step.detail}</span>}
      </span>
      {running ? (
        <Loader2 className="size-3 shrink-0 animate-spin text-chat-foreground-faint" />
      ) : failed ? (
        <span className="shrink-0 text-2xs text-destructive">{msg("Failed")}</span>
      ) : dur ? (
        <span className="shrink-0 tabular-nums text-2xs text-chat-foreground-faint">{dur}</span>
      ) : null}
    </li>
  );
}

export function NativeChatSubagentPanel({ threadId, itemId }: { threadId: string; itemId: string }) {
  const item = useThreadsStore((s) => s.itemsById[itemId]);
  const close = useSubagentPanelStore((s) => s.closeSubagent);
  const [promptOpen, setPromptOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const view = item ? subagentView(item) : null;
  const stepCount = view?.steps.length || 0;
  const live = view?.state === "working" || view?.state === "needs-you";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      e.preventDefault();
      close(threadId);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close, threadId]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && live && pinned.current) el.scrollTop = el.scrollHeight;
  }, [stepCount, live]);

  if (!view) return null;
  const dur = formatDurationMs(view.durationMs);
  const tokens = formatSubagentTokens(view.tokenCount);
  const empty =
    view.state === "working" || view.state === "needs-you"
      ? msg("No steps yet")
      : view.state === "stopped"
        ? msg("Stopped before replying")
        : msg("Ended without a reply");

  async function stop() {
    if (!view?.taskId) return;
    setStopping(true);
    setError("");
    try {
      await stopBackgroundTask(threadId, view.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStopping(false);
    }
  }

  return (
    <div
      data-native-chat-subagent-panel={view.state}
      role="region"
      aria-label={msg("Subagent {{v0}}", { v0: view.name })}
      className="absolute inset-0 z-30 flex flex-col bg-chat-canvas"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs">
        <nav aria-label={msg("Subagent path")} className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            onClick={() => close(threadId)}
            className="shrink-0 rounded px-1 py-0.5 text-chat-foreground-faint hover:bg-accent hover:text-chat-foreground"
          >
            {msg("Main agent")}
          </button>
          <ChevronRight className="size-3 shrink-0 text-chat-foreground-faint" />
          <span className="truncate font-semibold text-chat-foreground-strong">{view.name}</span>
          <span
            data-subagent-state={view.state}
            className={`ml-1 shrink-0 rounded-full px-2 py-0.5 text-3xs font-medium ${
              view.state === "needs-you"
                ? "bg-status-warning/15 text-status-warning-text"
                : view.state === "failed"
                  ? "bg-destructive/10 text-destructive"
                  : "bg-muted text-muted-foreground"
            }`}
          >
            {subagentStateLabel(view.state)}
          </span>
          <SubagentQuiet since={view.quietSince} />
        </nav>
        <div className="flex shrink-0 items-center gap-1.5 text-2xs tabular-nums text-chat-foreground-faint">
          {view.agentType && <span className="hidden sm:inline">{view.agentType}</span>}
          {dur && <span>{dur}</span>}
          {tokens && <span>{msg("{{v0}} tok", { v0: tokens })}</span>}
          {live && view.taskId && (
            <Button size="xs" variant="ghost" disabled={stopping} onClick={() => void stop()}>
              <Square className="size-3" />
              {msg("Stop")}
            </Button>
          )}
          <Button size="icon-xs" variant="ghost" aria-label={msg("Close subagent")} onClick={() => close(threadId)}>
            <X className="size-3.5" />
          </Button>
        </div>
      </div>
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-3 px-4 py-3 text-xs">
          {view.state === "needs-you" && (
            <div role="status" className="flex items-center gap-2 rounded-lg border border-status-warning/35 bg-status-warning/10 px-3 py-2 text-chat-foreground">
              <AlertCircle className="size-3.5 shrink-0 text-status-warning-text" />
              <span>{msg("{{v0}} needs you. Answer the request in the main chat.", { v0: view.name })}</span>
            </div>
          )}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          {view.prompt && (
            <section className="rounded-xl border border-chat-user-border bg-chat-user-surface px-3.5 py-2.5">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="font-medium text-chat-foreground-faint">{msg("Prompt")}</span>
                {view.prompt.split("\n").length > 4 || view.prompt.length > 400 ? (
                  <button
                    type="button"
                    className="text-chat-foreground-faint hover:text-chat-foreground"
                    onClick={() => setPromptOpen((v) => !v)}
                  >
                    {promptOpen ? msg("Show less") : msg("Show")}
                  </button>
                ) : null}
              </div>
              <div className={`whitespace-pre-wrap break-words ${promptOpen ? "" : "line-clamp-4"}`}>{view.prompt}</div>
            </section>
          )}
          <section aria-label={msg("Steps")}>
            {view.stepsDropped > 0 && (
              <p className="px-1 pb-1 text-chat-foreground-faint">
                {msg("{{count}} earlier steps hidden", { count: view.stepsDropped, defaultValue_one: "{{count}} earlier step hidden" })}
              </p>
            )}
            {view.steps.length ? (
              <ol className="flex flex-col">
                {view.steps.map((step) => (
                  <StepRow key={step.id} step={step} />
                ))}
              </ol>
            ) : !view.result ? (
              <p className="px-1 text-chat-foreground-faint">{empty}</p>
            ) : null}
          </section>
          {view.result ? (
            <section className="border-t border-border pt-3">
              <div className="mb-1 font-medium text-chat-foreground-faint">{msg("Result")}</div>
              <div className="text-sm">
                <MarkdownContent text={view.result} />
              </div>
            </section>
          ) : !live && view.steps.length ? (
            <p className="px-1 text-chat-foreground-faint">{empty}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
