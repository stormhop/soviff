import { ChevronsUpDown, Plus, Settings2 } from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { projectSpaceId, selectSpace, spaceName, useActiveSpace, useSpaces } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { openSpaceSettings } from "../../../entities/workspace/model/workspace-actions";
import { services, useConnections } from "../../../features/spaces/connections";
import { openSpaceDialog } from "../../../features/spaces/space-dialogs";
import { getCommandShortcut } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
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

export function SpaceSwitcher({ waiting }: { waiting: ReadonlyMap<string, number> }) {
  const spaces = useSpaces();
  const active = useActiveSpace();
  const projects = useProjectsStore((s) => s.byId);
  const { of } = useConnections();
  if (!active) return null;
  const name = spaceName(active);
  const elsewhere = [...waiting].reduce((sum, [id, count]) => id === active.id ? sum : sum + count, 0);
  const attention = elsewhere > 0 ? msg("Needs you in other spaces: {{total}}", { total: elsewhere }) : "";
  const members = (id: string) => Object.values(projects).filter((project) => !project.hiddenAt && projectSpaceId(project, spaces) === id).length;
  return (
    <DropdownMenu>
      <Hint label={attention || msg("Switch space")} keys={getCommandShortcut("next-space")?.join(",")} side="right">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="ws-space-switcher"
            aria-label={[msg("Space: {{space}}", { space: name }), attention].filter(Boolean).join(". ")}
          >
            <span className="space-tile"><SpaceIcon space={active} className="size-4" /></span>
            <span className="min-w-0 flex-1 truncate text-left">{name}</span>
            {attention && <span className="ws-space-dot" />}
            <ChevronsUpDown className="ws-space-chevron" size={13} />
          </button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuRadioGroup value={active.id} onValueChange={selectSpace}>
          {spaces.map((space) => {
            const count = waiting.get(space.id);
            const hosts = services.map((service) => of(space, service)?.host).filter(Boolean).join(" · ");
            return (
              <DropdownMenuRadioItem key={space.id} value={space.id} indicator="check" className="min-h-10">
                <span className="space-tile"><SpaceIcon space={space} className="size-4" /></span>
                <span className="grid min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-medium">{spaceName(space)}</span>
                    <span className="text-2xs tabular-nums text-muted-foreground" aria-hidden>{members(space.id)}</span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{hosts || msg("No connections")}</span>
                </span>
                {count ? <span className="ws-space-waiting" aria-label={msg("{{count}} needs you", { count })}>{count}</span> : null}
              </DropdownMenuRadioItem>
            );
          })}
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
  );
}
