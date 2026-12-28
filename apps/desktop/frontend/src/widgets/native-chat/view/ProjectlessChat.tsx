import { useEffect } from "react";
import { X } from "lucide-react";
import { chatDisplayTitle, type Provider } from "../../../entities/provider/model/types";
import {
  closeProjectless,
  isProjectless,
} from "../../../entities/session/model/projectless";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { RailPage, RailPageHeader } from "../../../pages/rail-page/RailPage";
import { api } from "../../../shared/api/client";
import { reportError } from "../../../shared/api/activity";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { ProjectlessCreate } from "../../sidebar/ui/ProjectlessCreate";
import { NativeChatLoadingCue } from "../transcript/NativeChatLoadingCue";
import { NativeChatView } from "./NativeChatView";

export function ProjectlessChat({
  threadId,
  providers,
  onSetup,
}: {
  threadId?: string;
  providers: Provider[];
  onSetup: (id?: string) => void;
}) {
  const thread = useThreadsStore((s) => (threadId ? s.threadsById[threadId] : undefined));
  const loaded = useThreadsStore((s) => s.loadedRepos[""]);
  const selected = isProjectless(thread) ? thread : undefined;
  const id = selected?.id || "";
  useEffect(() => {
    const store = useThreadsStore.getState();
    store.setActiveThreadId(id);
    store.setActiveThreadLoading(false);
    return () => {
      if (useThreadsStore.getState().activeThreadId === id) store.setActiveThreadId("");
    };
  }, [id]);
  return (
    <RailPage>
      <RailPageHeader title={selected ? chatDisplayTitle(selected.title) : msg("Without a project")}>
        <Hint label={msg("Close tab")}>
          <Button size="icon-toolbar" variant="ghost-muted" aria-label={msg("Close tab")} onClick={closeProjectless}>
            <X />
          </Button>
        </Hint>
      </RailPageHeader>
      {threadId && !selected ? (
        !loaded ? (
          <NativeChatLoadingCue label={msg("Opening conversation")} />
        ) : (
          <div className="m-auto flex flex-col items-center gap-3">
            <p>{msg("Chat is unavailable")}</p>
            <ProjectlessCreate><Button>{msg("New chat without a project")}</Button></ProjectlessCreate>
          </div>
        )
      ) : (
        <div className="min-h-0 flex-1">
          <NativeChatView
            key={id}
            projectless
            threadId={threadId}
            repo=""
            providers={providers}
            visible
            onSetup={onSetup}
            onReview={(path) => {
              if (id && path) void api("system/open-file", { threadId: id, path }).catch(reportError);
            }}
          />
        </div>
      )}
    </RailPage>
  );
}
