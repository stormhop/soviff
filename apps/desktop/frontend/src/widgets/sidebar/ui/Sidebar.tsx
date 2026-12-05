import type { ShellColumn } from "../../app-shell/ui/AppShell";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import "./workspace-list.css";

type SidebarProps = {
  width: number;
  onResize: (width: number) => void;
};

export function buildSidebarColumn(props: SidebarProps): ShellColumn {
  return {
    id: "sidebar",
    kind: "side",
    width: props.width,
    minWidth: 220,
    maxWidth: 500,
    onResize: props.onResize,
    toolbar: null,
    body: <WorkspaceSidebar />,
  };
}
