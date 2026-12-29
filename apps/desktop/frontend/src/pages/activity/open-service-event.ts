import { create } from "zustand";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { changeActivity, type Activity } from "../../shared/api/activity";
import type { Task } from "../tasks/data";
import { openIssue } from "../tasks/issue/open-issue";

export const useServicePreview = create<{ event?: Activity }>(() => ({}));

export function serviceTask(event: Activity): Task | undefined {
  const { service, item = "", url = "" } = event;
  if ((service !== "GitHub" && service !== "GitLab") || !event.context || !/^[#!][1-9]\d*$/.test(item)) return;
  const lab = service === "GitLab";
  const review = lab ? item.startsWith("!") : url.includes("/pull/");
  return {
    provider: service,
    projectId: event.projectId ?? "",
    repo: event.context,
    id: item,
    number: Number(item.slice(1)),
    title: event.title,
    kind: review ? (lab ? "MR" : "PR") : "Issue",
    state: "",
    assignees: [],
    labels: [],
    body: "",
    url: url.replace(/#.*$/, ""),
    updated: event.createdAt,
  };
}

export function openServiceEvent(event: Activity) {
  if (!event.service) return;
  if (!event.readAt) void changeActivity("read", [event]);
  const task = serviceTask(event);
  const space = useSettingsStore.getState().settings.spaces.find((item) => item.id === event.spaceId);
  if (task?.kind === "Issue" && space && space.accounts?.[event.service] === event.accountId) openIssue(task, space.id);
  else useServicePreview.setState({ event });
}

export function closeServiceEvent() {
  useServicePreview.setState({ event: undefined });
}
