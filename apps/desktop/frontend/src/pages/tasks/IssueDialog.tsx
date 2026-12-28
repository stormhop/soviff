import { EnglishUI } from "../../shared/i18n/use-translate";
import { IssueChat } from "./gitlab/ReviewAgent";
import { GitLabPerson } from "./gitlab/GitLabBits";
import { SkeletonRows } from "../../shared/ui/skeleton";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CircleCheck,
  CircleDot,
  Clock3,
  ExternalLink,
  Github,
  Gitlab,
  List,
  Maximize2,
  MessageSquare,
  Minimize2,
  Tags,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { msg } from "../../shared/i18n/english";
import { api } from "../../shared/api/client";
import { formatHostedError } from "./hosted-error";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { Hint } from "../../shared/ui/Hint";
import { browse, issueStateLabel, openItem, useTaskDialog, type Task } from "./data";
import { formatRelativeDate } from "./jira/helpers";
import { TaskCopyButton, TaskIconButton, TaskMarkdown } from "./TaskMarkdown";
import { ReviewEditor } from "./ReviewComment";
import type { AttachedWorkspaceInfo } from "./use-task-workspaces";

type IssueComment = {
  id?: number | string;
  body: string;
  user?: { login: string };
  created_at?: string;
};

function User({ login }: { login: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
      <span
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-3xs font-semibold uppercase text-primary"
        aria-hidden
      >
        {login.slice(0, 2)}
      </span>
      <Hint label={login}>
        <span className="truncate">{login}</span>
      </Hint>
    </span>
  );
}

function IssueLabel({ name, color }: { name: string; color?: string }) {
  const hex = color && /^[a-f0-9]{6}$/i.test(color) ? "#" + color : undefined;
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5 rounded-full border bg-card px-2 py-0.5 font-medium [overflow-wrap:anywhere]"
      style={
        hex
          ? {
              borderColor: `color-mix(in srgb, ${hex} 35%, var(--border))`,
              background: `color-mix(in srgb, ${hex} 10%, var(--card))`,
            }
          : undefined
      }
    >
      {hex && <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: hex }} />}
      {name}
    </span>
  );
}

function IssueProperties({ item }: { item: Task }) {
  return (
    <dl className="flex flex-wrap gap-4 text-xs md:flex-col md:gap-5">
      <div className="min-w-0">
        <dt className="mb-2 flex items-center gap-1.5 font-medium text-muted-foreground">
          <Users className="size-3.5" />
          {msg("Assignees")}
        </dt>
        <dd className="flex flex-wrap gap-2">
          {item.assignees?.length
            ? item.assignees.map((login) => <GitLabPerson key={login} user={login} item={item} showName />)
            : msg("Unassigned")}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="mb-2 flex items-center gap-1.5 font-medium text-muted-foreground">
          <Tags className="size-3.5" />
          {msg("Labels")}
        </dt>
        <dd className="flex flex-wrap gap-1.5">
          {item.labels?.length
            ? item.labels.map((label) => (
                <IssueLabel key={label} name={label} color={item.labelColors?.[label]} />
              ))
            : msg("None")}
        </dd>
      </div>
    </dl>
  );
}

