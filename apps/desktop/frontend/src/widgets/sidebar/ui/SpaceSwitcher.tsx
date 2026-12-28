import { useLayoutEffect, useState, type MouseEvent } from "react";
import { ChevronsUpDown, Plus, Settings2 } from "lucide-react";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import type { Space } from "../../../entities/session/model/generated";
import { projectSpaceId, selectSpace, spaceName, useActiveSpace, useSpaces } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { openSpaceSettings } from "../../../entities/workspace/model/workspace-actions";
import { services, useConnections } from "../../../features/spaces/connections";
import { openSpaceDialog } from "../../../features/spaces/space-dialogs";
import { getCommandShortcut } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { relativeTime } from "../../../shared/lib/relative-time";
import { Hint } from "../../../shared/ui/Hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../../../shared/ui/hover-card";
import { visibleSpaces, type SpaceChat } from "../model/space-chats";
import { SidebarStatus, statusPriority } from "./SidebarStatus";
import { openWorkspace } from "./WorkspaceMenu";

type SpaceChats = ReadonlyMap<string, SpaceChat[]>;

const activeWidth = 116;
const tileWidth = 34;
const cardLimit = 5;
const noChats: SpaceChat[] = [];

const topState = (chats: SpaceChat[]) => chats[0]?.state ?? "idle";

function summary(chats: SpaceChat[]) {
  const count = (...states: string[]) => chats.filter((chat) => states.includes(chat.state)).length;
  const needs = count("needs", "blocked");
  const failed = count("failed");
  const working = count("working");
  const done = count("unread");
  return [
    needs && msg("Needs you: {{total}}", { total: needs }),
    failed && msg("Failed: {{total}}", { total: failed }),
    working && msg("Working: {{total}}", { total: working }),
    done && msg("Done: {{total}}", { total: done }),
  ].filter(Boolean).join(" · ");
}

