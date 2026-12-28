import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, FileDiff, MessageSquare, Plus } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../shared/api/client";
import { reportError } from "../../../shared/api/activity";
import { Button } from "../../../shared/ui/button";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { Input, Textarea } from "../../../shared/ui/input";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import { usePatchHighlight } from "../../../shared/highlight/use-patch-highlight";
import { renderHighlightTokens } from "../../../shared/highlight/render";
import { parseEditDiff, type EditLine } from "../../../widgets/native-chat/transcript/lib/edit-diff";
import { browse, type Task } from "../data";
import { formatRelativeDate } from "../jira/helpers";
import { formatHostedError } from "../hosted-error";
import { TaskCopyButton, TaskIconButton } from "../TaskMarkdown";
import type { ReviewRequest } from "../ReviewInbox";
import type { Thread } from "../ReviewDiscussion";
import { GitLabAvatar } from "../gitlab/GitLabBits";
import type { MergeSettings } from "../gitlab/MergeSettings";
import { msg as en } from "../../../shared/i18n/english";
import { useReviewCommand, type InlinePosition } from "./review-actions";

type FilePatch = { path: string; old: string; patch: string; status: string; collapsed?: boolean; tooLarge?: boolean; limited?: boolean };
type Commit = { login?: string; avatarUrl?: string; parents?: string[]; committer?: string; sha: string; author: string; message: string; date: string; url: string };
type Revision = { task: Task; request: ReviewRequest; settings?: MergeSettings };
type LineDraft = { line: number; text: string; sha: string; position?: InlinePosition };
export type CodeTarget = { path: string; line?: number };

function LoadError({ request, error, retry }: { request: ReviewRequest; error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-2 p-4 text-ui text-destructive">
      {formatHostedError(request.provider, error)}
      <Button size="xs" variant="outline" onClick={retry}>
        {en("Retry")}
      </Button>
    </div>
  );
}

export function Commits({ request, task }: Revision) {
  const query = useInfiniteQuery({
    queryKey: ["review-inbox", "commits", request, task.headSha, task.targetBranch],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api<{ commits: Commit[]; hasMore: boolean }>(
        "hosted/inbox/commits",
        { ...request, commitPage: pageParam },
        signal,
      ),
    getNextPageParam: (last, _, page) => (last.hasMore ? page + 1 : undefined),
    retry: false,
  });
  const commits = query.data?.pages.flatMap((page) => page.commits) ?? [];
  return (
    <div className="review-scroll scrollbar-sleek">
      {query.isPending && <SkeletonRows rows={6} detail />}
      {query.error && <LoadError request={request} error={query.error} retry={() => void query.refetch()} />}
      {query.isSuccess && !commits.length && <p>{en("No commits")}</p>}
      <ol className="review-commits">
        {commits.map((commit) => {
          const [subject, ...body] = commit.message.split("\n");
          const name = commit.author || commit.login || en("Unknown");
          const match = Object.entries(task.participants ?? {}).filter(([user, profile]) =>
            user.toLowerCase() === (commit.login || name).toLowerCase() || profile.name === name);
          const login = match.length === 1 ? match[0][0] : commit.login || "";
          const avatar = commit.avatarUrl || task.participants?.[login]?.avatarUrl;
          return (
            <li key={commit.sha}>
              <GitLabAvatar user={login} name={name} url={task.url} avatar={avatar} />
              <div className="min-w-0 flex-1">
                <details>
                  <summary>{subject || commit.sha.slice(0, 8)}</summary>
                  {body.join("").trim() && <p>{body.join("\n").trim()}</p>}
                  <dl>
                    <dt>{en("Commit")}</dt><dd><code>{commit.sha}</code></dd>
                    <dt>{en("Author")}</dt><dd>{name}</dd>
                    {commit.committer && commit.committer !== name && <><dt>{en("Committer")}</dt><dd>{commit.committer}</dd></>}
                    {commit.date && <><dt>{en("Committed")}</dt><dd>{new Date(commit.date).toLocaleString("en")}</dd></>}
                    {!!commit.parents?.length && <><dt>{en("Parents")}</dt><dd>{commit.parents.map((id) => <code key={id}>{id.slice(0, 12)} </code>)}</dd></>}
                  </dl>
                </details>
                <div className="gl-subline">
                  {name}
                  {commit.date && <time dateTime={commit.date}>{formatRelativeDate(commit.date, "en")}</time>}
                </div>
              </div>
              <TaskCopyButton text={commit.sha} />
              <button
                type="button"
                className="font-mono text-primary hover:underline"
                disabled={!commit.url}
                onClick={() => void browse(commit.url).catch(reportError)}
              >
                {commit.sha.slice(0, 8)}
              </button>
            </li>
          );
        })}
      </ol>
      {query.hasNextPage && (
        <Button size="xs" variant="outline" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
          {en("More commits")}
        </Button>
      )}
    </div>
  );
}

