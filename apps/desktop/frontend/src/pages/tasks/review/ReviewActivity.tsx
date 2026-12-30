import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, MessagesSquare } from "lucide-react";
import { msg } from "../../../shared/i18n/english";
import { SelectField } from "../../../shared/ui/select";
import type { Task } from "../data";
import type { AgentMaterial } from "../gitlab/ReviewAgent";
import { ReviewComment } from "../ReviewComment";
import { ReviewDiscussion, type Thread } from "../ReviewDiscussion";
import type { ReviewRequest } from "../ReviewInbox";
import { TaskIconButton } from "../TaskMarkdown";
import { PullEventRow } from "./PullConversation";
import type { PullEvent } from "./review-actions";
import type { DiscussionTarget } from "./review-links";

const batch = 15;

type Activity = "all" | "open" | "resolved" | "comments";

export function isOpen(thread: Thread) {
  return !thread.individual && !thread.resolved;
}

function inActivity(thread: Thread, mode: Activity) {
  if (mode === "open") return isOpen(thread);
  if (mode === "resolved") return thread.resolved;
  if (mode === "comments") return thread.individual;
  return true;
}

export function ReviewActivity({
  task,
  request,
  comments,
  openCode,
  events,
  reveal,
  commits,
  children,
  ask,
}: {
  task: Task;
  request: ReviewRequest;
  comments: Thread[];
  openCode: (thread: Thread) => void;
  events?: PullEvent[] | null;
  reveal?: DiscussionTarget;
  commits: () => void;
  children?: ReactNode;
  ask: (material: AgentMaterial) => void;
}) {
  const [mode, setMode] = useState<Activity>("all");
  const [latest, reverse] = useState(false);
  useLayoutEffect(() => {
    if (reveal) setMode("all");
  }, [reveal]);
  const show = useRef(openCode);
  useLayoutEffect(() => {
    show.current = openCode;
  }, [openCode]);
  const openThread = useCallback((thread: Thread) => show.current(thread), []);
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  const list = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const timeline = [
    ...comments.map((thread) => ({ at: thread.messages?.[0]?.createdAt ?? "", thread })),
    ...(events ?? []).map((event) => ({ at: event.at, event })),
  ];
  if (events?.length) timeline.sort((a, b) => a.at.localeCompare(b.at));
  if (latest) timeline.reverse();
  const [ready, setReady] = useState(batch);
  const rest = timeline.length > ready;
  useEffect(() => {
    if (rest) startTransition(() => setReady((count) => count + batch));
  }, [rest, ready]);
  const visible = comments.filter((thread) => inActivity(thread, mode));
  function next(direction: number) {
    const open = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-open-thread]:not([hidden])") ?? []);
    if (!open.length) return;
    const index = anchor.current ? open.indexOf(anchor.current) : -1;
    const target =
      open[index === -1 ? (direction > 0 ? 0 : open.length - 1) : (index + direction + open.length) % open.length];
    anchor.current?.removeAttribute("data-highlighted");
    target.dataset.highlighted = "true";
    target.scrollIntoView({ block: "center" });
    anchor.current = target;
  }
  return (
    <div className="gl-activity" data-provider={request.provider} ref={list}>
      <div className="gl-activity-bar">
        <h3>
          {msg("Activity")}
          <span className="review-count">{comments.length}</span>
        </h3>
        <SelectField
          size="xs"
          value={mode}
          aria-label={msg("Filter activity")}
          onValueChange={(v) => setMode(v as Activity)}
          options={[
            { value: "all", label: msg("All discussions") },
            { value: "open", label: msg("Unresolved threads") },
            { value: "resolved", label: msg("Resolved threads") },
            { value: "comments", label: msg("Comments only") },
          ]}
        />
        <TaskIconButton
          label={latest ? msg("Oldest first") : msg("Newest first")}
          pressed={latest}
          onClick={() => reverse(!latest)}
        >
          {latest ? <ArrowDown /> : <ArrowUp />}
        </TaskIconButton>
        {visible.some(isOpen) && (
          <span className="gl-open-threads">
            <MessagesSquare />
            {visible.filter(isOpen).length}
            <TaskIconButton label={msg("Previous open thread")} onClick={() => next(-1)}>
              <ArrowUp />
            </TaskIconButton>
            <TaskIconButton label={msg("Next open thread")} onClick={() => next(1)}>
              <ArrowDown />
            </TaskIconButton>
          </span>
        )}
      </div>
      {!visible.length && mode !== "all" && (
        <p className="py-4 text-xs text-muted-foreground">{msg("No matching discussions")}</p>
      )}
      {timeline.slice(0, ready).map((entry, i) => {
        if ("event" in entry)
          return mode === "all" && <PullEventRow key={"event-" + i} event={entry.event} commits={commits} />;
        const { thread } = entry;
        return (
          <ReviewDiscussion
            key={thread.id}
            thread={thread}
            reveal={reveal?.id === thread.id ? reveal : undefined}
            item={task}
            owner={task.author}
            hidden={!inActivity(thread, mode)}
            request={request}
            url={task.url}
            now={now}
            openCode={openThread}
            ask={ask}
          />
        );
      })}
      {!rest && children}
      <ReviewComment request={request} url={task.url} />
    </div>
  );
}
