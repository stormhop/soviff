import { SkeletonRows } from "../../shared/ui/skeleton";
import { currentLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { SelectField } from "@/components/ui/select";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { registerWorkspaceAction } from "../../shared/commands/workspace-views";
import {
  WorkspaceCleanupGroupCards,
  WORKSPACE_CLEANUP_GROUP_PANEL_ID,
  getWorkspaceCleanupGroupTabId,
  type WorkspaceCleanupGroup,
} from "./WorkspaceCleanupGroupCards";
import { Checkbox } from "../../shared/ui/checkbox";
import {
  ChevronDown,
  FolderGit2,
  Lock,
  Search,
  X,
} from "lucide-react";
import { api } from "../../shared/api/client";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "../../shared/ui/dialog";
import { Input } from "../../shared/ui/input";
import { Button } from "../../shared/ui/button";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { useRouterStore } from "../../shared/router/hash-router";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useDirty } from "../../widgets/editor/buffers";
import {
  closeCleanup,
  deletable,
  openCleanup,
  safe,
  useCleanupDialog,
  type Row,
  type Plan,
} from "./cleanup";
import { PreservedBranches } from "./PreservedBranches";
import { RemovalDialog } from "./RemovalDialog";
import "./cleanup.css";

const filters = [
  "Nothing left to lose",
  "Open",
  "Draft",
  "Merged",
  "Closed",
  "Idle for at least",
  "Commits ahead ≥",
  "Commits behind ≥",
  "Size ≥ MB",
  "Never opened",
  "Archived",
  "Pinned",
];
const columns = [
  "Workspace",
  "Repository",
  "Review",
  "Git",
  "Ticket",
  "Last activity",
  "Size on disk",
  "Blockers",
];
function values(r: Row, size?: number) {
  const w = r.workspace;
  return [
    w.displayName,
    r.repository,
    w.review
      ? msg(w.review.isDraft ? "Draft" : w.review.state) + " #" + w.review.number
      : "—",
    w.isArchived
      ? msg("Archived")
      : r.unknown
        ? msg("Git unknown")
        : r.changes?.length
          ? msg("Uncommitted changes")
          : r.ahead
            ? msg("Unpushed commits: ") + r.ahead
            : msg("Clean"),
    w.linkedItems
      ?.map((i) => i.identifier || i.title || "#" + i.number)
      .join(", ") || "—",
    w.lastActivityAt,
    size ?? -1,
    r.blockers?.map((b) => msg(b)).join(", ") || "—",
  ];
}
function matches(r: Row, filter: string, n: number, size: number) {
  const w = r.workspace;
  switch (filter) {
    case "Nothing left to lose":
      return safe(r);
    case "Archived":
      return w.isArchived;
    case "Pinned":
      return w.isPinned;
    case "Never opened":
      return !w.lastOpenedAt;
    case "Idle for at least":
      return Date.now() - Date.parse(w.lastActivityAt) >= n * 86400000;
    case "Commits ahead ≥":
      return !r.unknown && r.ahead >= n;
    case "Commits behind ≥":
      return !r.unknown && r.behind >= n;
    case "Size ≥ MB":
      return size >= n * 1048576;
    case "Draft":
      return w.review?.isDraft;
    default:
      return (
        w.review?.state.toLowerCase() === filter.toLowerCase() &&
        (filter !== "Open" || !w.review.isDraft)
      );
  }
}

