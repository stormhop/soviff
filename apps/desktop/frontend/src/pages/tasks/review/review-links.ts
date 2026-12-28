import { createContext, useContext } from "react";
import { toast } from "sonner";
import { browse, type Task } from "../data";
import type { Thread } from "../ReviewDiscussion";

export const ReviewLinks = createContext<((url: string) => boolean) | undefined>(undefined);

export function useTaskLink() {
  const follow = useContext(ReviewLinks);
  return (url: string) => {
    if (!follow?.(url)) void browse(url).catch((err) => toast.error(String(err)));
  };
}

export type DiscussionTarget = { id: string; url?: string };

export function linkedDiscussion(threads: Thread[], url: string): DiscussionTarget | undefined {
  const note = /#note_(\d+)$/.exec(url)?.[1];
  const thread = threads.find(
    (entry) =>
      (note && entry.commentId === note) ||
      entry.messages?.some((message) => message.url === url || (note && message.id === note)),
  );
  return thread && { id: thread.id, url };
}

export function linkedIssue(task: Task, href: string): Task | undefined {
  if (!URL.canParse(href) || !URL.canParse(task.url)) return;
  const url = new URL(href);
  if (url.origin !== new URL(task.url).origin || url.username || url.password) return;
  const match =
    task.provider === "GitHub"
      ? /^\/([^/]+\/[^/]+)\/issues\/(\d+)\/?$/.exec(url.pathname)
      : /^\/(.+)\/-\/issues\/(\d+)\/?$/.exec(url.pathname);
  if (!match) return;
  const [, repo, number] = match;
  const id = "#" + number;
  return {
    id,
    number: Number(number),
    kind: "Issue",
    provider: task.provider,
    repo,
    projectId: repo === task.repo ? task.projectId : "",
    title: id,
    url: url.origin + url.pathname,
    body: "",
    state: "",
    updated: "",
    labels: [],
    assignees: [],
  };
}
