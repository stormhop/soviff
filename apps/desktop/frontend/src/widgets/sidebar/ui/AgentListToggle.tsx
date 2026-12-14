import { useId } from "react";
import { ChevronDown } from "lucide-react";
import type { Thread } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { agentState, AgentStateDot } from "../../../shared/ui/agent-state-dot";
import { sidebarState, SidebarStatus, statusPriority } from "./SidebarStatus";

function AgentSummary({ id, threads, defaultProvider }: { id: string; threads: Thread[]; defaultProvider: string }) {
  const visible = threads.slice(0, threads.length === 2 ? 1 : 2);
  let state = "idle";
  for (const thread of threads) {
    const next = sidebarState(thread.status, thread.unread);
    if (statusPriority(next) > statusPriority(state)) state = next;
  }
  const done = state === "idle" && threads.every((thread) => agentState(thread.status) === "done");
  return (
    <span id={id} className="ws-agents-summary">
      {state === "unread" ? <SidebarStatus state={state} /> : <AgentStateDot status={done ? "done" : state} size="md" />}
      {visible.map((thread) => (
        <AgentIcon key={thread.id} agent={thread.provider || defaultProvider} className="size-3.5" />
      ))}
      <span>+{threads.length - visible.length}</span>
    </span>
  );
}

export function AgentListToggle({ threads, defaultProvider, name, collapsed, toggle }: {
  threads: Thread[];
  defaultProvider: string;
  name: string;
  collapsed: boolean;
  toggle: () => void;
}) {
  const summaryId = useId();
  return (
    <button
      type="button"
      className="ws-agents-toggle"
      aria-expanded={!collapsed}
      aria-describedby={summaryId}
      aria-label={msg(collapsed ? "Expand sessions in {{name}}" : "Collapse sessions in {{name}}", { name })}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key !== (collapsed ? "ArrowRight" : "ArrowLeft")) return;
        event.preventDefault();
        toggle();
      }}
    >
      {collapsed ? (
        <AgentSummary id={summaryId} threads={threads} defaultProvider={defaultProvider} />
      ) : (
        <span id={summaryId}>{msg("{{count}} agents", { count: threads.length })}</span>
      )}
      <ChevronDown size={13} />
    </button>
  );
}
