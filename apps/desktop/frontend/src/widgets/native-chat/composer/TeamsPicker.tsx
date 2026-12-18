import { useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  GitBranch,
  LockKeyhole,
  Settings2,
  ShieldCheck,
  SquarePen,
  UsersRound,
} from "lucide-react";
import type { Team } from "../../../entities/session/model/generated";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../../shared/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { msg } from "../../../shared/i18n/use-translate";
import { effortLabel } from "../../../entities/harness/model/types";

type Props = {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  teams: Team[];
  team?: Team;
  role?: string;
  enabled?: boolean;
  defaultId?: string;
  onSelect: (team?: Team) => void;
  onManage: () => void;
  onNewChat?: () => void;
  onOpenCoordinator?: () => void;
  stale?: boolean;
  deleted?: boolean;
  disabled?: boolean;
  locked?: boolean;
};

function roster(team: Team) {
  return [
    { name: msg("Coordinator"), value: team.coordinator },
    { name: msg("Implementation"), value: team.implementation },
    ...(team.review ? [{ name: msg("Reviewer"), value: team.review }] : []),
  ];
}

export function TeamsPicker({
  open,
  onOpenChange,
  teams,
  team,
  role,
  enabled = true,
  defaultId,
  onSelect,
  onManage,
  onNewChat,
  onOpenCoordinator,
  stale,
  deleted,
  disabled,
  locked = false,
}: Props) {
  const [choosing, choose] = useState(false);
  const child = team && role && role !== "coordinator";
  const label = child
    ? team.name +
      " · " +
      msg(role === "research" ? "Researcher" : role === "implementation" ? "Implementation" : "Reviewer")
    : team?.name || msg("Teams");
  const preferred = teams.find((t) => t.id === defaultId);
  const options = preferred
    ? [preferred, ...teams.filter((t) => t.id !== preferred.id)]
    : teams;
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (!next) choose(false);
        onOpenChange?.(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant={team ? "secondary" : "ghost-muted"}
              size="xs"
              disabled={disabled}
              aria-label={msg("Choose a team")}
              aria-description={team ? label : undefined}
              className={
                team
                  ? "max-w-[min(16rem,40cqi)] bg-accent text-accent-foreground"
                  : "max-w-36"
              }
            >
              <UsersRound className="size-3.5" />
              <span
                data-team-label
                data-composer-label={team ? undefined : ""}
                className="flex min-w-0 items-center gap-1"
              >
                <span className="truncate">{label}</span>
                <ChevronDown className="size-3" />
              </span>
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          collisionPadding={8}
          className="max-w-[min(20rem,90vw)] wrap-anywhere"
        >
          {team ? label : msg("Choose a team")}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-92 max-w-[90vw]">
        {!enabled && !locked ? (
          <div className="flex flex-col items-center gap-2 p-4 text-center text-sm">
            <LockKeyhole className="size-5 text-muted-foreground" />
            <strong>{msg("Orchestration is off")}</strong>
            <p>{msg("Enable orchestration to start team chats.")}</p>
          </div>
        ) : team && !choosing ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 py-2">
              <strong className="min-w-0 text-sm wrap-anywhere">
                {team.name}
              </strong>
              <span className="shrink-0 text-xs text-muted-foreground">
                {msg(locked ? "Saved composition" : "Team members")}
              </span>
            </div>
            {roster(team).map(({ name, value }) => (
              <div
                key={name}
                className="flex items-center gap-2 border-t border-border px-2 py-2 text-xs"
              >
                <AgentIcon agent={value.provider} className="size-4" />
                <span className="min-w-0 flex-1">{name}</span>
                <span className="max-w-3/5 truncate text-right">
                  <span className="block truncate font-mono">
                    {value.model}
                  </span>
                  {value.effort && (
                    <span className="block text-muted-foreground">
                      {value === team.implementation && team.adaptiveEffort ? msg("High · Max for complex tasks") : effortLabel(value.effort)}
                    </span>
                  )}
                </span>
              </div>
            ))}
            <div className="flex items-center gap-2 border-t border-border px-2 py-2 text-xs text-muted-foreground">
              <GitBranch className="size-3.5" />
              <span>
                {msg(
                  team.readOnly
                    ? "Read-only research"
                    : team.separateWorktrees
                      ? "Separate worktrees"
                      : "Current workspace",
                )}
              </span>
              <span className="ml-auto">
                {msg("Up to {{v0}} workers", { v0: team.maxParallel })}
              </span>
            </div>
            {team.review && (
              <div className="px-2 pb-2 text-xs text-muted-foreground">
                {msg("Review timing")} · {team.finalReview ? msg("At the end") : msg("After each task")}
              </div>
            )}
            {stale && !locked && !deleted && (
              <DropdownMenuItem
                onSelect={() => onSelect(teams.find((t) => t.id === team.id))}
              >
                {msg("Refresh team")}
              </DropdownMenuItem>
            )}
            {stale && (
              <div className="flex items-start gap-1.5 border-t border-border px-2 py-2 text-xs text-status-warning-text">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                {!locked
                  ? msg(
                      "This team changed in settings. Refresh the team selection before sending.",
                    )
                  : deleted
                    ? msg(
                        "This team was deleted. A copy of this saved composition will be created for the new chat.",
                      )
                    : msg(
                        "This chat keeps its saved team composition. New chats use the current team settings.",
                      )}
              </div>
            )}
            <DropdownMenuSeparator />
            {!locked && (
              <DropdownMenuItem
                onSelect={(event) => {
                  event.preventDefault();
                  choose(true);
                }}
              >
                <UsersRound />
                {msg("Switch team")}
              </DropdownMenuItem>
            )}
            {locked && onNewChat && (
              <DropdownMenuItem onSelect={onNewChat}>
                <SquarePen />
                {msg(
                  deleted
                    ? "Create a copy and start a chat"
                    : "New chat with this team",
                )}
              </DropdownMenuItem>
            )}
            {onOpenCoordinator && (
              <DropdownMenuItem onSelect={onOpenCoordinator}>
                <ArrowRight />
                {msg("Open coordinator chat")}
              </DropdownMenuItem>
            )}
          </>
        ) : (
          <>
            <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
              {msg("Teams")}
            </div>
            {options.length ? (
              options.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  className="gap-2 py-2"
                  onSelect={() => onSelect(item)}
                >
                  <span className="flex w-14 shrink-0 -space-x-1">
                    {roster(item).map(({ name, value }) => (
                      <span
                        key={name}
                        className="flex size-5 items-center justify-center rounded-full border border-border bg-popover"
                      >
                        <AgentIcon
                          agent={value.provider}
                          className="size-3.5"
                        />
                      </span>
                    ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="min-w-0 font-medium wrap-anywhere">
                        {item.name}
                      </span>
                      {item.id === defaultId && (
                        <span className="text-2xs text-muted-foreground">
                          {msg("Default")}
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {item.coordinator.model} → {item.implementation.model}
                    </span>
                  </span>
                  {team?.id === item.id ? (
                    <Check />
                  ) : item.review ? (
                    <ShieldCheck />
                  ) : null}
                </DropdownMenuItem>
              ))
            ) : (
              <div className="px-2 py-2 text-xs text-muted-foreground">
                {msg("No teams yet. Create one in settings.")}
              </div>
            )}
          </>
        )}
        {!locked && team && (
          <DropdownMenuItem onSelect={() => onSelect(undefined)}>
            {msg("Use one agent")}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onManage}>
          <Settings2 />
          {msg("Manage teams")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
