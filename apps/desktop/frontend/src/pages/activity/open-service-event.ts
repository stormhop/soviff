import { showSpace } from "../../entities/space/model/spaces";
import { reportError, type Activity } from "../../shared/api/activity";
import { useRouterStore } from "../../shared/router/hash-router";
import { browse, openItem } from "../tasks/data";
import { openJiraIssue } from "../tasks/jira/jira-target";

export function openServiceEvent(event: Activity) {
  const { service, item = "", url = "", spaceId = "", accountId = "" } = event;
  if (service === "Jira") {
    showSpace(spaceId);
    openJiraIssue({ key: item, siteId: accountId });
    return;
  }
  const review = service === "GitLab" ? item.startsWith("!") : url.includes("/pull/");
  if (!service || !item || !review) {
    void browse(url).catch(reportError);
    return;
  }
  showSpace(spaceId);
  useRouterStore.getState().navigate({ screen: "tasks", source: service });
  openItem({
    provider: service,
    projectId: event.projectId ?? "",
    repo: event.context,
    id: item,
    number: Number(item.slice(1)),
    title: event.title,
    kind: service === "GitLab" ? "MR" : "PR",
    state: "opened",
    assignees: [],
    labels: [],
    body: "",
    url: url.replace(/#.*$/, ""),
    updated: event.createdAt,
  });
}
