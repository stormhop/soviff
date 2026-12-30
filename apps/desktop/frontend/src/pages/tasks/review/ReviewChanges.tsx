import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns2, MessageSquare, PanelLeft } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { api } from "../../../shared/api/client";
import { msg as en } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { VirtualizedList, type ListHandle } from "../../../shared/ui/virtualized-list";
import { gitFileRows } from "../../../widgets/right-sidebar/git-file-tree";
import type { Task } from "../data";
import type { MergeSettings } from "../gitlab/MergeSettings";
import type { AgentMaterial } from "../gitlab/ReviewAgent";
import { formatHostedError } from "../hosted-error";
import { ReviewDiscussion, type Thread } from "../ReviewDiscussion";
import type { ReviewRequest } from "../ReviewInbox";
import { TaskCopyButton, TaskIconButton } from "../TaskMarkdown";
import { readPatch, reviewRows, type CodeLine, type FilePatch, type ReviewRow } from "./diff-rows";
import { PatchCode } from "./PatchCode";
import { draftId, lineDraftsKey, setLineDraft, type LineDrafts } from "./review-actions";
import { LoadError } from "./LoadError";
import { ReviewFiles, statusLetter } from "./ReviewFiles";
import { ReviewLineDraft } from "./ReviewLineDraft";

export type CodeTarget = { path: string; line?: number };
type Jump = { key: string; align: "start" | "center" };

const filesKey = "soviff.review.files";
const noThreads: Thread[] = [];
const noDrafts: Record<string, { path: string; line: number }> = {};
const rowKey = (row: ReviewRow) => row.key;
const heights = { file: 36, hunk: 26, end: 12, notice: 90, thread: 130, draft: 130 };
const rowHeight = (row: ReviewRow) => (row.kind === "code" ? row.rows.length * 20 : heights[row.kind]);
const draftPlaces = (drafts: LineDrafts) =>
  Object.fromEntries(Object.entries(drafts).map(([id, { path, line }]) => [id, { path, line }]));

function ChangeSquares({ added, deleted }: { added: number; deleted: number }) {
  const total = added + deleted;
  const filled = Math.min(5, total);
  const green = total ? Math.round((added / total) * filled) : 0;
  return (
    <span className="review-squares" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((index) => <i key={index} data-kind={index < green ? "add" : index < filled ? "del" : undefined} />)}
    </span>
  );
}

function FileHeader({ file, github, collapsed, threads, onToggle }: {
  file: FilePatch;
  github: boolean;
  collapsed: boolean;
  threads: number;
  onToggle: (path: string) => void;
}) {
  const { added, deleted } = readPatch(file);
  const name = file.path.split("/").at(-1)!;
  return (
    <header className="review-file-header" data-collapsed={collapsed || undefined}>
      <button
        type="button"
        className="review-file-toggle"
        aria-expanded={!collapsed}
        aria-label={(collapsed ? en("Expand ") : en("Collapse ")) + file.path}
        onClick={() => onToggle(file.path)}
      >
        {collapsed ? <ChevronRight /> : <ChevronDown />}
      </button>
      <span className="review-file-path">
        {file.old && file.old !== file.path && file.old + " → "}
        {file.path.slice(0, -name.length)}<b>{name}</b>
      </span>
      <TaskCopyButton text={file.path} />
      <span className="flex-1" />
      {threads > 0 && <span className="review-file-threads"><MessageSquare role="img" aria-label={en("Unresolved threads")} />{threads}</span>}
      <DiffStat added={added} deleted={deleted} hideZero />
      {github && <ChangeSquares added={added} deleted={deleted} />}
    </header>
  );
}

function FileNotice({ file, request, sha, settings, onLoad }: {
  file: FilePatch;
  request: ReviewRequest;
  sha?: string;
  settings?: MergeSettings;
  onLoad: (path: string, patch: string) => void;
}) {
  const expand = useQuery({
    queryKey: ["review-inbox", "file", request, sha, settings?.baseSha, settings?.startSha, file.path],
    queryFn: ({ signal }) => api<string>("hosted/inbox/file", { ...request, path: file.path, expectedSha: sha }, signal),
    enabled: false,
    staleTime: Infinity,
    retry: false,
  });
  useEffect(() => {
    if (expand.data) onLoad(file.path, expand.data);
  }, [expand.data, file.path, onLoad]);
  return (
    <div className="review-file-notice">
      <p>{file.tooLarge ? en("The server omitted the diff because this file is too large.") :
        file.collapsed ? en("The diff is collapsed.") : en("No text changes available for this file.")}</p>
      {request.provider === "GitLab" && (file.collapsed || file.tooLarge) && sha && (
        <Button size="xs" variant="outline" disabled={expand.isFetching} onClick={() => void expand.refetch()}>
          {expand.isFetching ? en("Loading…") : en("Load full diff")}
        </Button>
      )}
      {expand.error && <p role="alert">{formatHostedError(request.provider, expand.error)}</p>}
    </div>
  );
}

