import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { useFileIntent } from "./useFileIntent";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../shared/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../shared/ui/dropdown-menu";
import { copyText } from "../../shared/lib/clipboard";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { Hint } from "../../shared/ui/Hint";
import { ChangeFileIcon } from "./ChangeFileIcon";
import { osPlatform } from "../../app/platform";
import { usePanelMemory } from "./usePanelMemory";
import { usePanelScroll } from "./usePanelScroll";
import { useEffect, useMemo, useRef, useState } from "react";
import { skipToken, useQuery, useQueries, useQueryClient } from "@tanstack/react-query";
import {
  Folder,
  FolderOpen,
  FilePlus,
  FolderPlus,
  CaseSensitive,
  WholeWord,
  Regex,
  ChevronsDownUp,
  ListFilter,
  X,
  ChevronRight,
  ChevronDown,
  Search,
  MoreHorizontal,
  CircleSlash,
} from "lucide-react";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { api } from "../../shared/api/client";
import { apply, currentLayout } from "../../entities/workspace-layout/model/tabs-store";
import { hasUnsavedPath, writableTabFile } from "../editor/buffers";
import { fileDiffEntity, parseFileDiffEntity } from "../diff/file-diff-entity";
import { openSidebarTab } from "./tabs";
import { useGitStateQuery } from "../../shared/api/query-client";

type Entry = { path: string; directory: boolean; ignored: boolean };
type FileMatch = {
  path: string;
  line: number;
  text: string;
  start?: number;
  end?: number;
  column?: number;
};
type FileSearchResult = {
  matches: FileMatch[];
  truncated?: boolean;
};
type SearchRow =
  | { kind: "file"; path: string; count: number; collapsed: boolean }
  | { kind: "match"; key: string; match: FileMatch };

const entryKey = (entry: Entry) => entry.path;
const searchKey = (row: SearchRow) => row.kind === "file" ? "file:" + row.path : row.key;
const name = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;
const dirOf = (path: string) => {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
};