const lineKey = (_: EditLine, index: number) => String(index);
const numberOf = (line: EditLine) =>
  line.kind === "gap" ? undefined : line.kind === "del" ? -(line.oldLineNumber ?? 0) : line.newLineNumber;

function Patch({
  path,
  lines,
  target,
  onComment,
  onThread,
  threads,
}: {
  path: string;
  lines: EditLine[];
  target?: number;
  onComment?: (line: number, row: Exclude<EditLine, { kind: "gap" }>) => void;
  onThread?: (thread: Thread) => void;
  threads?: Thread[];
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const inline = !threads;
  const { tokens, onVisibleIndex } = usePatchHighlight(lines, path);
  const selected = useMemo(
    () =>
      target
        ? lines.findIndex(
            (line) =>
              numberOf(line) === target ||
              (line.kind === "context" && target < 0 && line.oldLineNumber === -target),
          )
        : -1,
    [lines, target],
  );
  const byLine = useMemo(
    () => new Map(threads?.filter((thread) => !thread.outdated).map((thread) => [thread.line, thread])),
    [threads],
  );
  useLayoutEffect(() => {
    if (!viewport || selected < 0) return;
    viewport.scrollLeft = 0;
    if (lines.length <= 100) {
      const row = viewport.querySelector<HTMLElement>("[data-target]");
      if (row) viewport.scrollTop = row.offsetTop - (viewport.clientHeight - row.offsetHeight) / 2;
    }
  }, [viewport, selected, lines.length]);
  return (
    <div className="review-code scrollbar-sleek" data-snippet={inline || undefined} ref={setViewport} tabIndex={0}>
      <VirtualizedList
        rows={lines}
        scrollElement={viewport}
        minimumRows={100}
        activeRowKey={selected >= 0 ? String(selected) : undefined}
        activeRowAlign="center"
        revealOnce
        estimateRowHeightPx={22}
        onVisibleIndex={onVisibleIndex}
        getRowKey={lineKey}
        renderRow={(row, i) => {
          if (row.kind === "gap")
            return (
              <div key={i} className="review-code-gap">
                ⋯
              </div>
            );
          const at = numberOf(row);
          const thread = byLine.get(at) ?? (row.oldLineNumber && byLine.get(-row.oldLineNumber));
          return (
            <div
              key={i}
              className="review-code-line"
              data-kind={row.kind}
              data-line={at}
              data-target={i === selected || undefined}
            >
              <span>{row.oldLineNumber}</span>
              <span>{row.newLineNumber}</span>
              <span>
                {thread && onThread ? (
                  <button type="button" aria-label={en("Show discussion")} onClick={() => onThread(thread)}>
                    <MessageSquare />
                  </button>
                ) : at && onComment ? (
                  <button
                    type="button"
                    className="review-code-add"
                    aria-label={en("Comment on line {{line}}", { line: Math.abs(at) })}
                    onClick={() => onComment(at, row)}
                  >
                    <Plus />
                  </button>
                ) : null}
              </span>
              <span>{row.kind === "del" ? "−" : row.kind === "add" ? "+" : ""}</span>
              <code>{renderHighlightTokens(tokens(i, row.kind), row.text)}</code>
            </div>
          );
        }}
      />
    </div>
  );
}

export function ReviewSnippet({ path, patch }: { path: string; patch: string }) {
  const lines = useMemo(() => parseEditDiff(patch).slice(-6), [patch]);
  return <Patch lines={lines} path={path} />;
}

function fileStats(patch: string) {
  let added = 0,
    deleted = 0;
  for (const sign of patch.matchAll(/^[-+]/gm)) {
    if (sign[0] === "+") added++;
    else deleted++;
  }
  return { added, deleted };
}

function FileChanges({
  file,
  settings,
  target,
  task,
  request,
  threads,
  onThread,
}: Revision & {
  file: FilePatch;
  target?: number;
  threads: Thread[];
  onThread: (thread: Thread) => void;
}) {
  const lab = request.provider === "GitLab";
  const expand = useQuery({
    queryKey: ["review-inbox", "file", request, task.headSha, settings?.baseSha, settings?.startSha, file.path],
    queryFn: ({ signal }) => api<string>("hosted/inbox/file", { ...request, path: file.path, expectedSha: task.headSha }, signal),
    enabled: false,
    staleTime: Infinity,
    retry: false,
  });
  const patch = expand.data || file.patch;
  const lines = useMemo(() => patch ? parseEditDiff(patch) : [], [patch]);
  const stats = useMemo(() => fileStats(patch), [patch]);
  const client = useQueryClient();
  const key = ["review-line-draft", request, file.path];
  const { data: restored } = useQuery<LineDraft | null>({ queryKey: key, queryFn: skipToken, gcTime: 60 * 60_000 });
  const [draft, update] = useState(restored);
  const setDraft = (value: LineDraft | null) => {
    update(value);
    client.setQueryData(key, value);
  };
  const action = useReviewCommand(request);
  const canComment = !!task.headSha && /^(open|opened|draft)$/i.test(task.state) &&
    (!lab || !!(settings?.baseSha && settings.startSha));
  const stale = draft && (draft.sha !== task.headSha || (lab && (
    draft.position?.baseSha !== settings?.baseSha || draft.position?.startSha !== settings?.startSha
  )));
  return (
    <div className="review-file">
      <header>
        <FileDiff />
        <strong>
          {file.old && file.old !== file.path && file.old + " → "}
          {file.path}
        </strong>
        <TaskCopyButton text={file.path} />
        <DiffStat {...stats} />
      </header>
      {lines.length ? (
        <Patch
          path={file.path}
          lines={lines}
          threads={threads}
          target={draft?.line ?? target}
          onThread={onThread}
          onComment={
            canComment
              ? (line, row) => {
                  if (draft?.text) return;
                  action.reset();
                  const position = lab && settings ? {
                    baseSha: settings.baseSha,
                    startSha: settings.startSha,
                    oldPath: file.old || file.path,
                    newPath: file.path,
                    oldLine: row.oldLineNumber,
                    newLine: row.newLineNumber,
                  } : undefined;
                  setDraft({ line, text: "", sha: task.headSha!, position });
                }
              : undefined
          }
        />
      ) : (
        <div className="grid justify-items-start gap-3 p-4 text-muted-foreground">
          <p>{file.tooLarge ? en("The server omitted the diff because this file is too large.") :
            file.collapsed ? en("The diff is collapsed.") : en("No text changes available for this file.")}</p>
          {lab && (file.collapsed || file.tooLarge) && task.headSha && (
            <Button size="xs" variant="outline" disabled={expand.isFetching} onClick={() => void expand.refetch()}>
              {expand.isFetching ? en("Loading…") : en("Load full diff")}
            </Button>
          )}
          {expand.error && <p role="alert">{formatHostedError(request.provider, expand.error)}</p>}
        </div>
      )}
      {draft && (
        <div className="review-line-draft">
          <strong>
            {file.path} · {Math.abs(draft.line)}
          </strong>
          <Textarea
            autoFocus
            rows={3}
            value={draft.text}
            aria-label={en("Line comment")}
            disabled={action.busy}
            onChange={(event) => setDraft({ ...draft, text: event.target.value })}
          />
          {stale && (
            <p role="alert">{lab ? en("The merge request changed. Refresh and check the new revision.") : en("The pull request changed. Refresh and check the new revision.")}</p>
          )}
          {action.error && (
            <p role="alert" className="text-destructive">
              {action.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button size="xs" variant="outline" disabled={action.busy} onClick={() => setDraft(null)}>
              {en("Cancel")}
            </Button>
            <Button
              size="xs"
              disabled={action.busy || !draft.text.trim() || stale || !canComment}
              onClick={() =>
                action.submit(
                  draft.position ? {
                    kind: "inline",
                    expectedSha: draft.sha,
                    path: file.path,
                    position: draft.position,
                    text: draft.text,
                  } : {
                    kind: "pull",
                    action: "inline",
                    expectedSha: draft.sha,
                    path: file.path,
                    reviewLine: draft.line,
                    text: draft.text,
                  },
                  () => setDraft(null),
                )
              }
            >
              {en("Add comment")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ReviewChanges({
  settings,
  request,
  task,
  target,
  threads,
  onThread,
}: Revision & {
  target?: CodeTarget;
  threads: Thread[];
  onThread: (thread: Thread) => void;
}) {
  const [filter, search] = useState("");
  const [path, select] = useState(target?.path);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const query = useQuery({
    queryKey: ["review-inbox", "diff", request, task.headSha, task.targetBranch, settings?.baseSha, settings?.startSha],
    queryFn: ({ signal }) => api<FilePatch[]>("hosted/inbox/diff", request, signal),
    staleTime: 60_000,
    gcTime: 60_000,
    retry: false,
  });
  const files = useMemo(() => query.data?.map((row) => ({...row, stats: fileStats(row.patch)})) ?? [], [query.data]);
  const visible = useMemo(
    () => files.filter((f) => f.path.toLowerCase().includes(filter.trim().toLowerCase())),
    [files, filter],
  );
  const selected = (path && (visible.find((f) => f.path === path) ?? visible.find((f) => f.old === path))) || visible[0];
  const index = visible.indexOf(selected);
  const nav = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (visible.length <= 50)
      nav.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }, [selected, visible.length]);
  if (query.error) return <LoadError request={request} error={query.error} retry={() => void query.refetch()} />;
  if (query.isPending) return <SkeletonRows rows={8} detail />;
  return (
    <section className="review-changes" aria-label={en("Files changed")}>
      <div className="review-files" ref={nav}>
        <div>
          <Input
            density="compact"
            aria-label={en("Filter files")}
            placeholder={en("Filter files")}
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
          <TaskIconButton
            label={en("Previous file")}
            disabled={index < 1}
            onClick={() => select(visible[index - 1].path)}
          >
            <ChevronLeft />
          </TaskIconButton>
          <TaskIconButton
            label={en("Next file")}
            disabled={index < 0 || index === visible.length - 1}
            onClick={() => select(visible[index + 1].path)}
          >
            <ChevronRight />
          </TaskIconButton>
        </div>
        {files.at(-1)?.limited && <p role="status" className="p-2 text-muted-foreground">{en("Showing the first 3,000 files.")}</p>}
        <div className="scrollbar-sleek" ref={setViewport}>
          <VirtualizedList
            rows={visible}
            getRowKey={(file) => file.path}
            activeRowKey={selected?.path}
            scrollElement={viewport}
            estimateRowHeightPx={32}
            renderRow={(file) => (
              <button
                type="button"
                key={file.path}
                aria-current={file === selected}
                onClick={() => select(file.path)}
              >
                <span className="gl-path">{file.path}</span>
                <DiffStat {...file.stats} hideZero />
              </button>
            )}
          />
        </div>
      </div>
      {selected ? (
        <FileChanges
          key={selected.path}
          file={selected}
          settings={settings}
          target={target?.path === selected.path || target?.path === selected.old ? target?.line : undefined}
          request={request}
          task={task}
          threads={threads.filter((thread) => thread.path === selected.path || thread.path === selected.old)}
          onThread={onThread}
        />
      ) : (
        <p className="p-4 text-muted-foreground">{en("No matching files")}</p>
      )}
    </section>
  );
}
