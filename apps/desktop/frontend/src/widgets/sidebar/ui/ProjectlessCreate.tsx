import { useRef, useState, type ReactElement } from "react";
import { Settings2 } from "lucide-react";
import { openProjectless, projectlessDraft } from "../../../entities/session/model/projectless";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";
import { AgentProviderRow, type NewChatOptions } from "../../tab-bar/NewTabMenu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";

export function ProjectlessCreate({
  children,
  onStart,
  side = "bottom",
}: {
  children: ReactElement;
  onStart?: () => void;
  side?: "right" | "bottom";
}) {
  const { data: agents, isPending } = useProvidersQuery();
  const starting = useRef(false);
  const [open, setOpen] = useState(false);
  const current = open ? useThreadsStore.getState().getDraft("", projectlessDraft) : undefined;
  function choose(provider: string, options?: NewChatOptions) {
    const { getDraft, setDraft } = useThreadsStore.getState();
    const draft = getDraft("", projectlessDraft);
    const sameAgent = draft.route?.provider === provider;
    if (!sameAgent || options) {
      setDraft("", projectlessDraft, {
        ...draft,
        route: { provider, model: options?.model },
        settings: options
          ? {
              ...(sameAgent && draft.settings),
              effort: options.effort,
              serviceTier: options.serviceTier,
            }
          : undefined,
      });
    }
    starting.current = true;
    setOpen(false);
    onStart?.();
    openProjectless();
  }
  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (next) starting.current = false;
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        side={side}
        align="start"
        className="[--menu-min-width:12rem] [--menu-max-width:18rem]"
        onCloseAutoFocus={(event) => {
          if (starting.current) event.preventDefault();
        }}
      >
        <DropdownMenuLabel>{msg("Without a project")}</DropdownMenuLabel>
        {agents?.map((agent) => (
          <AgentProviderRow
            key={agent.id}
            agent={agent}
            repo=""
            initial={
              current?.route?.provider === agent.id
                ? {
                    model: current.route.model,
                    effort: current.settings?.effort,
                    serviceTier: current.settings?.serviceTier,
                  }
                : undefined
            }
            onLaunchChat={(options) => choose(agent.id, options)}
          />
        ))}
        {!agents?.length && (
          <DropdownMenuItem disabled={isPending} onSelect={() => openSettingsScreen("agents")}>
            <Settings2 />
            {isPending ? msg("Loading…") : msg("Set up agent")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