function useSlots() {
  const [node, ref] = useState<HTMLDivElement | null>(null);
  const [slots, setSlots] = useState(Infinity);
  useLayoutEffect(() => {
    if (!node || typeof ResizeObserver === "undefined") return;
    const update = () => {
      if (node.clientWidth) setSlots(Math.max(1, Math.floor((node.clientWidth - activeWidth) / tileWidth)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { node, ref, slots };
}

function Badge({ state }: { state: string }) {
  return state === "idle" ? null : <span className="ws-space-badge ws-space-status" aria-hidden><SidebarStatus state={state} /></span>;
}

function SpaceCard({ space, chats, now }: { space: Space; chats: SpaceChat[]; now: number }) {
  const more = chats.length - cardLimit;
  return (
    <>
      <header>
        <strong>{spaceName(space)}</strong>
        <span>{summary(chats)}</span>
      </header>
      {chats.slice(0, cardLimit).map(({ thread, state, question }) => (
        <button key={thread.id} type="button" onClick={() => openWorkspace(thread.workspaceId!, thread.id)}>
          <span className="ws-space-status">{state !== "idle" && <SidebarStatus state={state} />}</span>
          <span className="grid min-w-0 flex-1">
            <span className="truncate">{chatDisplayTitle(thread.title)}</span>
            {question && <small className="truncate">{question}</small>}
          </span>
          {state !== "needs" && (
            <small>{state === "failed" ? msg("Failed") : state === "unread" ? msg("Done") : relativeTime(thread.updatedAt, now)}</small>
          )}
        </button>
      ))}
      {more > 0 && (
        <button type="button" onClick={() => selectSpace(space.id)}>
          <span className="ws-space-status" />
          <small>{msg("{{count}} more in this space", { count: more })}</small>
        </button>
      )}
    </>
  );
}

function SpaceTile({ space, chats, now, select }: {
  space: Space;
  chats: SpaceChat[];
  now: number;
  select: (event: MouseEvent) => void;
}) {
  return (
    <HoverCard openDelay={200} closeDelay={150}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          className="ws-space-tile"
          aria-label={[msg("Switch to {{space}}", { space: spaceName(space) }), summary(chats)].filter(Boolean).join(". ")}
          onClick={select}
        >
          <SpaceIcon space={space} className="size-4" />
          <Badge state={topState(chats)} />
        </button>
      </HoverCardTrigger>
      <HoverCardContent align="start" collisionPadding={8} className="ws-space-card w-76 p-1.5">
        <SpaceCard space={space} chats={chats} now={now} />
      </HoverCardContent>
    </HoverCard>
  );
}

export function SpaceSwitcher({ chats, now }: { chats: SpaceChats; now: number }) {
  const spaces = useSpaces();
  const active = useActiveSpace();
  const projects = useProjectsStore((s) => s.byId);
  const { of } = useConnections();
  const { node, ref, slots } = useSlots();
  if (!active) return null;
  const name = spaceName(active);
  const chatsOf = (space: Space) => chats.get(space.id) ?? noChats;
  const { shown, hidden } = visibleSpaces(spaces, active.id, chats, slots);
  const hiddenByState = [...hidden].sort((a, b) => statusPriority(topState(chatsOf(b))) - statusPriority(topState(chatsOf(a))));
  const members = (id: string) => Object.values(projects).filter((project) => !project.hiddenAt && projectSpaceId(project, spaces) === id).length;
  const select = (id: string) => (event: MouseEvent) => {
    selectSpace(id);
    if (event.detail === 0) requestAnimationFrame(() => node?.querySelector<HTMLElement>(".ws-space-switcher")?.focus());
  };
  const details = (space: Space) => {
    const hosts = services.map((service) => of(space, service)?.host).filter(Boolean).join(" · ");
    return (
      <>
        <span className="space-tile relative">
          <SpaceIcon space={space} className="size-4" />
          <Badge state={topState(chatsOf(space))} />
        </span>
        <span className="grid min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium">{spaceName(space)}</span>
            <span className="text-2xs tabular-nums text-muted-foreground" aria-hidden>{members(space.id)}</span>
          </span>
          <span className="truncate text-xs text-muted-foreground">{summary(chatsOf(space)) || hosts || msg("No connections")}</span>
        </span>
      </>
    );
  };
  return (
    <div ref={ref} className="ws-spaces" data-single={spaces.length === 1 || undefined}>
      <DropdownMenu modal={false}>
        <Hint label={msg("Space: {{space}}", { space: name })} keys={getCommandShortcut("next-space")?.join(",")} side="right">
          <DropdownMenuTrigger asChild>
            <button type="button" className="ws-space-switcher" aria-label={msg("Space: {{space}}", { space: name })}>
              <SpaceIcon space={active} className="size-4" />
              <span className="min-w-0 flex-1 truncate text-left">{name}</span>
              <ChevronsUpDown className="ws-space-chevron" size={13} />
            </button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuRadioGroup value={active.id} onValueChange={selectSpace}>
            {spaces.map((item) => (
              <DropdownMenuRadioItem key={item.id} value={item.id} indicator="check" className="min-h-10">
                {details(item)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openSpaceSettings(active.id)}>
            <Settings2 />
            <span className="truncate">{msg("Configure “{{space}}”…", { space: name })}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openSpaceDialog({ kind: "create" })}>
            <Plus />
            {msg("New space…")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {shown.map((space) => (
        <SpaceTile key={space.id} space={space} chats={chatsOf(space)} now={now} select={select(space.id)} />
      ))}
      {hidden.length > 0 && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="ws-space-tile"
              aria-label={[msg("More spaces: {{total}}", { total: hidden.length }), summary(hidden.flatMap(chatsOf))].filter(Boolean).join(". ")}
            >
              +{hidden.length}
              <Badge state={topState(chatsOf(hiddenByState[0]))} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            {hiddenByState.map((space) => (
              <DropdownMenuItem key={space.id} className="min-h-10" onSelect={() => selectSpace(space.id)}>
                {details(space)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
