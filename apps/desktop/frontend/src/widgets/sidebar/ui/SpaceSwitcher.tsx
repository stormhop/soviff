import { useMemo } from "react";
import { ChevronsUpDown, Plus, Settings2 } from "lucide-react";
import type { Space } from "../../../entities/session/model/generated";
import { selectSpace, spaceName, useActiveSpace, useSpaces, spaceConnected, projectSpaceId } from "../../../entities/space/model/spaces";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { SpaceIcon, spaceColors } from "../../../entities/space/ui/SpaceIcon";
import { BrandMark } from "../../app-shell/ui/BrandMark";
import { openSpaceSettings } from "../../../entities/workspace/model/workspace-actions";
import { services } from "../../../features/spaces/connections";
import { openSpaceDialog } from "../../../features/spaces/space-dialogs";
import { formatKeys } from "../../../app/platform";
import { getCommandShortcut } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import type { SpaceChat } from "../model/space-chats";

type SpaceChats = ReadonlyMap<string, SpaceChat[]>;
const noChats: SpaceChat[] = [];

function summary(chats: SpaceChat[]) {
  const count = (...states: string[]) => chats.filter((chat) => states.includes(chat.state)).length;
  const needs = count("needs", "blocked");
  const failed = count("failed");
  const working = count("working");
  const done = count("unread");
  const rest = [
    failed && msg("Failed: {{total}}", { total: failed }),
    working && msg("Working: {{total}}", { total: working }),
    done && msg("Done: {{total}}", { total: done }),
  ].filter(Boolean).join(" · ");
  if (!needs) return rest;
  return (
    <>
      <span className="text-agent-question-text">{msg("Needs you: {{total}}", { total: needs })}</span>
      {rest && " · " + rest}
    </>
  );
}

function SpaceItem({ space, chats, projectCount, shortcut }: { space: Space; chats: SpaceChat[]; projectCount: number; shortcut?: string }) {
  const detail = summary(chats) || services.filter(service => spaceConnected(space, service)).join(", ") || msg("No connections");
  const color = spaceColors[space.color ?? ""] ?? spaceColors.neutral;
  return (
    <span className="ws-space-option">
      <span className="ws-space-option-icon" style={{ backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)` }}>
        <SpaceIcon space={space} className="size-4" />
      </span>
      <span className="ws-space-option-copy">
        <span className="ws-space-option-title">
          <span className="truncate">{spaceName(space)}</span>
          <span className="ws-space-option-count" aria-label={msg("{{count}} projects", { count: projectCount })}>{projectCount}</span>
        </span>
        <span className="ws-space-option-detail">{detail}</span>
      </span>
      {shortcut && <kbd className="ws-space-option-shortcut">{shortcut}</kbd>}
    </span>
  );
}

export function SpaceSwitcher({ chats }: { chats: SpaceChats }) {
  const spaces = useSpaces();
  const active = useActiveSpace();
  const projects = useProjectsStore(s => s.byId);
  const shortcuts = useSettingsStore(s => s.settings.shortcutOverrides);
  const chatsOf = (space: Space) => chats.get(space.id) ?? noChats;
  const name = active ? spaceName(active) : "";
  const otherWaiting = useMemo(() => !!active && spaces.some((space) => space.id !== active.id && chatsOf(space).some((chat) => chat.state === "needs" || chat.state === "blocked")), [spaces, active?.id, chats]);
  const counts = useMemo(() => {
    const totals = new Map<string, number>();
    for (const project of Object.values(projects)) {
      if (project.task || project.hiddenAt) continue;
      const id = projectSpaceId(project, spaces);
      if (id) totals.set(id, (totals.get(id) ?? 0) + 1);
    }
    return totals;
  }, [projects, spaces]);
  if (!active) return null;
  const shortcut = (index: number) => {
    const command = "switch-space-" + (index + 1);
    const keys = command in shortcuts ? shortcuts[command][0] : getCommandShortcut(command);
    return keys?.length ? formatKeys(keys) : undefined;
  };
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="ws-space-switcher" aria-label={msg("Space: {{space}}", { space: name })}>
          <BrandMark />
          <span className="truncate">{name}</span>
          {otherWaiting && <span className="ws-space-other-waiting" role="img" aria-label={msg("Needs you in another space")} />}
          <ChevronsUpDown className="ws-space-chevron" size={13} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="ws-space-menu">
        <DropdownMenuRadioGroup value={active.id} onValueChange={selectSpace}>
          {spaces.map((space, index) => (
            <DropdownMenuRadioItem key={space.id} value={space.id} indicator="check-end">
              <SpaceItem space={space} chats={chatsOf(space)} projectCount={counts.get(space.id) ?? 0} shortcut={space.id !== active.id ? shortcut(index) : undefined} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openSpaceSettings(active.id)}><Settings2 /><span className="truncate">{msg("Configure “{{space}}”…", { space: name })}</span></DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openSpaceDialog({ kind: "create" })}><Plus />{msg("New space…")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
