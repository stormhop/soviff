import { useRouterStore } from "../../../shared/router/hash-router";
import { useTaskDialog, type Task } from "../data";

const seeds = new Map<string, Task>();
const seedKey = (item: Pick<Task, "provider" | "repo" | "number">) => [item.provider, item.repo, item.number].join(" ");

export function issueSeed(provider: string, repo: string, number: number) {
  return seeds.get(seedKey({ provider, repo, number }));
}

export function openIssue(item: Task, spaceId: string) {
  if (!item.repo || (item.provider !== "GitHub" && item.provider !== "GitLab")) return;
  seeds.set(seedKey(item), item);
  useTaskDialog.setState({ item: null });
  useRouterStore.getState().navigate({
    screen: "issue",
    source: item.provider,
    repo: item.repo,
    number: item.number,
    spaceId,
    ...(item.projectId && { projectId: item.projectId }),
  });
}