function renderHighlightedMatch(m: FileMatch) {
  const start = m.start ?? 0;
  const end = m.end ?? 0;
  if (end > start && end <= m.text.length) {
    return (
      <>
        {m.text.slice(0, start)}
        <mark className="explorer-search-mark">{m.text.slice(start, end)}</mark>
        {m.text.slice(end)}
      </>
    );
  }
  return m.text;
}
export function Explorer({
  ws,
  repo,
  reveal,
  gitWorkspace = true,
}: {
  ws: string;
  repo: string;
  reveal?: { path: string };
  gitWorkspace?: boolean;
}) {
  const revealPath = reveal?.path ?? "";
  const projectId = useWorkspacesStore((s) => s.byId[ws]?.projectId);
  const projectName = useProjectsStore((s) => s.byId[projectId]?.displayName);
  const intent = useFileIntent(ws);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const client = useQueryClient(),
    git = useGitStateQuery(repo, gitWorkspace);
  const [expanded, expand] = usePanelMemory<string[]>("explorer-dirs", ws, []);
  const [display, setDisplay] = usePanelMemory<string[]>("explorer-options", "all", []);
  const dots = !display.includes("hide-dotfiles"),
    ignored = !display.includes("hide-ignored");
  const toggleOption = (key: string) =>
    setDisplay(display.includes(key) ? display.filter((item) => item !== key) : [...display, key]);
  const [selected, select] = useState(revealPath),
    [action, setAction] = useState(""),
    [value, setValue] = useState(""),
    [error, fail] = useState(""),
    [search, setSearch] = useState(false),
    [query, setQuery] = useState(""),
    [nameQuery, setNameQuery] = useState(""),
    [scope, setScope] = useState(""),
    [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!revealPath) return;
    const parents = revealPath
      .split("/")
      .slice(1)
      .map((_, i) =>
        revealPath
          .split("/")
          .slice(0, i + 1)
          .join("/"),
      );
    if (parents.some((dir) => !expanded.includes(dir))) expand([...new Set([...expanded, ...parents])]);
    select(revealPath);
    setSearch(false);
    setNameQuery("");
  }, [ws, reveal]);
  function closeSearch() {
    setSearchOpen(false);
    setScope("");
    setNameQuery("");
    setQuery("");
    setSearch(false);
    searchButton.current?.focus({ preventScroll: true });
  }
  const [fileSearch, setFileSearch] = useState({
    caseSensitive: false,
    wholeWord: false,
    regex: false,
    include: "",
    exclude: "",
  });
  const [showFilters, setShowFilters] = useState(false);
  const [collapsedSearchFiles, setCollapsedSearchFiles] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setCollapsedSearchFiles(previous => Object.keys(previous).length ? {} : previous);
  }, [ws, scope, query]);
  const normalizedName = nameQuery.trim().toLowerCase();
  const names = useQueries({
    queries: (ignored && gitWorkspace ? ["files", "ignored"] : ["files"]).map((action) => ({
      queryKey: ["explorer", ws, "file-index", action],
      enabled: !search && !!normalizedName,
      gcTime: 15000,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<string[]>("fs/index", { workspaceId: ws, action }, signal),
    })),
  });
  const dirs = useMemo(() => ["", ...expanded], [expanded]),
    lists = useQueries({
      queries: dirs.map((dir) => ({
        queryKey: ["explorer", ws, dir],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          api<Entry[]>("fs/list", { workspaceId: ws, dir }, signal),
      })),
      combine: results => ({
        entries: results.map(result => result.data),
        pending: results.some(result => result.isPending),
        error: results[0]?.error,
      }),
    });
  const request = useMemo(
    () => search && query ? { workspaceId: ws, dir: scope, query, fileSearch } : null,
    [ws, scope, query, fileSearch, search],
  );
  const [submitted, setSubmitted] = useState<typeof request>(null);
  useEffect(() => {
    if (!request || submitted === request) return;
    const timer = window.setTimeout(() => setSubmitted(request), 150);
    return () => clearTimeout(timer);
  }, [request, submitted]);
  const ready = !!request && submitted === request;
  const matches = useQuery({
    queryKey: ["fs-search", ws, scope, request?.query ?? "", fileSearch],
    gcTime: 5000,
    queryFn: ready
      ? ({ signal }) => api<FileSearchResult>("fs/search", request, signal)
      : skipToken,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === ws && previousQuery.queryKey[2] === scope ? previous : undefined,
  });
  const searchMatches = matches.data?.matches;
  const { searchRows, fileCount } = useMemo(() => {
    const searchRows: SearchRow[] = [];
    let fileCount = 0;
    let group: Extract<SearchRow, { kind: "file" }> | undefined;
    for (const match of searchMatches ?? []) {
      if (!group || group.path !== match.path) {
        group = { kind: "file", path: match.path, count: 0, collapsed: !!collapsedSearchFiles[match.path] };
        searchRows.push(group);
        fileCount++;
      }
      const idx = group.count++;
      if (!group.collapsed) {
        searchRows.push({
          kind: "match",
          key: `${match.path}:${match.line}:${match.column ?? idx}:${idx}`,
          match,
        });
      }
    }
    return { searchRows, fileCount };
  }, [searchMatches, collapsedSearchFiles]);
  const { refresh, refreshing } = useRefresh(() => client.invalidateQueries({ queryKey: ["explorer", ws] }));
  const filtering = !search && !!normalizedName;
  usePanelScroll(scroll, filtering || search ? "" : "files:" + ws, !lists.pending);
  const files = names[0].data;
  const ignoredFiles = names[1]?.data;
  const rows = useMemo(() => {
    const rows: Entry[] = [];
    if (filtering) {
      const seen = new Set<string>();
      for (const paths of [files, ignoredFiles]) {
        for (const path of paths ?? []) {
          if (
            !path.toLowerCase().includes(normalizedName) ||
            (!dots && (path.startsWith(".") || path.includes("/."))) ||
            seen.has(path)
          ) continue;
          seen.add(path);
          rows.push({ path, directory: false, ignored: paths === ignoredFiles });
        }
      }
      return rows;
    }
    const children = new Map(dirs.map((dir, index) => [dir, lists.entries[index]]));
    function flatten(dir: string) {
      for (const row of children.get(dir) ?? []) {
        const hidden = (!dots && name(row.path).startsWith(".")) || (!ignored && row.ignored);
        if (hidden && revealPath !== row.path && !revealPath.startsWith(row.path + "/")) continue;
        rows.push(row);
        if (row.directory && children.has(row.path)) flatten(row.path);
      }
    }
    flatten("");
    return rows;
  }, [filtering, files, ignoredFiles, normalizedName, dots, ignored, dirs, lists.entries, revealPath]);
  const picked = rows.find((r) => r.path === selected);
  const revealed = picked?.path === revealPath;
  useEffect(() => {
    if (revealed && scroll)
      scroll
        .querySelector('[data-path="' + CSS.escape(revealPath) + '"]')
        ?.scrollIntoView({ block: "nearest" });
  }, [revealed, reveal, scroll]);
  function toggle(path: string) {
    expand(expanded.includes(path) ? expanded.filter((p) => p !== path) : [...new Set([...expanded, path])]);
  }
  function open(row: Entry, permanent = false, side = false) {
    select(row.path);
    if (row.directory) {
      toggle(row.path);
      return;
    }
    void openSidebarTab(ws, "editor", row.path, name(row.path), !permanent, side, undefined, side).catch(
      (e) => fail(String(e)),
    );
  }
  const pendingInputFocus = useRef(false);
  function start(a: string) {
    pendingInputFocus.current = a !== "trash";
    setAction(a);
    const dir = picked?.directory ? selected : selected.split("/").slice(0, -1).join("/");
    setValue(a === "rename" ? selected : a === "duplicate" ? selected + ".copy" : dir ? dir + "/" : "");
  }
  async function mutate(a: string, path: string, dest: string) {
    try {
      if (a === "rename" && (hasUnsavedPath(ws, path) || hasUnsavedPath(ws, dest))) {
        fail(msg("Save unsaved changes before renaming or moving files."));
        return;
      }
      await api("fs/" + (a === "file" || a === "folder" ? "create" : a), {
        workspaceId: ws,
        path: a === "file" || a === "folder" ? dest : path,
        name: dest,
        action: a,
      });
      if (a === "rename") {
        const moved = (file: string) => file === path || file.startsWith(path + "/")
          ? dest + file.slice(path.length)
          : file;
        for (const tab of currentLayout(ws)?.tabs ?? []) {
          const file = writableTabFile(tab);
          if (!file || moved(file) === file) continue;
          const next = moved(file);
          const diff = tab.contentType === "diff" && parseFileDiffEntity(tab.entityId);
          apply(ws, {
            type: "patch",
            id: tab.id,
            patch: { entityId: diff ? fileDiffEntity(diff.scope, next) : next, label: name(next) },
          });
        }
        expand(expanded.map(moved));
        select(dest);
      }
      await client.invalidateQueries({ queryKey: ["explorer", ws] });
      setAction("");
      fail("");
    } catch (e) {
      fail(String(e));
    }
  }
  async function drop(e: React.DragEvent, dir: string) {
    e.preventDefault();
    e.stopPropagation();
    const source = e.dataTransfer.getData("application/x-soviff-path");
    if (source) {
      await mutate("rename", source, [dir, name(source)].filter(Boolean).join("/"));
      return;
    }
    try {
      for (const file of Array.from(e.dataTransfer.files)) {
        const path = [dir, file.name].filter(Boolean).join("/");
        const response = await fetch("/api/fs/import?" + new URLSearchParams({ workspaceId: ws, path }), {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
        });
        if (!response.ok) throw Error((await response.json()).error);
      }
    } catch (e) {
      fail(String(e));
    } finally {
      await client.invalidateQueries({ queryKey: ["explorer", ws] });
    }
  }
  const { statuses, changedDirs } = useMemo(() => {
    const statuses = new Map<string, string>();
    const changedDirs = new Set<string>();
    for (const group of [git.data?.staged, git.data?.unstaged]) {
      for (const file of group ?? []) {
        statuses.set(file.path, file.status);
        let dir = dirOf(file.path);
        while (dir && !changedDirs.has(dir)) {
          changedDirs.add(dir);
          dir = dirOf(dir);
        }
      }
    }
    return { statuses, changedDirs };
  }, [git.data?.staged, git.data?.unstaged]);
  return (
    <>
      <header className="explorer-toolbar">
        <b>{projectName || name(repo)}</b>
        <Hint label={msg("Find files")}>
          <button ref={searchButton} aria-label={msg("Find files")} aria-expanded={searchOpen}
            onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}>
            <Search />
          </button>
        </Hint>
        <Hint label={msg("Collapse All")}>
          <button aria-label={msg("Collapse All")} disabled={!expanded.length} onClick={() => expand([])}>
            <ChevronsDownUp />
          </button>
        </Hint>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-label={msg("More Explorer Actions")}>
              <MoreHorizontal />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              if (pendingInputFocus.current) {
                pendingInputFocus.current = false;
                event.preventDefault();
              }
            }}
          >
            <DropdownMenuCheckboxItem checked={dots} onCheckedChange={() => toggleOption("hide-dotfiles")}>{msg("Show Dotfiles")}</DropdownMenuCheckboxItem>
            {gitWorkspace && (
              <DropdownMenuCheckboxItem checked={ignored} onCheckedChange={() => toggleOption("hide-ignored")}>{msg("Show Git Ignored Files")}</DropdownMenuCheckboxItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => start("file")}><FilePlus />{msg("New File")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => start("folder")}><FolderPlus />{msg("New Folder")}</DropdownMenuItem>
            <DropdownMenuItem disabled={refreshing} onSelect={() => void refresh()}>
              <RefreshIcon busy={refreshing} />{msg("Refresh Explorer")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {searchOpen && <div className="explorer-queries">
        <div className="explorer-query">
          {search ? <Search /> : <ListFilter />}
          <input
            type="search"
            autoFocus
            aria-label={search ? msg("Search file contents") : msg("Find files")}
            placeholder={search ? (scope ? msg("Find in ") + scope : msg("Search in files")) : msg("Find files")}
            value={search ? query : nameQuery}
            onChange={(event) => (search ? setQuery(event.target.value) : setNameQuery(event.target.value))}
            onKeyDown={(event) => {
              if (event.key === "Enter" && request && !event.nativeEvent.isComposing) {
                event.preventDefault();
                setSubmitted(request);
              }
              if (event.key === "Escape") {
                event.preventDefault();
                if (!(search ? query || scope : nameQuery)) closeSearch();
                else if (search) {
                  setQuery("");
                  setScope("");
                } else setNameQuery("");
              }
            }}
          />
          {search && (
            <div
              className="explorer-options"
              data-pinned={Boolean(
                query ||
                showFilters ||
                fileSearch.include ||
                fileSearch.exclude ||
                fileSearch.regex ||
                fileSearch.caseSensitive ||
                fileSearch.wholeWord,
              )}
            >
              {(
                [
                  ["caseSensitive", "Match Case", CaseSensitive],
                  ["wholeWord", "Match Whole Word", WholeWord],
                  ["regex", "Use Regular Expression", Regex],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  aria-label={msg(label)}
                  aria-pressed={fileSearch[key]}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setFileSearch({ ...fileSearch, [key]: !fileSearch[key] })}
                >
                  <Icon />
                </button>
              ))}
              <button
                aria-label={msg("Search filters")}
                aria-expanded={showFilters}
                onClick={() => setShowFilters(!showFilters)}
              >
                <ListFilter />
              </button>
            </div>
          )}
          {(search ? query || scope : nameQuery) && (
            <button
              aria-label={msg("Clear search")}
              onClick={() => {
                if (search) {
                  setQuery("");
                  setScope("");
                } else setNameQuery("");
              }}
            >
              <X />
            </button>
          )}
        </div>
        <div className="explorer-switch" role="group" aria-label={msg("Explorer search mode")}>
          <button aria-label={msg("Filter files by name")} aria-pressed={!search} onClick={() => setSearch(false)}>{msg("Names")}</button>
          <button aria-label={msg("Search file contents")} aria-pressed={search} onClick={() => setSearch(true)}>{msg("Contents")}</button>
        </div>
      </div>}
      {search && showFilters && (
        <div className="explorer-globs">
          {(["include", "exclude"] as const).map((key) => (
            <label key={key}>{msg("Files to ")}{key}
              <input
                value={fileSearch[key]}
                placeholder={key === "include" ? msg("*.ts, *.go") : msg("**/generated/**")}
                onChange={(event) => setFileSearch({ ...fileSearch, [key]: event.target.value })}
              />
            </label>
          ))}
        </div>
      )}
      {action && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void mutate(action, selected, value);
          }}
        >
          {action === "trash" ? (
            <span>{msg("Move ")}{selected}{msg(" to Trash?")}</span>
          ) : (
            <input
              aria-label={msg("File path")}
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          <button>{action === "trash" ? msg("Move to Trash") : msg("Save")}</button>
          <button type="button" onClick={() => { setAction(""); fail(""); }}>{msg("Cancel")}</button>
        </form>
      )}
      {(error || lists.error || matches.error || names.some((list) => list.error)) && (
        <p role="alert">
          {error || String(lists.error ?? matches.error ?? names.find((list) => list.error)?.error)}
        </p>
      )}
      {filtering && names.some((list, i) => (list.data?.length ?? 0) >= (i ? 50000 : 200000)) && (
        <div className="explorer-search-summary">{msg("File index limit reached. Some files may be missing.")}</div>
      )}
      {search && query && matches.isSuccess && !!searchMatches?.length && (
        <div className="explorer-search-summary">
          {msg("{{count}} results", {
            count: searchMatches.length,
            defaultValue_one: "{{count}} result",
          })}
          {" · "}
          {msg("{{count}} files", {
            count: fileCount,
            defaultValue_one: "{{count}} file",
          })}
          {matches.data?.truncated ? ` (${msg("results truncated")})` : ""}
        </div>
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            onContextMenu={(event) =>
              select((event.target as Element).closest<HTMLElement>("[data-path]")?.dataset.path ?? "")
            }
            className="rs-scroll scrollbar-sleek"
            ref={setScroll}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => void drop(e, "")}
          >
            {search && !query ? (
              <div className="flex h-32 items-center justify-center text-xs text-muted-foreground">{msg("Type to search in files")}</div>
            ) : search && matches.isSuccess && !searchMatches?.length ? (
              <p>{msg("No matches")}</p>
            ) : query && search ? (
              <VirtualizedList
                rows={searchRows}
                scrollElement={scroll}
                estimateRowHeight={(row) => (row.kind === "file" ? 28 : 22)}
                getRowKey={searchKey}
                renderRow={(row) =>
                  row.kind === "file" ? (
                    <button
                      type="button"
                      className="explorer-search-file"
                      data-path={row.path}
                      aria-expanded={!row.collapsed}
                      onClick={() =>
                        setCollapsedSearchFiles((prev) => ({
                          ...prev,
                          [row.path]: !prev[row.path],
                        }))
                      }
                    >
                      <ChangeFileIcon path={row.path} />
                      <span className="explorer-search-file-name">{name(row.path)}</span>
                      {dirOf(row.path) && (
                        <span className="explorer-search-file-dir">{dirOf(row.path)}</span>
                      )}
                      <span className="explorer-search-count">{row.count}</span>
                      {row.collapsed ? (
                        <ChevronRight className="explorer-search-chevron" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="explorer-search-chevron" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="explorer-search-match"
                      data-path={row.match.path}
                      onClick={() =>
                        void openSidebarTab(
                          ws,
                          "editor",
                          row.match.path,
                          name(row.match.path),
                          true,
                          false,
                          { line: row.match.line },
                        )
                      }
                    >
                      <span className="explorer-search-line">{row.match.line}</span>
                      <span className="explorer-search-text">
                        {renderHighlightedMatch(row.match)}
                      </span>
                    </button>
                  )
                }
              />
            ) : (
              <VirtualizedList
                rows={rows}
                activeRowKey={selected || undefined}
                revealOnce
                scrollElement={scroll}
                getRowKey={entryKey}
                renderRow={(r, index) => (
                  <button
                    className="rs-row rs-explorer-row"
                    key={r.path}
                    data-path={r.path}
                    onPointerEnter={() => {
                      if (!r.directory) intent.prepare(r.path);
                    }}
                    onPointerLeave={intent.cancel}
                    onBlur={intent.cancel}
                    data-status={statuses.get(r.path)}
                    aria-description={r.directory && changedDirs.has(r.path) ? msg("Changes") : undefined}
                    data-selected={selected === r.path}
                    style={{ paddingLeft: filtering ? 9 : 9 + 14 * Math.min(7, r.path.split("/").length - 1) }}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", repo + "/" + r.path);
                      e.dataTransfer.setData("application/x-soviff-path", r.path);
                    }}
                    onDragOver={(e) => {
                      if (r.directory) e.preventDefault();
                    }}
                    onDrop={(e) =>
                      void drop(e, r.directory ? r.path : r.path.split("/").slice(0, -1).join("/"))
                    }
                    onClick={(e) => {
                      if (e.detail > 1) return;
                      open(
                        r,
                        false,
                        !r.directory &&
                          (e.altKey || e.shiftKey || (osPlatform === "mac" ? e.metaKey : e.ctrlKey)),
                      );
                    }}
                    onDoubleClick={(e) => {
                      if (!r.directory && !e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey) open(r, true);
                    }}
                    onFocus={() => {
                      select(r.path);
                      if (!r.directory) intent.prepare(r.path);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                        e.preventDefault();
                        const step = e.key === "ArrowDown" ? 1 : -1;
                        const next = rows[index + step];
                        if (next) {
                          select(next.path);
                          requestAnimationFrame(() =>
                            scroll
                              ?.querySelector<HTMLButtonElement>(
                                '[data-path="' + CSS.escape(next.path) + '"]',
                              )
                              ?.focus(),
                          );
                        }
                      }
                      if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && r.directory) {
                        e.preventDefault();
                        if (expanded.includes(r.path) !== (e.key === "ArrowRight")) toggle(r.path);
                      }
                      if (e.key === "Delete" || e.key === "Backspace") {
                        e.preventDefault();
                        start("trash");
                      }
                      if (e.key === "F2") {
                        select(r.path);
                        setValue(r.path);
                        setAction("rename");
                      }
                    }}
                  >
                    {r.directory ? (
                      expanded.includes(r.path) ? (
                        <>
                          <ChevronDown />
                          <FolderOpen />
                        </>
                      ) : (
                        <>
                          <ChevronRight />
                          <Folder />
                        </>
                      )
                    ) : (
                      <>
                        <span aria-hidden="true" className="size-3 shrink-0" />
                        <ChangeFileIcon path={r.path} />
                      </>
                    )}
                    <span
                      className={r.ignored && !statuses.has(r.path) ? "italic pr-0.5" : undefined}
                      style={r.ignored && !statuses.has(r.path) ? { color: "var(--git-decoration-ignored)" } : undefined}
                    >
                      {name(r.path)}
                      {filtering && r.path.includes("/") && (
                        <span className="rs-dir">{r.path.slice(0, r.path.lastIndexOf("/"))}</span>
                      )}
                    </span>
                    {r.ignored && !statuses.has(r.path) ? (
                      <span className="ml-auto flex w-4 shrink-0 items-center justify-center">
                        <CircleSlash
                          aria-label={msg("Ignored by .gitignore")}
                          className="size-3 shrink-0"
                          style={{ color: "var(--git-decoration-ignored)" }}
                        />
                      </span>
                    ) : (
                      <small className="ml-auto flex w-4 shrink-0 items-center justify-center">
                        {statuses.get(r.path) === "?" ? "U" : statuses.get(r.path) ?? (
                          r.directory && changedDirs.has(r.path) && <span className="rs-directory-change" aria-hidden="true" />
                        )}
                      </small>
                    )}
                  </button>
                )}
              />
            )}
            {filtering && !rows.length && names.every((list) => list.isSuccess) && <p>{msg("No matching files")}</p>}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent
          onCloseAutoFocus={(event) => {
            if (pendingInputFocus.current) {
              pendingInputFocus.current = false;
              event.preventDefault();
            }
          }}
        >
          {picked && !picked.directory && (
            <ContextMenuItem onSelect={() => open(picked, true, true)}>{msg("Open to the Side")}</ContextMenuItem>
          )}
          {picked && !picked.directory && /\.mdx?$/i.test(selected) && (
            <ContextMenuItem
              onSelect={() =>
                void openSidebarTab(ws, "editor", selected, name(selected), false, false, {
                  markdownPreview: true,
                }).catch((e) => fail(String(e)))
              }
            >
              {msg("Open Markdown Preview")}
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => start("file")}>{msg("New File")}</ContextMenuItem>
          <ContextMenuItem onSelect={() => start("folder")}>{msg("New Folder")}</ContextMenuItem>
          {picked && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => start("rename")}>{msg("Rename")}</ContextMenuItem>
              <ContextMenuItem onSelect={() => start("duplicate")}>{msg("Duplicate")}</ContextMenuItem>
              <ContextMenuItem variant="destructive" onSelect={() => start("trash")}>{msg("Delete")}</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                onSelect={() =>
                  void copyText(repo.replace(/[/\\]+$/, "") + "/" + selected.replace(/^[/\\]+/, "")).catch((e) =>
                    fail(String(e)),
                  )
                }
              >
                {msg("Copy Path")}
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => void copyText(selected).catch((e) => fail(String(e)))}>{msg("Copy Relative Path")}</ContextMenuItem>
              <ContextMenuItem
                onSelect={() =>
                  void api("fs/reveal", { workspaceId: ws, path: selected }).catch((e) => fail(String(e)))
                }
              >
                {osPlatform === "mac" ? msg("Reveal in Finder") : msg("Reveal in file manager")}
              </ContextMenuItem>
            </>
          )}
          <ContextMenuItem
            onSelect={() =>
              void openSidebarTab(ws, "terminal", crypto.randomUUID(), msg("Terminal"), false, false, {
                cwd: [repo, picked?.directory ? selected : selected.split("/").slice(0, -1).join("/")]
                  .filter(Boolean)
                  .join("/"),
              }).catch((e) => fail(String(e)))
            }
          >
            {msg("Open in Terminal")}
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() => {
              setScope(picked?.directory ? selected : selected.split("/").slice(0, -1).join("/"));
              pendingInputFocus.current = true;
              setSearchOpen(true);
              setSearch(true);
            }}
          >
            {msg("Find in Folder")}
          </ContextMenuItem>
          {picked?.directory && (
            <ContextMenuItem
              onSelect={() => expand(expanded.filter((p) => p !== selected && !p.startsWith(selected + "/")))}
            >
              {msg("Collapse Folder")}
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </>
  );
}
