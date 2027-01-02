import { openProjectless } from "../../../entities/session/model/projectless";
import { msg } from "../../../shared/i18n/use-translate";
import type { WaitingChat } from "../model/sidebar-lists";
import { SidebarStatus } from "./SidebarStatus";
import { openWorkspace } from "./WorkspaceMenu";
import { openInboxTab } from "./inbox/model";

export function SidebarWaiting({ chats }: { chats: WaitingChat[] }) {
  const [first] = chats;
  if (!first) return null;
  const openFirst = () => first.workspaceId ? openWorkspace(first.workspaceId, first.id) : openProjectless(first.id);
  return (
    <div className="ws-waiting">
      <button type="button" className="ws-waiting-main" aria-label={msg("{{name}} is waiting for you", { name: first.name })} aria-description={first.question} onClick={openFirst}>
        <SidebarStatus state="needs" />
        <span className="ws-waiting-label">
          <b>{msg("{{name}} is waiting for you", { name: first.name })}</b>
          <small>{first.question}</small>
        </span>
      </button>
      {chats.length > 1 && (
        <button type="button" className="ws-waiting-more" onClick={() => openInboxTab("waiting")}>
          {msg("More {{count}}", { count: chats.length - 1 })}
        </button>
      )}
    </div>
  );
}
