import { useContext } from "react";
import { TaskSpace } from "../use-task-workspaces";
import { useQueryClient } from "@tanstack/react-query";
import { spaceAccount, spaceConnected, useActiveSpace } from "../../../entities/space/model/spaces";
import { msg } from "../../../shared/i18n/english";
import { underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { serviceIcons } from "../../../features/spaces/connections";
import type { JiraIssueTarget } from "../jira/issue-data";
import { defaultMergeQuery } from "./filters";
import { mergeScope, mergeViewKey, type QueueState } from "./merge-view";

export function FindMergeRequests({ issue }: { issue: JiraIssueTarget }) {
  const route = useRouterStore(underlyingRoute);
  const space = useActiveSpace();
  const client = useQueryClient();
  const previewSpace = useContext(TaskSpace);
  if (previewSpace || route.screen !== "tasks" || route.source !== "Jira") return null;
  return (["GitLab", "GitHub"] as const).filter((provider) => spaceConnected(space, provider)).map((provider) => {
    const Icon = serviceIcons[provider];
    const lab = provider === "GitLab";
    return (
      <Hint key={provider} label={msg("Search {{provider}} titles and descriptions for {{key}}", { provider, key: issue.key })}>
        <Button
          variant="ghost-muted"
          size="xs"
          aria-label={lab ? msg("Find merge requests for {{key}}", { key: issue.key }) : msg("Find pull requests for {{key}}", { key: issue.key })}
          onClick={() => {
            client.setQueryData<QueueState>(mergeViewKey(mergeScope(provider, space?.id, spaceAccount(space, provider))), {
              query: issue.key,
              origin: { key: issue.key, siteId: issue.siteId },
              options: { ...defaultMergeQuery, role: "all", state: "all" },
              page: 1,
              selection: null,
              scroll: 0,
            });
            useRouterStore.getState().navigate({ screen: "tasks", source: provider });
          }}
        >
          <Icon className="size-3.5" />
          {lab ? "MR" : "PR"}
        </Button>
      </Hint>
    );
  });
}
