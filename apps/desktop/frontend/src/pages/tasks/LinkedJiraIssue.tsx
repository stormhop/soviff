import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { msg } from "../../shared/i18n/use-translate";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { startTaskWorkspace } from "./data";
import { jiraApi } from "./jira/api";
import { JiraIssueWorkspace } from "./jira/JiraIssueWorkspace";
import { findIssueWorkspaces } from "./jira/helpers";

export function LinkedJiraIssue({
  issueKey,
  siteId,
  close,
}: {
  issueKey: string;
  siteId: string;
  close: () => void;
}) {
  const client = useQueryClient();
  const ws = useWorkspacesStore((s) => s.byId);
  const q = useQuery({
    queryKey: ["jira-issue-detail", siteId, issueKey],
    queryFn: ({ signal }) => jiraApi.getIssue(issueKey, siteId, signal),
    retry: false,
  });
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent
        className="flex h-[86vh] flex-col overflow-hidden p-0 sm:max-w-2xl"
        showCloseButton={!q.data}
      >
        <DialogTitle className="sr-only">{issueKey}</DialogTitle>
        {q.data ? (
          <div className="linked-jira min-h-0 flex-1">
            <JiraIssueWorkspace
              embedded
              issue={q.data}
              workspaces={findIssueWorkspaces(q.data, Object.values(ws))}
              onClose={close}
              onStartWorkspace={(issue) =>
                startTaskWorkspace({
                  provider: "Jira",
                  projectId: "Jira",
                  id: issue.key,
                  number: 0,
                  title: issue.title,
                  body: issue.description ?? "",
                  url: issue.url,
                  state: issue.status.name,
                  kind: "Issue",
                  updated: issue.updatedAt,
                  assignees: [],
                  labels: issue.labels,
                })
              }
              onIssueMutated={() => void client.invalidateQueries({ queryKey: ["jira-issues"] })}
            />
          </div>
        ) : (
          q.error ? <p className="p-5">{String(q.error)}</p> : <p className="loading-cue p-5">{msg("Loading…")}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
