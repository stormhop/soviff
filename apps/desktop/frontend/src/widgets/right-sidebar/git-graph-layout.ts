export type GitGraphColorVar =
  | "git-graph-ref"
  | "git-graph-remote-ref"
  | "git-graph-base-ref"
  | "git-graph-lane-1"
  | "git-graph-lane-2"
  | "git-graph-lane-3"
  | "git-graph-lane-4"
  | "git-graph-lane-5";

export const LANE_COLORS: readonly GitGraphColorVar[] = [
  "git-graph-lane-1",
  "git-graph-lane-2",
  "git-graph-lane-3",
  "git-graph-lane-4",
  "git-graph-lane-5",
];

export type GitGraphRef = {
  id: string;
  name: string;
  kind: "head" | "branch" | "remote" | "tag";
};

export type GitGraphCommit = {
  id: string;
  parentIds: string[];
  subject: string;
  message: string;
  author: string;
  authorEmail: string;
  timestamp: number;
  refs?: GitGraphRef[];
};

export type SwimlaneNode = {
  id: string;
  color: GitGraphColorVar;
};

export type GitGraphRowModel = {
  commit: GitGraphCommit;
  visibleParents: string[];
  inputSwimlanes: SwimlaneNode[];
  outputSwimlanes: SwimlaneNode[];
  kind: "HEAD" | "node";
  circleIndex: number;
  circleColor: GitGraphColorVar;
};

function labelColor(commit: GitGraphCommit): GitGraphColorVar | undefined {
  for (const ref of commit.refs ?? []) {
    if (ref.kind === "head") return "git-graph-ref";
    if (ref.kind === "remote") return "git-graph-remote-ref";
    if (ref.kind === "branch") return "git-graph-base-ref";
  }
  return undefined;
}

function resolveColor(
  id: string,
  hasParents: boolean,
  inputSwimlanes: SwimlaneNode[],
  outputSwimlanes: SwimlaneNode[],
): GitGraphColorVar {
  const inputIndex = inputSwimlanes.findIndex((node) => node.id === id);
  const circleIndex = inputIndex !== -1 ? inputIndex : inputSwimlanes.length;
  if (!hasParents && inputIndex !== -1) {
    return inputSwimlanes[inputIndex].color;
  }
  return (
    outputSwimlanes[circleIndex]?.color ??
    inputSwimlanes[circleIndex]?.color ??
    "git-graph-ref"
  );
}

export function buildGitGraphRows(
  commits: readonly GitGraphCommit[],
  headId: string,
  filtered = false,
): { rows: GitGraphRowModel[]; maxLanes: number } {
  const byId = new Map<string, GitGraphCommit>();
  for (const commit of commits) {
    if (!byId.has(commit.id)) byId.set(commit.id, commit);
  }
  let colorIndex = -1;
  let frontier: SwimlaneNode[] = [];
  let maxLanes = 1;
  const rows: GitGraphRowModel[] = [];

  for (const commit of commits) {
    const visibleParents = filtered ? commit.parentIds.filter(id => byId.has(id)) : commit.parentIds;
    const firstParentId = visibleParents[0];
    const kind: "HEAD" | "node" = commit.id === headId ? "HEAD" : "node";
    const inputSwimlanes = frontier.map((node) => ({ ...node }));
    const outputSwimlanes: SwimlaneNode[] = [];
    let firstParentAdded = false;

    for (const node of inputSwimlanes) {
      if (node.id === commit.id) {
        if (!firstParentAdded && firstParentId !== undefined) {
          outputSwimlanes.push({
            id: firstParentId,
            color: labelColor(commit) ?? node.color,
          });
          firstParentAdded = true;
        }
        continue;
      }
      outputSwimlanes.push({ ...node });
    }

    for (let i = firstParentAdded ? 1 : 0; i < visibleParents.length; i += 1) {
      const parentId = visibleParents[i];
      let color =
        i === 0
          ? labelColor(commit)
          : (() => {
              const parent = byId.get(parentId);
              return parent ? labelColor(parent) : undefined;
            })();
      if (!color) {
        colorIndex = (colorIndex + 1) % LANE_COLORS.length;
        color = LANE_COLORS[colorIndex];
      }
      outputSwimlanes.push({ id: parentId, color });
    }

    const inputIndex = inputSwimlanes.findIndex((node) => node.id === commit.id);
    const circleIndex = inputIndex !== -1 ? inputIndex : inputSwimlanes.length;
    const circleColor = resolveColor(
      commit.id,
      visibleParents.length > 0,
      inputSwimlanes,
      outputSwimlanes,
    );
    maxLanes = Math.max(maxLanes, inputSwimlanes.length, outputSwimlanes.length, circleIndex + 1);
    frontier = outputSwimlanes;
    rows.push({
      commit,
      visibleParents,
      inputSwimlanes,
      outputSwimlanes,
      kind,
      circleIndex,
      circleColor,
    });
  }

  return { rows, maxLanes };
}
