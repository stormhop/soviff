import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useTaskDialog, type Task } from "../data";

type IssuePlace = { provider: string; repo: string; number: number; spaceId: string; projectId: string };

const seeds = new Map<string, { item: Task; accountId: string }>();
const seedKey = (place: IssuePlace) =>
  JSON.stringify([place.spaceId, place.provider, place.projectId, place.repo, place.number]);
const accountOf = (spaceId: string, provider: string) =>
  useSettingsStore.getState().settings.spaces.find((space) => space.id === spaceId)?.accounts?.[provider] ?? "";

export function issueSeed(place: IssuePlace) {
  const seed = seeds.get(seedKey(place));
  return seed?.accountId === accountOf(place.spaceId, place.provider) ? seed.item : undefined;
}

export function openIssue(item: Task, spaceId: string) {
  if (!item.repo || (item.provider !== "GitHub" && item.provider !== "GitLab")) return;
  seeds.set(
    seedKey({ provider: item.provider, repo: item.repo, number: item.number, spaceId, projectId: item.projectId ?? "" }),
    { item, accountId: accountOf(spaceId, item.provider) },
  );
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
