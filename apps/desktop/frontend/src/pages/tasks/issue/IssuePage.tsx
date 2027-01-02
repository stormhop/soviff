import { useCallback } from "react";
import { spaceAccount, spaceConnected, useActiveSpace, useSpaces } from "../../../entities/space/model/spaces";
import { EnglishUI } from "../../../shared/i18n/use-translate";
import { msg } from "../../../shared/i18n/english";
import { underlyingRoute, useRouterStore, type Route } from "../../../shared/router/hash-router";
import { RailPage, RailPageHeader } from "../../rail-page/RailPage";
import type { Task } from "../data";
import { TaskEmpty } from "../TaskEmpty";
import { TaskSpace, useAttachedWorkspace } from "../use-task-workspaces";
import { IssueDetail } from "./IssueDetail";
import { issueSeed } from "./open-issue";
import "../tasks.css";

type IssueRoute = Extract<Route, { screen: "issue" }>;

function Issue({ route }: { route: IssueRoute }) {
  const { source, repo, number, spaceId, projectId = "" } = route;
  const space = useSpaces().find((item) => item.id === spaceId);
  const attached = useAttachedWorkspace();
  const back = useCallback(() => {
    const { historyIndex, navigate } = useRouterStore.getState();
    if (historyIndex > 0) window.history.back();
    else navigate({ screen: "tasks", source, issues: true });
  }, [source]);
  if (!space || !spaceConnected(space, source))
    return (
      <>
        <RailPageHeader title={source}>{null}</RailPageHeader>
        <TaskEmpty
          kind="error"
          title={msg("Could not open the issue")}
          description={msg("{{provider}} is not connected to this space.", { provider: source })}
          action={msg("Back")}
          onAction={back}
        />
      </>
    );
  const id = "#" + number;
  const item: Task = issueSeed({ provider: source, repo, number, spaceId: space.id, projectId }) ?? {
    provider: source,
    projectId,
    repo,
    id,
    number,
    title: id,
    kind: "Issue",
    state: "",
    assignees: [],
    labels: [],
    body: "",
    url: "",
    updated: "",
  };
  return (
    <IssueDetail
      item={item}
      accountId={spaceAccount(space, source)}
      spaceId={space.id}
      workspace={attached(item)}
      onBack={back}
    />
  );
}

export function IssuePage() {
  const route = useRouterStore(underlyingRoute);
  const active = useActiveSpace();
  if (route.screen !== "issue") return null;
  return (
    <EnglishUI value>
      <TaskSpace value={route.spaceId === active?.id ? undefined : route.spaceId}>
        <RailPage className="tasks-page">
          <Issue key={[route.source, route.repo, route.number, route.spaceId, route.projectId].join()} route={route} />
        </RailPage>
      </TaskSpace>
    </EnglishUI>
  );
}
