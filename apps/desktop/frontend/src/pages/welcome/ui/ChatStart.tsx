import { BrandMark } from "../../../widgets/app-shell/ui/BrandMark";
import { useState, type ReactNode } from "react";
import { msg } from "../../../shared/i18n/use-translate";
import { MenuBoundary } from "../../../shared/ui/menu-surface";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { ChatContext, HomeActions, HomeContext, HomeFooter } from "./HomeControls";
import { Folder, Layers, MessageSquare } from "lucide-react";
import { openProjectless } from "../../../entities/session/model/projectless";
import { setHomeMode } from "../../../features/work-task/home-mode";
import { TaskModes } from "../../../features/work-task/TaskModes";
import { requestFocus } from "../../../shared/commands/ui-actions";
import { RecentChats } from "./RecentChats";
import "./chat-start.css";

export function ChatStart({
  projectless,
  workspaceId,
  threadId,
  busy,
  onPrompt,
  children,
  task,
}: {
  task?: ReactNode;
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
        {!threadId && <div className="home-top">
          <BrandMark home className="home-context-logo" />
          <TaskModes
            label={msg("Where to work")}
            value={projectless ? "none" : task ? "task" : "project"}
            disabled={busy}
            options={[
              { id: "project", label: msg("In a project"), icon: Folder },
              { id: "task", label: msg("Several repositories"), icon: Layers },
              { id: "none", label: msg("Without a project"), icon: MessageSquare },
            ]}
            onChange={(mode) => {
              if (mode === "none") return openProjectless();
              setHomeMode(mode);
              if (projectless) navigate({ screen: "welcome" });
              requestFocus("composer");
            }}
          />
        </div>}
        {!workspaceId ? (
          <div className="home-context">
            {threadId && <BrandMark home className="home-context-logo" />}
            <span className="home-context-label"><span className="truncate">{msg("New chat without a project")}</span></span>
          </div>
        ) : task ? (
          <div className="home-context">
            {threadId && <BrandMark home className="home-context-logo" />}
            <span className="home-context-label"><span className="truncate">{msg("New task")}</span></span>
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
        {task ?? (workspaceId ? <HomeActions workspaceId={workspaceId} onPrompt={onPrompt} /> : (
          <p className="text-xs text-muted-foreground">{msg("Chats here are available in every space. Each chat has its own folder.")}</p>
        ))}
        {workspaceId && !threadId && (
          <>
            {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
            {!task && <RecentChats workspaceId={workspaceId} />}
            <HomeFooter />
          </>
        )}
      </div>
    </div>
  );
}
