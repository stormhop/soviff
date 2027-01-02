import { describe, expect, it } from "vitest";
import { groupPorts, type PortOwner, type WorkspacePort } from "./ports";

const owners: PortOwner[] = [
  { id: "tovvu", path: "/Users/me/tovvu", displayName: "tovvu" },
  { id: "feature", path: "/Users/me/tovvu/.worktrees/feature", displayName: "feature" },
  { id: "kurlo", path: "/Users/me/kurlo", displayName: "kurlo" },
];
const port = (n: number, extra: Partial<WorkspacePort> = {}): WorkspacePort => ({ pid: String(n), command: "node", port: n, workspace: false, ...extra });

describe("groupPorts", () => {
  it("groups listeners by the deepest workspace that owns their directory", () => {
    const result = groupPorts(
      [
        port(5176, { cwd: "/Users/me/tovvu/apps/web" }),
        port(5177, { cwd: "/Users/me/tovvu/.worktrees/feature" }),
        port(53007, { cwd: "/Users/me/kurlo" }),
        port(6379, { cwd: "/opt/redis" }),
        port(7000),
      ],
      owners,
      owners[2],
    );
    expect(result.groups.map((g) => [g.owner.id, g.ports.map((p) => p.port)])).toEqual([
      ["kurlo", [53007]],
      ["feature", [5177]],
      ["tovvu", [5176]],
    ]);
    expect(result.external.map((p) => p.port)).toEqual([6379, 7000]);
    expect(result.workspaceCount).toBe(3);
  });

  it("keeps scanner-marked workspace ports with the active workspace", () => {
    const result = groupPorts([port(3000, { workspace: true })], owners, owners[0]);
    expect(result.groups[0].owner.id).toBe("tovvu");
    expect(result.external).toEqual([]);
  });

  it("does not match sibling directories with a shared prefix", () => {
    const result = groupPorts([port(4000, { cwd: "/Users/me/tovvu-old" })], owners);
    expect(result.external.length).toBe(1);
  });
});
