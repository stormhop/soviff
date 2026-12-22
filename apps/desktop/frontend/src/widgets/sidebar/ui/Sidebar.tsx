import type { ShellColumn } from "../../app-shell/ui/AppShell";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import "./workspace-list.css";

type SidebarProps = {
  homeWorkspaceId?: string;
  width: number;
  onResize: (width: number) => void;
};

const railWidth = 44;

export function buildSidebarColumn(props: SidebarProps): ShellColumn {
  return {
    id: "sidebar",
    kind: "side",
    width: props.width + railWidth,
    minWidth: 220 + railWidth,
    maxWidth: 500 + railWidth,
    foldedWidth: railWidth,
    onResize: (width) => props.onResize(width - railWidth),
    body: <WorkspaceSidebar homeWorkspaceId={props.homeWorkspaceId} />,
  };
}