export function ReviewChanges({ settings, request, task, target, threads, ask, commit }: {
  commit?: string;
  task: Task;
  request: ReviewRequest;
  settings?: MergeSettings;
  target?: CodeTarget;
  threads: Thread[];
  ask: (material: AgentMaterial) => void;
}) {
  const client = useQueryClient();
  const github = request.provider === "GitHub";
  const [filter, search] = useState("");
  const [collapsed, collapse] = useState<ReadonlySet<string>>(new Set());
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const [filesOpen, openFiles] = useState(() => localStorage.getItem(filesKey) !== "closed");
  const [jump, setJump] = useState<Jump | undefined>(() =>
    target && { key: (target.line ? "target:" : "file:") + target.path, align: target.line ? "center" : "start" });
  const [top, setTop] = useState<{ path?: string; stuck: boolean }>({ path: target?.path, stuck: false });
  const [picked, pick] = useState(target?.path);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  const list = useRef<ListHandle>(null);
  const fresh = useRef("");
  const lastThread = useRef("");
  const visibleIndex = useRef(0);
  const layout = useSettingsStore((state) => state.settings.gitFileDiffLayout);
  const split = layout === "split" && !narrow;
  const query = useQuery({
    queryKey: ["review-inbox", "diff", request, ...(commit ? [commit] : [task.headSha, task.targetBranch, settings?.baseSha, settings?.startSha])],
    queryFn: ({ signal }) => api<FilePatch[]>("hosted/inbox/diff", { ...request, commitSha: commit }, signal),
    staleTime: 60_000,
    gcTime: 60_000,
    retry: false,
  });
  const { data: saved = noDrafts } = useQuery({
    queryKey: lineDraftsKey(request),
    queryFn: skipToken,
    gcTime: 60 * 60_000,
    select: draftPlaces,
  });
  const drafts = commit ? noDrafts : saved;
  useEffect(() => setLoaded({}), [task.headSha]);
  const all = useMemo(
    () => query.data?.map((file) => (loaded[file.path] ? { ...file, patch: loaded[file.path] } : file)) ?? [],
    [query.data, loaded],
  );
  const byPath = useMemo(() => new Map(all.map((file) => [file.path, file])), [all]);
  const tree = useMemo(() => {
    const text = filter.trim().toLowerCase();
    return gitFileRows(
      all.filter((file) => file.path.toLowerCase().includes(text)).map((file) => ({ path: file.path, status: statusLetter(file.status) })),
      true,
    );
  }, [all, filter]);
  const files = useMemo(() => tree.flatMap((row) => ("file" in row ? [byPath.get(row.path)!] : [])), [tree, byPath]);
  const inline = useMemo(() => threads.filter((thread) => thread.path && !thread.outdated), [threads]);
  const open = useMemo(() => {
    const order = new Map(files.map((file, index) => [file.path, index]));
    const renamed = new Map(files.map((file) => [file.old || file.path, file.path]));
    return inline
      .filter((thread) => !thread.resolved)
      .map((thread) => ({ thread, path: order.has(thread.path) ? thread.path : renamed.get(thread.path) ?? "" }))
      .filter(({ path }) => path)
      .sort((a, b) => order.get(a.path)! - order.get(b.path)!);
  }, [inline, files]);
  const openThreads = useMemo(() => (open.length ? open.map(({ thread }) => thread) : noThreads), [open]);
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const { path } of open) result.set(path, (result.get(path) ?? 0) + 1);
    return result;
  }, [open]);
  const rows = useMemo(
    () => reviewRows(files, { split, collapsed, threads: inline, drafts, target }),
    [files, split, collapsed, inline, drafts, target],
  );
  const totals = useMemo(() => all.reduce((sum, file) => {
    const patch = readPatch(file);
    return { added: sum.added + patch.added, deleted: sum.deleted + patch.deleted };
  }, { added: 0, deleted: 0 }), [all]);
  const latest = useRef({ rows, open });
  useLayoutEffect(() => {
    latest.current = { rows, open };
  });
  useLayoutEffect(() => {
    if (!jump || !viewport || !rows.length) return;
    let index = rows.findIndex((row) => row.key === jump.key);
    if (index < 0 && target) index = rows.findIndex((row) => row.kind === "file" && (row.file.path === target.path || row.file.old === target.path));
    if (index >= 0) list.current?.reveal(index, jump.align);
    setJump(undefined);
  }, [jump, viewport, rows, target]);
  useEffect(() => {
    if (!viewport) return;
    const observer = new ResizeObserver(() => {
      if (viewport.clientWidth) setNarrow(viewport.clientWidth < 700);
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewport]);

  const onVisibleIndex = useCallback((index: number) => {
    visibleIndex.current = index;
    const row = latest.current.rows[index];
    if (!row) return;
    const next = { path: row.file.path, stuck: row.kind !== "file" && row.kind !== "end" };
    setTop((now) => (now.path === next.path && now.stuck === next.stuck ? now : next));
  }, []);
  useLayoutEffect(() => onVisibleIndex(visibleIndex.current), [rows, onVisibleIndex]);
  const expand = useCallback((path: string) => {
    collapse((paths) => {
      if (!paths.has(path)) return paths;
      const next = new Set(paths);
      next.delete(path);
      return next;
    });
  }, []);
  const goFile = useCallback((path: string) => {
    expand(path);
    pick(path);
    setJump({ key: "file:" + path, align: "start" });
  }, [expand]);
  const goThread = useCallback((thread: Thread) => {
    const path = latest.current.open.find((entry) => entry.thread.id === thread.id)?.path;
    if (!path) return;
    expand(path);
    pick(path);
    setJump({ key: "thread:" + thread.id, align: "center" });
  }, [expand]);
  const toggle = useCallback((path: string) => {
    collapse((paths) => {
      const next = new Set(paths);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }, []);
  const load = useCallback((path: string, patch: string) => setLoaded((current) => ({ ...current, [path]: patch })), []);
  const canComment = !commit && !!task.headSha && /^(open|opened|draft)$/i.test(task.state) &&
    (github || !!(settings?.baseSha && settings.startSha));
  const { headSha } = task;
  const comment = useCallback((file: FilePatch, line: number, row: CodeLine) => {
    const id = draftId(file.path, line);
    if (!client.getQueryData<LineDrafts>(lineDraftsKey(request))?.[id]) {
      fresh.current = id;
      setLineDraft(client, request, id, {
        path: file.path,
        line,
        text: "",
        sha: headSha!,
        position: !github && settings ? {
          baseSha: settings.baseSha,
          startSha: settings.startSha,
          oldPath: file.old || file.path,
          newPath: file.path,
          oldLine: row.oldLineNumber,
          newLine: row.newLineNumber,
        } : undefined,
      });
    }
  }, [client, request, headSha, settings, github]);
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  const renderRow = useCallback((row: ReviewRow) => {
    switch (row.kind) {
      case "file":
        return <FileHeader file={row.file} github={github} collapsed={collapsed.has(row.file.path)} threads={counts.get(row.file.path) ?? 0} onToggle={toggle} />;
      case "hunk":
        return <div className="review-code-gap" data-split={split || undefined}><span />{row.text}</div>;
      case "code":
        return <PatchCode file={row.file} rows={row.rows} split={split} target={row.target} onComment={canComment ? comment : undefined} />;
      case "notice":
        return <FileNotice file={row.file} request={request} sha={commit ? undefined : headSha} settings={settings} onLoad={load} />;
      case "thread":
        return (
          <div className="review-inline gl-activity" data-split={split || undefined}>
            <ReviewDiscussion thread={row.thread} inline={row.placed} item={task} owner={task.author} request={request} url={task.url} now={now} ask={ask} />
          </div>
        );
      case "draft":
        return (
          <div className="review-inline" data-split={split || undefined}>
            <ReviewLineDraft id={row.draft} request={request} sha={headSha} settings={settings} canComment={canComment} focus={fresh.current === row.draft} onFocus={() => { fresh.current = ""; }} />
          </div>
        );
      case "end":
        return <div className="review-file-end" data-collapsed={collapsed.has(row.file.path) || undefined} />;
    }
  }, [github, collapsed, counts, toggle, split, canComment, comment, request, commit, headSha, settings, load, task, now, ask]);

  if (query.error) return <LoadError request={request} error={query.error} retry={() => void query.refetch()} />;
  if (query.isPending) return <SkeletonRows rows={8} detail />;
  const current = (picked && files.find((file) => file.path === picked || file.old === picked)?.path) || top.path || files[0]?.path;
  const index = files.findIndex((file) => file.path === current);
  const folded = files.length > 0 && files.every((file) => collapsed.has(file.path));
  const sticky = top.stuck ? byPath.get(top.path!) : undefined;
  const nextThread = () => {
    const at = open.findIndex(({ thread }) => thread.id === lastThread.current);
    const { thread } = open[(at + 1) % open.length];
    lastThread.current = thread.id;
    goThread(thread);
  };
  return (
    <section className="review-changes" aria-label={en("Files changed")} data-files={filesOpen || undefined}>
      {filesOpen && (
        <ReviewFiles rows={tree} files={byPath} current={current} filter={filter} onFilter={search} threads={openThreads} onFile={goFile} onThread={goThread} />
      )}
      <div className="review-file">
        <div className="review-diff-toolbar" role="toolbar" aria-label={en("Diff controls")}>
          <TaskIconButton
            label={en("File tree")}
            pressed={filesOpen}
            onClick={() => {
              openFiles(!filesOpen);
              localStorage.setItem(filesKey, filesOpen ? "closed" : "open");
            }}
          >
            <PanelLeft />
          </TaskIconButton>
          <TaskIconButton label={en("Previous file")} disabled={index < 1} onClick={() => goFile(files[index - 1].path)}>
            <ChevronLeft />
          </TaskIconButton>
          <span className="tabular-nums">{files.length ? index + 1 : 0} / {files.length}</span>
          <TaskIconButton label={en("Next file")} disabled={index < 0 || index === files.length - 1} onClick={() => goFile(files[index + 1].path)}>
            <ChevronRight />
          </TaskIconButton>
          <span className="flex-1" />
          {open.length > 0 && (
            <>
              <MessageSquare className="review-files-mark" />
              <span className="review-toolbar-threads">
                {en("{{count}} unresolved threads", { count: open.length, defaultValue_one: "{{count}} unresolved thread" })}
              </span>
              <TaskIconButton label={en("Next unresolved thread")} onClick={nextThread}><ArrowDown /></TaskIconButton>
            </>
          )}
          <DiffStat {...totals} />
          <TaskIconButton
            label={en("Side by side")}
            pressed={split}
            disabled={narrow}
            onClick={() => void useSettingsStore.getState().updateSettings({ gitFileDiffLayout: split ? "unified" : "split" })}
          >
            <Columns2 />
          </TaskIconButton>
          <TaskIconButton
            label={folded ? en("Expand all files") : en("Collapse all files")}
            disabled={!files.length}
            onClick={() => collapse(folded ? new Set() : new Set(files.map((file) => file.path)))}
          >
            {folded ? <ChevronsUpDown /> : <ChevronsDownUp />}
          </TaskIconButton>
        </div>
        <div
          className="review-code scrollbar-sleek"
          ref={setViewport}
          tabIndex={0}
          onWheel={() => pick(undefined)}
          onPointerDown={() => pick(undefined)}
          onKeyDown={() => pick(undefined)}
        >
          <div className="review-file-sticky" hidden={!sticky}>
            {sticky && (
              <FileHeader
                file={sticky}
                github={github}
                collapsed={false}
                threads={counts.get(sticky.path) ?? 0}
                onToggle={(path) => {
                  toggle(path);
                  setJump({ key: "file:" + path, align: "start" });
                }}
              />
            )}
          </div>
          {files.length ? (
            <VirtualizedList
              ref={list}
              rows={rows}
              scrollElement={viewport}
              minimumRows={0}
              overscan={1}
              estimateRowHeight={rowHeight}
              onVisibleIndex={onVisibleIndex}
              getRowKey={rowKey}
              renderRow={renderRow}
            />
          ) : (
            <p className="p-4 font-sans text-muted-foreground">{en("No matching files")}</p>
          )}
        </div>
      </div>
    </section>
  );
}
