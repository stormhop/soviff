import { ChevronRight } from "lucide-react";
import { openActivity } from "../../../entities/ui-layout/model/sidebar-panel";
import type { SidebarList } from "../../../entities/ui-layout/model/sidebar-list";
import { openProjectless } from "../../../entities/session/model/projectless";
import { msg } from "../../../shared/i18n/use-translate";
import type { ListSummary, WaitingChat } from "../model/sidebar-lists";
import { SidebarStatus } from "./SidebarStatus";
import { openWorkspace } from "./WorkspaceMenu";
import "./sidebar-lists.css";

const labels: Record<SidebarList, string> = { tasks: "Tasks", projects: "Projects", chats: "Chats" };

export function SidebarLists({ value, lists, onChange }: {
  value: SidebarList;
  lists: Record<SidebarList, ListSummary>;
  onChange: (list: SidebarList) => void;
}) {
  return (
    <div className="ws-lists" role="group" aria-label={msg("Sidebar list")}>
      {(Object.keys(labels) as SidebarList[]).map((id) => {
        const { count, state } = lists[id];
        const signal = value !== id && state !== "idle";
        return (
          <button key={id} type="button" data-sidebar-list={id} aria-label={msg(labels[id])} aria-pressed={value === id} onClick={() => onChange(id)}>
            <span className="ws-list-label">
              <span className="truncate">{msg(labels[id])}</span>
              {!signal && count > 0 && <small>{count}</small>}
            </span>
            {signal && <SidebarStatus state={state} />}
          </button>
        );
      })}
    </div>
  );
}

export function SidebarWaiting({ chats }: { chats: WaitingChat[] }) {
  const [first] = chats;
  if (!first) return null;
  const single = chats.length === 1;
  return (
    <button
      type="button"
      className="ws-waiting"
      onClick={() => {
        if (!single) openActivity();
        else if (first.workspaceId) openWorkspace(first.workspaceId, first.id);
        else openProjectless(first.id);
      }}
    >
      <SidebarStatus state="needs" />
      <span>
        <b>{single ? msg("{{name}} is waiting for you", { name: first.name }) : msg("Waiting for you: {{count}}", { count: chats.length })}</b>
        <small>{single ? first.question : chats.map((chat) => chat.name).join(", ")}</small>
      </span>
      <ChevronRight size={14} />
    </button>
  );
}