function IssueOutline({ scroll, count, body }: { scroll: RefObject<HTMLDivElement | null>; count?: number; body: string }) {
  const [sections, setSections] = useState<HTMLElement[]>([]);
  const [current, setCurrent] = useState(0);
  useLayoutEffect(() => {
    const pane = scroll.current;
    if (!pane) return;
    const elements = Array.from(
      pane.querySelectorAll<HTMLElement>(".task-issue-description :is(h1,h2,h3,h4), .task-issue-comments"),
    );
    setSections(elements);
    const update = () => {
      const top = pane.getBoundingClientRect().top + 36;
      const atEnd = pane.scrollTop > 0 && pane.scrollHeight - pane.clientHeight - pane.scrollTop < 2;
      const index = elements.findIndex((el) => el.getBoundingClientRect().top > top);
      setCurrent(atEnd || index === -1 ? elements.length : index);
    };
    update();
    pane.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(pane);
    return () => {
      pane.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, [scroll, body]);
  if (sections.length <= 1) return null;
  const labels = [msg("Description"), ...sections.slice(0, -1).map((el) => el.textContent), msg("Comments")];
  return (
    <nav className="task-issue-outline mt-6 border-t pt-5 text-xs" aria-label={msg("On this page")}>
      <h3 className="mb-2 flex items-center gap-1.5 font-medium text-muted-foreground">
        <List className="size-3.5" />
        {msg("On this page")}
      </h3>
      {labels.map((label, index) => (
        <button
          key={index}
          type="button"
          className="flex w-full items-center gap-2 border-l-2 border-border px-2.5 py-1.5 text-left text-muted-foreground hover:bg-accent hover:text-foreground aria-[current=location]:border-primary aria-[current=location]:font-medium aria-[current=location]:text-primary"
          aria-current={current === index ? "location" : undefined}
          onClick={() => {
            if (index === 0) scroll.current?.scrollTo(0, 0);
            else sections[index - 1].scrollIntoView({ block: "start" });
          }}
        >
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{label}</span>
          {index === sections.length && count != null && (
            <span className="ml-auto tabular-nums">{count}</span>
          )}
        </button>
      ))}
    </nav>
  );
}

export function IssueDialog({
  item: initial,
  accountId,
  spaceId,
  workspace,
  onClose,
  loadDetails = false,
  inline = false,
}: {
  item: Task;
  accountId: string;
  spaceId: string;
  workspace: AttachedWorkspaceInfo | null;
  onClose?: () => void;
  loadDetails?: boolean;
  inline?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const discussion = useRef<HTMLElement>(null);
  const details = useQuery({
    queryKey: ["task-issue", spaceId, accountId, initial.url],
    enabled: loadDetails,
    queryFn: ({ signal }) => api<Task>("hosted/inbox/issue", {
      spaceId, account: { siteId: accountId }, projectId: initial.projectId, name: initial.repo,
      provider: initial.provider, offset: initial.number,
    }, signal),
    refetchInterval: 60_000,
  });
  const item = loadDetails && details.data ? details.data : initial;
  const comments = useQuery({
    queryKey: ["task-comments", spaceId, accountId, item.url],
    refetchInterval: 60_000,
    queryFn: ({ signal }) =>
      api<IssueComment[]>(
        item.repo ? "hosted/inbox/comments" : "hosted/comments",
        {
          ...(item.repo
            ? {
                account: { siteId: accountId },
                spaceId,
                name: item.repo,
                provider: item.provider,
                offset: item.number,
              }
            : {}),
          projectId: item.projectId,
          action: item.kind,
          id: String(item.number || item.id),
        },
        signal,
      ),
  });
  const Provider = item.provider === "GitLab" ? Gitlab : item.provider === "GitHub" ? Github : CircleDot;
  const open = /^(open|opened)$/i.test(item.state);
  const closed = /^closed$/i.test(item.state);
  const close = onClose ?? (() => useTaskDialog.setState({ item: null }));
  const rows = comments.data ?? [];
  const count = comments.isSuccess ? rows.length : undefined;
  const Title = inline ? "h2" : DialogTitle;
  const content = (
    <>
        <header className="task-issue-header flex h-11 shrink-0 items-center gap-2 border-b px-4 text-ui">
          <Provider aria-label={item.provider} className="size-4 shrink-0" />
          <Hint label={item.repo}>
            <span className="truncate font-medium">{item.repo || item.provider}</span>
          </Hint>
          <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.id}</span>
          {item.state && (
            <span
              className={
                open
                  ? "flex shrink-0 items-center gap-1 rounded-full bg-status-success-background px-2 py-0.5 text-xs font-medium text-status-success"
                  : "flex min-w-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium"
              }
            >
              {closed ? (
                <CircleCheck className="size-3.5 shrink-0" />
              ) : (
                <CircleDot className="size-3.5 shrink-0" />
              )}
              <span className="truncate">
                {issueStateLabel(item.state)}
              </span>
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <TaskCopyButton link text={item.url} />
            <TaskIconButton
              label={expanded ? msg("Collapse") : msg("Expand")}
              onClick={() => inline ? openItem(item) : setExpanded(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </TaskIconButton>
            {!inline && <TaskIconButton label={msg("Close")} onClick={close}><X /></TaskIconButton>}
          </div>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_218px] lg:grid-cols-[minmax(0,1fr)_236px]">
          <div
            ref={scroll}
            tabIndex={-1}
            className="task-issue-scroll scrollbar-sleek min-w-0 overflow-y-auto overscroll-none outline-none"
          >
            <div className="mx-auto max-w-[860px] px-4 py-4 md:px-6">
              <Title className="select-text font-semibold text-base leading-snug [overflow-wrap:anywhere]">
                {item.title}
              </Title>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {item.author && <GitLabPerson user={item.author} item={item} showName />}
                {item.updated && (
                  <Hint label={new Date(item.updated).toLocaleString("en")}>
                    <time className="flex items-center gap-1.5" dateTime={item.updated}>
                      <Clock3 className="size-3.5" />
                      {msg("Updated")} {formatRelativeDate(item.updated, "en")}
                    </time>
                  </Hint>
                )}
                <button
                  className="inline-flex items-center gap-1.5 hover:text-foreground"
                  type="button"
                  onClick={() => discussion.current?.scrollIntoView({ block: "start" })}
                >
                  <MessageSquare className="size-3.5" />
                  {msg("Comments")} {count}
                </button>
              </div>
              <div className="mt-4 md:hidden">
                <IssueProperties item={item} />
              </div>
              <article className="task-issue-description mt-5 border-t pt-5">
                {loadDetails && details.isPending ? (
                  <SkeletonRows rows={3} />
                ) : details.error ? (
                  <div role="alert">
                    {formatHostedError(item.provider, details.error)}
                    <Button variant="outline" size="sm" onClick={() => void details.refetch()}>{msg("Retry")}</Button>
                  </div>
                ) : item.body?.trim() ? (
                  <TaskMarkdown content={item.body} url={item.url} />
                ) : (
                  <p className="text-sm text-muted-foreground">{msg("No description provided.")}</p>
                )}
              </article>
              <section ref={discussion} className="task-issue-comments mt-7 border-t pt-5">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <MessageSquare className="size-4 text-muted-foreground" />
                  {msg("Comments")}
                  {count != null && (
                    <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">
                      {count}
                    </span>
                  )}
                </h3>
                {comments.isPending && (
                  <SkeletonRows rows={2} icon detail className="mt-3" />
                )}
                {count === 0 && <p className="mt-3 text-sm text-muted-foreground">{msg("No comments")}</p>}
                {comments.error && (
                  <div
                    role="alert"
                    className="mt-3 flex flex-wrap items-center gap-2 text-sm text-destructive [overflow-wrap:anywhere]"
                  >
                    {formatHostedError(item.provider, comments.error)}
                    <Button size="sm" variant="outline" onClick={() => void comments.refetch()}>
                      {msg("Retry")}
                    </Button>
                  </div>
                )}
                {rows.map((comment, i) => (
                  <article key={comment.id ?? i} className="mt-4 rounded-lg border">
                    <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-2.5 text-xs">
                      <User login={comment.user?.login || msg("Unknown")} />
                      {comment.created_at && (
                        <Hint label={new Date(comment.created_at).toLocaleString("en")}>
                          <time dateTime={comment.created_at} className="text-muted-foreground">
                            {formatRelativeDate(comment.created_at, "en")}
                          </time>
                        </Hint>
                      )}
                    </div>
                    <div className="px-4 py-3">
                      <TaskMarkdown content={comment.body} url={item.url} />
                    </div>
                  </article>
                ))}
                {item.repo && item.number > 0 && (
                  <div className="gl-new-comment">
                    <ReviewEditor
                      issue
                      url={item.url}
                      request={{
                        provider: item.provider, account: { siteId: accountId }, spaceId,
                        name: item.repo, offset: item.number, projectId: item.projectId,
                      }}
                    />
                  </div>
                )}
              </section>
            </div>
          </div>
          <aside className="scrollbar-sleek hidden overflow-y-auto overscroll-none border-l bg-muted/35 px-5 py-6 md:block">
            <IssueProperties item={item} />
            <IssueOutline scroll={scroll} count={count} body={item.body} />
          </aside>
        </div>
        <footer className="task-issue-footer flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
          <Button
            size="sm"
            variant="ghost-muted"
            aria-label={msg("Open in browser")}
            onClick={() => void browse(item.url).catch((err) => toast.error(String(err)))}
          >
            <ExternalLink /> <span className="hidden sm:inline">{msg("Open in browser")}</span>
          </Button>
          <IssueChat task={item} workspace={workspace} onOpen={inline ? undefined : close} />
        </footer>
    </>
  );
  if (inline) return <section className="task-issue issue-inline">{content}</section>;
  return (
    <EnglishUI value><Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent
        surface="panel"
        className={
          expanded
            ? "task-issue flex h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-[calc(100vw-2rem)]"
            : "task-issue flex h-[min(86dvh,820px)] flex-col overflow-hidden sm:max-w-[min(1000px,calc(100vw-3rem))]"
        }
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          scroll.current?.focus({ preventScroll: true });
        }}
      >
        {content}
      </DialogContent>
    </Dialog></EnglishUI>
  );
}
