import { create } from "zustand";
import { useRouterStore } from "../../../shared/router/hash-router";
import type { JiraIssueTarget } from "./issue-data";

export const useJiraTarget = create<{ target: JiraIssueTarget | null }>(() => ({ target: null }));

export function openJiraIssue({ key, siteId }: JiraIssueTarget) {
  useJiraTarget.setState({ target: { key, siteId } });
  useRouterStore.getState().navigate({ screen: "tasks", source: "Jira" });
}