function CleanupTable({ rules }: { rules: boolean }) {
  const query = useQuery({
    queryKey: ["workspace-cleanup", rules],
    queryFn: ({ signal }) =>
      api<Plan>(
        rules ? "workspace/cleanup/preview" : "workspace/cleanup/list",
        {},
        signal,
      ),
    staleTime: 0,
    retry: false,
  });
  const { refresh, refreshing } = useRefresh(() => query.refetch(), query.isFetching);
  const [term, setTerm] = useState("");
  const [active, setActive] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [sort, setSort] = useState({ column: 0, order: 1 });
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const [scan, setScan] = useState("");
  const [error, setError] = useState("");
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const all = query.data?.rows ?? [];
  const [group, setGroup] = useState<WorkspaceCleanupGroup>("nothing-local");
  const [expanded, setExpanded] = useState<string>();
  const filtered = all
    .filter(
      (r) =>
        [
          r.workspace.displayName,
          r.repository,
          r.workspace.branch,
          r.workspace.path,
          "localhost",
        ]
          .join(" ")
          .toLowerCase()
          .includes(term.toLowerCase()) &&
        Object.entries(active).every(([f, n]) =>
          matches(r, f, n, sizes[r.workspace.id] ?? -1),
        ),
    )
    .sort((a, b) => {
      const x = values(a, sizes[a.workspace.id])[sort.column],
        y = values(b, sizes[b.workspace.id])[sort.column];
      return (
        sort.order *
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true }))
      );
    });
  function groupOf(row: Row): WorkspaceCleanupGroup {
    if (!deletable(row)) return "cannot-delete";
    return row.workspace.isArchived || safe(row)
      ? "nothing-local"
      : "local-files";
  }
  const summaries = {
    "nothing-local": { count: 0, selectedCount: 0 },
    "local-files": { count: 0, selectedCount: 0 },
    "cannot-delete": { count: 0, selectedCount: 0 },
  };
  for (const row of filtered) {
    const summary = summaries[groupOf(row)];
    summary.count++;
    if (selected.includes(row.workspace.id)) summary.selectedCount++;
  }
  const rows = filtered.filter((row) => groupOf(row) === group);
  const ids = filtered
    .filter((row) => groupOf(row) !== "cannot-delete")
    .filter((r) => selected.includes(r.workspace.id))
    .map((r) => r.workspace.id);
  async function measure() {
    const queue = [...all];
    let done = 0;
    setError("");
    setScan(msg("Scanning ") + "0/" + all.length);
    async function worker() {
      for (let row = queue.shift(); row; row = queue.shift()) {
        const id = row.workspace.id;
        try {
          const bytes = await api<number>("workspace/size", { id });
          setSizes((s) => ({ ...s, [id]: bytes }));
        } catch (e) {
          setError(String(e));
        }
        setScan(msg("Scanning ") + ++done + "/" + all.length);
      }
    }
    await Promise.all([worker(), worker()]);
    setScan("");
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeCleanup();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="hk-cleanup flex h-[min(820px,90vh)] w-[calc(100vw-3rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[980px]"
      >
        <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
          <DialogTitle size="compact">
            {rules ? msg("Preview cleanup") : msg("Clean up workspaces")}
          </DialogTitle>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={msg("Refresh")}
              disabled={refreshing}
              aria-busy={refreshing}
              onClick={() => void refresh()}
            >
              <RefreshIcon busy={refreshing} className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={msg("Close")}
              onClick={closeCleanup}
            >
              <X size={16} />
            </Button>
          </div>
        </header>
        <div className="hk-cleanup-tools">
          <div className="relative w-70 max-w-full">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              density="compact"
              inset="leadingIcon"
              aria-label={msg("Search workspaces")}
              placeholder={msg("Search name, repo, branch, path, host")}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
          </div>
          <SelectField
            aria-label={msg("Add filter")}
            value=""
            onValueChange={(value) => setActive({ ...active, [value]: 1 })}
            size="xs"
            options={[
              { value: "", label: msg("+ Filters") },
              ...filters.filter((f) => !(f in active)).map((f) => ({ value: f, label: msg(f) })),
            ]}
          />
          <Button
            variant="outline"
            size="toolbar"
            disabled={!!scan || query.isFetching || !all.length}
            onClick={() => void measure()}
          >
            {scan || msg("Scan workspace sizes")}
          </Button>
          {Object.keys(active).map((f) => (
            <span className="hk-filter" key={f}>
              {msg(f)}
              {/[≥]|at least/.test(f) && (
                <Input
                  density="compact"
                  type="number"
                  min={0}
                  aria-label={msg(f)}
                  value={active[f]}
                  onChange={(e) =>
                    setActive({ ...active, [f]: Math.max(0, +e.target.value) })
                  }
                />
              )}
              <Button
                size="icon-xs"
                variant="ghost-muted"
                className="size-5"
                aria-label={msg("Remove ") + msg(f)}
                onClick={() =>
                  setActive((a) =>
                    Object.fromEntries(
                      Object.entries(a).filter(([k]) => k !== f),
                    ),
                  )
                }
              >
                <X />
              </Button>
            </span>
          ))}
        </div>
        <WorkspaceCleanupGroupCards
          active={group}
          summaries={summaries}
          onChange={setGroup}
        />
        {group !== "cannot-delete" && (
          <div className="flex h-10 shrink-0 items-center gap-2.5 border-b border-border bg-muted/25 px-4">
            <Checkbox
              id="cleanup-select-all"
              aria-label={msg("Select visible workspaces")}
              disabled={!rows.length}
              checked={
                rows.length > 0 &&
                rows.every((r) => ids.includes(r.workspace.id))
              }
              onCheckedChange={(checked) => {
                const visible = new Set(rows.map((r) => r.workspace.id));
                setSelected((prev) =>
                  checked
                    ? [...new Set([...prev, ...visible])]
                    : prev.filter((id) => !visible.has(id)),
                );
              }}
            />
            <label
              htmlFor="cleanup-select-all"
              className="flex-1 text-xs font-medium"
            >{msg("Select all ({{count}})", { count: rows.length })}</label>
            <SelectField
              aria-label={msg("Sort workspaces")}
              value={sort.column}
              onValueChange={(value) => setSort({ column: Number(value), order: sort.order })}
              size="xs"
              options={columns.map((col, i) => ({ value: i, label: msg(col) }))}
            />
            <button
              aria-label={msg("Reverse sort order")}
              onClick={() => setSort({ ...sort, order: -sort.order })}
            >
              {sort.order === 1 ? "↑" : "↓"}
            </button>
          </div>
        )}
        <div
          className="hk-cleanup-scroll"
          ref={setScroller}
          role="tabpanel"
          id={WORKSPACE_CLEANUP_GROUP_PANEL_ID}
          aria-labelledby={getWorkspaceCleanupGroupTabId(group)}
        >
          <VirtualizedList
            rows={rows}
            scrollElement={scroller}
            estimateRowHeightPx={68}
            getRowKey={(r) => r.workspace.id}
            renderRow={(r) => {
              const id = r.workspace.id;
              const valuesForRow = values(r, sizes[id]);
              return (
                <div className="group/row grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 border-b border-border/60 px-4 py-2.5 text-left text-foreground hover:bg-accent/40">
                  <div className="flex h-6 items-center">
                    {group === "cannot-delete" ? (
                      <Lock size={14} />
                    ) : (
                      <Checkbox
                        aria-label={msg("Select ") + r.workspace.displayName}
                        checked={ids.includes(id)}
                        onCheckedChange={(checked) =>
                          setSelected((prev) =>
                            checked
                              ? [...prev, id]
                              : prev.filter((v) => v !== id),
                          )
                        }
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex h-6 items-center gap-2">
                      <span className="truncate text-sm font-medium">
                        {r.workspace.displayName}
                      </span>
                      <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                        <FolderGit2 size={12} />
                        {r.repository}
                      </span>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {[
                        (r.unknown && msg(r.unknown)) ||
                          r.blockers?.map((b) => msg(b)).join(", ") ||
                          valuesForRow[3],
                        r.workspace.branch,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {expanded === id && (
                      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                        {columns.slice(2).map((col, i) => (
                          <div className="contents" key={col}>
                            <dt className="text-muted-foreground">{msg(col)}</dt>
                            <dd>
                              {i === 3
                                ? new Date(
                                    String(valuesForRow[5]),
                                  ).toLocaleDateString(currentLanguage())
                                : i === 4
                                  ? sizes[id] == null
                                    ? "—"
                                    : Math.ceil(sizes[id] / 1024) + msg(" KB")
                                  : valuesForRow[i + 2]}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {r.workspace.isArchived && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void api("workspace/restore", { id })
                            .then(() => query.refetch())
                            .catch((e) => setError(String(e)))
                        }
                      >
                        {msg("Restore")}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={msg("Details for ") + r.workspace.displayName}
                      aria-expanded={expanded === id}
                      onClick={() =>
                        setExpanded(expanded === id ? undefined : id)
                      }
                    >
                      <ChevronDown size={14} />
                    </Button>
                  </div>
                </div>
              );
            }}
          />
          {!rows.length && query.isFetching && <SkeletonRows label={msg("Loading workspaces…")} rows={6} detail trailing className="px-4" />}
          {!rows.length && !query.isFetching && (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {rules || term || Object.keys(active).length
                  ? msg("No matching workspaces")
                  : group === "cannot-delete" || all.some(deletable)
                    ? msg("No worktrees in this group")
                    : msg("There are no extra worktrees to delete")}
            </p>
          )}
        </div>
        {(error || query.error) && (
          <p role="alert">{error || String(query.error)}</p>
        )}
        <DialogFooter variant="bar" className="items-center sm:justify-between">
          <span className="mr-auto text-sm text-muted-foreground">
            {ids.length}{msg(" selected")}</span>

          <Button
            variant="destructive"
            disabled={query.isFetching || !ids.length}
            onClick={() => openCleanup("delete", ids)}
          >{ids.length ? msg("Delete {{count}} selected", { count: ids.length }) : msg("Delete selected")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
export function CleanupDialogs() {
  const branches = useCleanupDialog((s) => s.branches);
  const target = useCleanupDialog((s) => s.target);
  const id = useRouterStore((s) =>
    s.route.screen === "workspaces" ? s.route.workspaceId : undefined,
  );
  const known = useWorkspacesStore(
    (s) => !!id && !!s.byId[id] && !s.byId[id].isArchived,
  );
  useEffect(() => {
    function currentWorktree() {
      const route = useRouterStore.getState().route;
      if (route.screen !== "workspaces" || !route.workspaceId) return;
      const workspace = useWorkspacesStore.getState().byId[route.workspaceId];
      if (
        workspace?.kind === "worktree" &&
        !workspace.isArchived &&
        !workspace.isMain
      )
        return workspace;
    }
    return registerWorkspaceAction("delete-worktree", {
      enabled: () => Boolean(currentWorktree()),
      run: () => {
        const workspace = currentWorktree();
        if (workspace) openCleanup("delete", [workspace.id]);
      },
    });
  }, []);
  useEffect(() => {
    if (id && known) void api("workspace/opened", { id }).catch(() => {});
  }, [id, known]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        !e.shiftKey ||
        e.key !== "Backspace" ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.matches("input,textarea"))) ||
        document.querySelector('[role="dialog"]')
      )
        return;
      const id =
        document.querySelector<HTMLElement>("[data-card]:hover")?.dataset.card;
      const w = id && useWorkspacesStore.getState().byId[id];
      if (w && !w.isMain && w.kind === "worktree") {
        e.preventDefault();
        openCleanup("delete", [w.id]);
      }
    };
    window.addEventListener("keydown", key);
    const clientKey = "soviff.cleanup.editorWindow";
    const client = sessionStorage.getItem(clientKey) || crypto.randomUUID();
    sessionStorage.setItem(clientKey, client);
    let pending = Promise.resolve();
    let lastSent = "";
    function publish() {
      const dirty = useDirty.getState();
      const ids = [
        ...new Set(
          [...Object.keys(dirty.keys), ...Object.keys(dirty.sections)].map(
            (k) => JSON.parse(k)[0] as string,
          ),
        ),
      ].sort();
      const signature = JSON.stringify(ids);
      if (signature === lastSent) return;
      lastSent = signature;
      pending = pending
        .then(() => api<void>("workspace/editor-state", { id: client, ids }))
        .catch(() => {
          lastSent = "";
        });
    }
    const clear = () =>
      void api<void>("workspace/editor-state", { id: client, ids: [] }, undefined, true).catch(() => undefined);
    const retry = window.setInterval(publish, 30000);
    publish();
    const unsub = useDirty.subscribe(publish);
    window.addEventListener("pagehide", clear);
    return () => {
      unsub();
      window.clearInterval(retry);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("keydown", key);
    };
  }, []);
  if (branches) return <PreservedBranches branches={branches} />;
  if (!target) return null;
  return target.operation === "archive" || target.operation === "delete" ? (
    <RemovalDialog
      key={target.operation + target.ids.join()}
      ids={target.ids}
      archive={target.operation === "archive"}
    />
  ) : (
    <CleanupTable
      key={target.operation}
      rules={target.operation === "preview"}
    />
  );
}
