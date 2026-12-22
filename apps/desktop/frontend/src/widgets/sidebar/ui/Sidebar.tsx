import type { ShellColumn } from "../../app-shell/ui/AppShell";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import "./workspace-list.css";

type SidebarProps = {
  homeWorkspaceId?: string;
  panels: boolean;
  width: number;
  onResize: (width: number) => void;
};

const railWidth = 44;

export function buildSidebarColumn(props: SidebarProps): ShellColumn {
  const rail = props.panels ? railWidth : 0;
  return {
    id: "sidebar",
    kind: "side",
    width: props.width + rail,
    minWidth: 220 + rail,
    maxWidth: 500 + rail,
    foldedWidth: rail,
    onResize: (width) => props.onResize(width - rail),
    body: <WorkspaceSidebar homeWorkspaceId={props.homeWorkspaceId} />,
  };
}
