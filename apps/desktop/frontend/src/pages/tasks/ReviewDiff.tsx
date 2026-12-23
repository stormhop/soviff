import { useLayoutEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, MessagesSquare, WrapText } from "lucide-react";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { SelectField } from "../../shared/ui/select";
import { Button } from "../../shared/ui/button";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { threadLocation, type Thread } from "./ReviewDiscussion";
import { TaskIconButton } from "./TaskMarkdown";
import type { ReviewRequest } from "./ReviewInbox";
import { formatHostedError } from "./hosted-error";

type FilePatch = { path: string; old: string; patch: string; status: string };
const lineKey = (_: unknown, index: number) => String(index);
const fullPatchLimit = 160;
export function diffLines(patch: string) {
  let old = 0,
    next = 0,
    inHunk = false;
  return patch.split("\n").map((text) => {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (head) {
      old = Number(head[1]);
      next = Number(head[2]);
      inHunk = true;
    }
    const kind = !inHunk || head || ![" ", "+", "-"].includes(text[0]) ? "meta" : text[0];
    return {
      text,
      kind,
      old: kind === " " || kind === "-" ? old++ : null,
      next: kind === " " || kind === "+" ? next++ : null,
    };
  });
}
export function ReviewDiff({
  request,
  location,
  discussions,
  threads,
}: {
  request: ReviewRequest;
  location: { path: string; line?: number };
  discussions: (file: string, previous: string, line?: number) => void;
  threads: Thread[];
}) {
  const query = useQuery({
    queryKey: ["review-inbox", "diff", request],
    queryFn: ({ signal }) => api<FilePatch[]>("hosted/inbox/diff", request, signal),
  });
  const { path, line } = location;
  const [selected, setSelected] = useState(path);
  useLayoutEffect(() => setSelected(location.path), [location]);
  const [wrap, setWrap] = useState(false);
  const files = query.data ?? [];
  const file =
    files.find((f) => f.path === selected) ||
    files.find((f) => selected && f.old === selected) ||
    (selected ? undefined : files[0]);
  const rows = useMemo(() => diffLines(file?.patch ?? ""), [file]);
  const { added, deleted, columns } = useMemo(() => {
    let added = 0, deleted = 0, columns = 0;
    for (const row of rows) {
      if (row.kind === "+") added++;
      if (row.kind === "-") deleted++;
      columns = Math.max(columns, row.text.includes("\t") ? row.text.replaceAll("\t", "    ").length : row.text.length);
    }
    return { added, deleted, columns };
  }, [rows]);
  const highlightIndex = useMemo(() =>
    line && (file?.path === path || file?.old === path)
      ? rows.findIndex((row) => line < 0 ? -line === row.old : line === row.next)
      : -1,
  [rows, file, line, path]);
  const virtual = rows.length > fullPatchLimit;
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!viewport || highlightIndex < 0) return;
    viewport.scrollLeft = 0;
    if (target && viewport.contains(target)) {
      const top = target.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      viewport.scrollTop += top - (viewport.clientHeight - target.offsetHeight) / 2;
    }
  }, [viewport, target, location, highlightIndex]);
  if (query.isPending) return <p className="loading-cue p-4 text-muted-foreground">{msg("Loading…")}</p>;
  if (query.error)
    return (
      <p className="p-4 text-destructive" role="alert">
        {formatHostedError(request.provider, query.error)}
      </p>
    );
  if (!file)
    return (
      <div className="flex flex-wrap items-center gap-2 p-4">
        {files.length ? msg("This file is no longer in the diff.") : msg("No changed files")}
        {files.length > 0 && (
          <Button size="xs" variant="outline" onClick={() => setSelected("")}>
            {msg("Show all files")}
          </Button>
        )}
      </div>
    );
  const index = files.indexOf(file);
  const fileThreads = threads.filter((c) => c.path && (c.path === file.path || c.path === file.old));
  const anchors = new Set(fileThreads.map((c) => threadLocation(c).line).filter(Boolean));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="review-diff-toolbar">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <SelectField
            className="min-w-0 flex-1 font-mono"
            size="xs"
            aria-label={msg("Changed files")}
            value={file.path}
            onValueChange={setSelected}
            options={files.map((f) => ({ value: f.path, label: f.path }))}
          />
          <TaskIconButton
            label={msg("Previous file")}
            disabled={!index}
            onClick={() => setSelected(files[index - 1].path)}
          >
            <ChevronLeft />
          </TaskIconButton>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {index + 1} / {files.length}
          </span>
          <TaskIconButton
            label={msg("Next file")}
            disabled={index === files.length - 1}
            onClick={() => setSelected(files[index + 1].path)}
          >
            <ChevronRight />
          </TaskIconButton>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {file.patch && (
            <>
              <span className="font-mono text-status-success">
                +{added}
              </span>
              <span className="mr-1 font-mono text-destructive">
                −{deleted}
              </span>
              <TaskIconButton label={msg("Wrap long lines")} pressed={wrap} onClick={() => setWrap(!wrap)}>
                <WrapText className="size-3.5" />
              </TaskIconButton>
            </>
          )}
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={msg("File discussions")}
            onClick={() => discussions(file.path, file.old)}
          >
            <MessagesSquare className="size-3.5" />
            <span className="review-file-discussions">{msg("File discussions")}</span>
            {fileThreads.length}
          </Button>
        </div>
      </div>
      {file.old && file.old !== file.path && (
        <div className="border-b px-3 py-1 font-mono text-2xs text-muted-foreground">
          {file.old} → {file.path}
        </div>
      )}
      {file.patch ? (
        <div
          key={file.path}
          ref={setViewport}
          className="review-patch scrollbar-sleek"
          data-wrap={wrap}
          tabIndex={0}
          role="region"
          aria-label={file.path}
        >
          <div
            className="review-lines"
            style={virtual && !wrap ? { width: `calc(${columns}ch + ${anchors.size ? 140 : 118}px)` } : undefined}
          >
            <VirtualizedList
              rows={rows}
              scrollElement={viewport}
              getRowKey={lineKey}
              minimumRows={fullPatchLimit}
              estimateRowHeightPx={20}
              activeRowKey={highlightIndex >= 0 ? String(highlightIndex) : undefined}
              activeRowAlign="center"
              renderRow={(row, i) => {
                const anchor =
                  row.next && anchors.has(row.next)
                    ? row.next
                    : row.old && anchors.has(-row.old)
                      ? -row.old
                      : undefined;
                const highlight = i === highlightIndex;
                return (
                  <div
                    className="review-line"
                    key={i}
                    ref={highlight ? setTarget : undefined}
                    data-kind={row.kind}
                    data-highlight={highlight}
                  >
                    <span className="review-gutter">
                      {anchors.size > 0 && (
                        <span className="review-anchor">
                          {anchor && (
                            <button
                              aria-label={msg("Discussions on line {{line}}", { line: Math.abs(anchor) })}
                              onClick={() => discussions(file.path, file.old, anchor)}
                            >
                              <MessagesSquare className="size-3.5" />
                            </button>
                          )}
                        </span>
                      )}
                      <span aria-hidden>{row.old}</span>
                      <span aria-hidden>{row.next}</span>
                    </span>
                    <span className="review-code">{row.text}</span>
                  </div>
                );
              }}
            />
          </div>
        </div>
      ) : (
        <p className="p-4 text-muted-foreground">
          {msg("Patch unavailable for this file. Open the review in your browser.")}
        </p>
      )}
    </div>
  );
}
