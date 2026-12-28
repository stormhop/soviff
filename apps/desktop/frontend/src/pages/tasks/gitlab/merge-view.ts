import type { ListPosition } from "../../../shared/ui/virtualized-list";
import type { JiraIssueTarget } from "../jira/issue-data";
import type { MergeQuery } from "./filters";

export type Selection = { url: string; view: "overview" | "pipelines" | "commits" | "changes" };

export type QueueState = ListPosition & {
  options: MergeQuery;
  explicitRole?: boolean;
  query: string;
  page: number;
  selection: Selection | null;
  origin?: JiraIssueTarget;
};

export function mergeScope(provider: string, spaceId: string | undefined, accountId: string, projectId = "") {
  return JSON.stringify([provider, spaceId ?? "", accountId, projectId]);
}

export function mergeViewKey(scope: string) {
  return ["gitlab-view", scope];
}
