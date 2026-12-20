import { useQuery } from "@tanstack/react-query";
import { useBackgroundChecks } from "./use-background-checks";
import { api } from "./client";

export type WorkspacePort = {
  pid: string;
  command: string;
  port: number;
  workspace: boolean;
  cwd?: string;
};

export type PortOwner = { id: string; path: string; displayName: string };

export type PortGroup = { owner: PortOwner; ports: WorkspacePort[] };

export function useWorkspacePorts(ws: string, visible: boolean) {
  const active = useBackgroundChecks(ws);
  return useQuery({
    enabled: !!ws && (active || visible),
    queryKey: ["ports", ws],
    queryFn: ({ signal }) => api<WorkspacePort[]>("ports/list", { workspaceId: ws }, signal),
    retry: false,
    refetchInterval: (q) =>
      q.state.error ? Math.min(300000, 60000 * 2 ** Math.max(0, q.state.errorUpdateCount - 1)) : visible ? 5000 : 30000,
  });
}

function inside(dir: string, root: string) {
  const base = root.replace(/\/+$/, "");
  return dir === base || dir.startsWith(base + "/");
}

export function groupPorts(ports: WorkspacePort[], owners: PortOwner[], active?: PortOwner) {
  const groups = new Map<string, PortGroup>();
  const external: WorkspacePort[] = [];
  for (const port of ports) {
    let owner = port.cwd
      ? owners
          .filter((candidate) => candidate.path && inside(port.cwd!, candidate.path))
          .sort((a, b) => b.path.length - a.path.length)[0]
      : undefined;
    if (!owner && port.workspace && active) owner = active;
    if (!owner) {
      external.push(port);
      continue;
    }
    const group = groups.get(owner.id) ?? { owner, ports: [] };
    group.ports.push(port);
    groups.set(owner.id, group);
  }
  const ordered = [...groups.values()].sort((a, b) =>
    a.owner.id === active?.id ? -1 : b.owner.id === active?.id ? 1 : a.owner.displayName.localeCompare(b.owner.displayName),
  );
  return { groups: ordered, external, workspaceCount: ordered.reduce((n, g) => n + g.ports.length, 0) };
}
