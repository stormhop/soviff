import { useState, type ReactNode } from "react";
import { msg } from "../../../shared/i18n/use-translate";
import { MenuBoundary } from "../../../shared/ui/menu-surface";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { ChatContext, HomeActions, HomeContext, HomeFooter } from "./HomeControls";
import { RecentChats } from "./RecentChats";
import "./chat-start.css";

export function ChatStart({
  projectless,
  workspaceId,
  threadId,
  busy,
  onPrompt,
  children,
}: {
  projectless?: boolean;
  workspaceId?: string;
  threadId: string;
  busy: boolean;
  onPrompt: (text: string) => void;
  children: ReactNode;
}) {
  const error = useWorkspaceStore((s) => s.welcomeError);
  const navigate = useRouterStore((s) => s.navigate);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  if (!workspaceId && !projectless) return children;

  return (
    <div ref={threadId ? undefined : setArea} className="chat-start scrollbar-sleek" role={threadId ? undefined : "main"}>
      <div className="chat-start-body" inert={busy}>
        {!workspaceId ? (
          <div className="home-context">
            <img className="home-context-logo" src="/soviff.png" alt="Soviff" />
            <span className="home-context-label"><span className="truncate">{msg("New chat without a project")}</span></span>
          </div>
        ) : threadId ? (
          <ChatContext workspaceId={workspaceId} />
        ) : (
          <MenuBoundary value={area}>
            <HomeContext
              workspaceId={workspaceId}
              onSelect={(next) => {
                if (next !== workspaceId) navigate({ screen: "welcome", homeWorkspaceId: next }, { replace: true });
              }}
            />
          </MenuBoundary>
        )}
        {children}
        {workspaceId ? <HomeActions workspaceId={workspaceId} onPrompt={onPrompt} /> : (
          <p className="text-xs text-muted-foreground">{msg("Chats here are available in every space. Each chat has its own folder.")}</p>
        )}
        {workspaceId && !threadId && (
          <>
            {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
            <RecentChats workspaceId={workspaceId} />
            <HomeFooter />
          </>
        )}
      </div>
    </div>
  );
}
