import { useRef, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { ChevronRight, Folders, MoreHorizontal, Pencil, Ungroup } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { groupMembers, moveGroupToSpace, ungroupProjects } from "../model/project-groups";
import { ProjectGroupDialog } from "./ProjectGroupDialog";
import { SidebarDropIndicator } from "./SidebarDropIndicator";
import { SpaceSubmenu } from "./SpaceSubmenu";
import { rowMenu } from "./row-menu";
import { reportError } from "./WorkspaceMenu";

export function SidebarGroup({ rowKey, id, spaceId, name, count, expanded, toggle, dragging, into, before }: {
  rowKey: string;
  id: string;
  spaceId: string;
  name: string;
  count: number;
  expanded: boolean;
  toggle: () => void;
  dragging: boolean;
  into: boolean;
  before: boolean;
}) {
  const title = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const { setNodeRef } = useDroppable({ id: rowKey, disabled: !dragging });
  const members = menu ? groupMembers(id) : [];
  const together = members.every((project) => (project.spaceId ?? "") === spaceId);
  const props = rowMenu(".ws-group", rowKey, menu);
  return (
    <div
      {...props.row}
      ref={setNodeRef}
      className="ws-group"
      data-drop-target={into || undefined}
      data-menu-open={menu || undefined}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu(true);
      }}
    >
      {before && <SidebarDropIndicator edge="top" />}
      <button
        ref={title}
        type="button"
        className="ws-group-title"
        aria-label={name + " · " + count}
        aria-expanded={expanded}
        onClick={toggle}
      >
        <Folders className="ws-group-icon" size={15} />
        <span className="truncate">{name}</span>
        <span className="ws-section-count">{count}</span>
        <ChevronRight className="ws-section-chevron" size={14} />
      </button>
      <DropdownMenu modal={false} open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="ws-group-more" aria-label={msg("Actions for ") + name}>
            <MoreHorizontal size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          {...props.content}
          align="start"
          side="right"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (document.activeElement === document.body) title.current?.focus({ preventScroll: true });
          }}
        >
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil />
            {msg("Name and projects…")}
          </DropdownMenuItem>
          <SpaceSubmenu
            current={together ? spaceId : undefined}
            move={(target) => void moveGroupToSpace(id, target).catch(reportError)}
            projectIds={members.map((project) => project.id)}
          />
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void ungroupProjects({ id, name }).catch(reportError)}>
            <Ungroup />
            {msg("Ungroup")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {editing && <ProjectGroupDialog group={{ id, name }} spaceId={spaceId} close={() => setEditing(false)} />}
    </div>
  );
}
