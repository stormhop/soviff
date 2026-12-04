import { MessageSquare, TriangleAlert } from "lucide-react";
import "./native-chat-empty-state.css";

export function agentLabel(kind?: string, name?: string) {
  if (kind === "codex") return "Codex";
  if (kind === "claude") return "Claude";
  return name || "the agent";
}

export function emptyStateCopy(kind: "loading" | "empty" | "error" | "history", agent: string, message?: string) {
  switch (kind) {
    case "loading":
      return { title: "Loading conversation…", subtitle: "Reading the agent transcript." };
    case "error":
      return { title: "Could not load conversation", subtitle: message || "The transcript could not be read." };
    case "history":
      return { title: "No conversation here", subtitle: "No conversation history is available." };
    case "empty":
      return { title: "Start a chat with " + agent, subtitle: "Ask " + agent + " to inspect code, explain output, or make a change." };
  }
}

export function NativeChatEmptyState({
  kind,
  agent,
  message,
}: {
  kind: "loading" | "empty" | "error" | "history";
  agent: string;
  message?: string;
}) {
  const copy = emptyStateCopy(kind, agent, message);
  return (
    <div className="native-chat-empty-state h-full min-h-0 w-full flex-1 overflow-hidden bg-chat-pane" role={kind === "loading" ? "status" : undefined} aria-label={kind === "loading" ? "Loading conversation" : undefined}>
      <div className="scrollbar-sleek flex h-full min-h-0 w-full flex-col justify-center-safe overflow-y-auto">
        <div className="native-chat-empty-state-content flex w-full shrink-0 flex-col items-center gap-3 p-6 text-center">
          <div className="native-chat-empty-state-icon">
            <div
              className={
                kind === "error"
                  ? "flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive"
                  : "flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground"
              }
            >
              {kind === "error" ? <TriangleAlert className="size-6" /> : <MessageSquare className="size-6" />}
            </div>
          </div>
          <p className="text-sm font-medium text-chat-foreground-strong">{copy.title}</p>
          {copy.subtitle ? <p className="max-w-sm text-xs text-balance text-chat-foreground-faint">{copy.subtitle}</p> : null}
        </div>
      </div>
    </div>
  );
}
