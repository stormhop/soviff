import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleHelp,
  FolderGit2,
  Inbox,
  ListFilter,
  MailOpen,
  MessageSquareDot,
  Search,
  X,
} from "lucide-react";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import {
  changeActivity,
  openTarget,
  useActivity,
  type Activity,
} from "../../../shared/api/activity";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import { ApprovalButtons } from "../../../pages/activity/ActivityPage";

type StatusFilter = "all" | "attention" | "done" | "failed";

function shortTime(stamp: string, now: number) {
  const minutes = Math.floor((now - Date.parse(stamp)) / 60000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return msg("now");
  if (minutes < 60) return minutes + msg("m");
  if (minutes < 1440) return Math.floor(minutes / 60) + msg("h");
  return Math.floor(minutes / 1440) + msg("d");
}

function activityLane(a: Activity): "attention" | "failed" | "done" | "todo" {
  if (a.resolvedAt) return "done";
  if (a.kind === "question" || a.kind === "approval") return "attention";
  if (a.kind.includes("failed")) return "failed";
  return a.readAt ? "done" : "todo";
}

function localizedActivity(a: Activity): Activity {
  return {
    ...a,
    title: a.kind === "bell" ? msg(a.title) : a.title,
    body: a.kind === "completed" || a.kind === "failed" ? msg(a.body) : a.body,
  };
}

const rowKey = (a: Activity) => a.id;

const SidebarActivityRow = memo(function SidebarActivityRow({
  item,
  context,
  now,
  selected,
  picked,
  picking,
  onOpen,
  onTogglePick,
  onToggleRead,
  onClear,
}: {
  item: Activity;
  context: string;
  now: number;
  selected: boolean;
  picked: boolean;
  picking: boolean;
  onOpen: (item: Activity) => void;
  onTogglePick: (id: string, range: boolean) => void;
  onToggleRead: (item: Activity) => void;
  onClear: (id: string) => void;
}) {
  useLanguage();
  const lane = activityLane(item);
  const isTodo = lane === "attention";
  const read = !isTodo && Boolean(item.readAt);
  const badge =
    lane === "attention"
      ? msg("Needs you")
      : lane === "failed"
        ? msg("Failed")
        : "";
  const Glyph =
    lane === "attention"
      ? CircleHelp
      : lane === "failed"
        ? CircleAlert
        : item.kind === "bell"
          ? Bell
          : CheckCircle2;

  return (
    <div
      role="listitem"
      data-activity-inbox-key={item.id}
      className="group/inbox-row relative pb-0.5"
    >
      <div
        role="button"
        tabIndex={0}
        aria-current={selected ? "true" : undefined}
        data-worktree-card-selected={selected || picked ? "true" : undefined}
        className={
          "relative flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-1.5 py-1.5 text-left outline-none transition-colors hover:bg-worktree-sidebar-accent/70 focus-visible:ring-2 focus-visible:ring-ring/50 " +
          (selected
            ? "border-border bg-worktree-sidebar-accent"
            : picked
              ? "border-ring/40 bg-worktree-sidebar-accent/60"
              : "border-transparent")
        }
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("button,input,form,[role=checkbox]")
          )
            return;
          onOpen(item);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            if (
              event.target instanceof Element &&
              event.target.closest("button,input,form,[role=checkbox]")
            )
              return;
            event.preventDefault();
            onOpen(item);
          }
        }}
      >
        <div className="flex min-w-0 items-start gap-1.5">
          <span
            className={
              "mt-0.5 inline-flex size-4 shrink-0 items-center justify-center " +
              (read ? "opacity-60 " : "") +
              (picking || picked ? "invisible" : "group-hover/inbox-row:invisible")
            }
          >
            {item.threadId ? (
              <AgentIcon agent={item.provider || "Agent"} />
            ) : (
              <Glyph className="size-3.5 text-muted-foreground" />
            )}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-start gap-1.5">
              <span
                className={
                  "block min-w-0 flex-1 truncate text-[12px] leading-4 " +
                  (read
                    ? "font-medium text-foreground/70"
                    : "font-semibold text-foreground")
                }
              >
                {item.title}
              </span>
              {badge && (
                <span className="shrink-0 rounded-sm border border-border px-1 text-[10px] font-medium leading-4 text-muted-foreground">
                  {badge}
                </span>
              )}
              <time
                dateTime={item.createdAt}
                className={
                  "shrink-0 whitespace-nowrap text-[11px] font-medium tabular-nums text-muted-foreground " +
                  (picking
                    ? ""
                    : "group-focus-within/inbox-row:invisible group-hover/inbox-row:invisible")
                }
              >
                {shortTime(item.createdAt, now)}
              </time>
            </div>
            {item.body && (
              <p
                className={
                  "line-clamp-2 min-w-0 break-words text-[12px] leading-4 " +
                  (read ? "text-muted-foreground" : "text-foreground/80")
                }
              >
                {item.body}
              </p>
            )}
            <div className="flex min-w-0 items-center gap-1 pt-0.5 text-[11px] text-muted-foreground">
              <FolderGit2 className="size-3 shrink-0" />
              <span className="truncate">{context || msg("Workspace")}</span>
            </div>
            {isTodo && (
              <div className="pt-1">
                <ApprovalButtons
                  id={item.id.slice(9)}
                  question={item.kind === "question"}
                  open={() => onOpen(item)}
                />
              </div>
            )}
          </div>
        </div>
      </div>
      <span
        className={
          "absolute top-2 left-1.5 inline-flex size-4 items-center justify-center " +
          (picking || picked
            ? "visible"
            : "invisible group-hover/inbox-row:visible")
        }
      >
        <Checkbox
          checked={picked}
          aria-label={msg("Select ") + item.title}
          onClick={(event) => {
            event.stopPropagation();
            onTogglePick(item.id, event.shiftKey);
          }}
        />
      </span>
      {!picking && (
        <span className="absolute top-1 right-1.5 hidden items-center gap-0.5 rounded-md border border-border bg-popover p-0.5 shadow-xs group-focus-within/inbox-row:flex group-hover/inbox-row:flex">
          {!isTodo && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5"
              aria-label={read ? msg("Mark as unread") : msg("Mark as read")}
              onClick={(event) => {
                event.stopPropagation();
                onToggleRead(item);
              }}
            >
              {read ? <MailOpen className="size-3" /> : <Check className="size-3" />}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="size-5"
            aria-label={msg("Clear")}
            onClick={(event) => {
              event.stopPropagation();
              onClear(item.id);
            }}
          >
            <X className="size-3" />
          </Button>
        </span>
      )}
    </div>
  );
});

export function SidebarActivityInbox() {
  useLanguage();
  const query = useActivity();
  const workspaces = useWorkspacesStore((s) => s.byId);
  const projects = useProjectsStore((s) => s.byId);
  const [unreadsOnly, setUnreadsOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const searchInputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<string>("");

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const allEntries = useMemo(
    () => (query.data ?? []).map(localizedActivity),
    [query.data],
  );

  const contextByWorkspace = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of Object.values(workspaces)) {
      const p = projects[w.projectId];
      map.set(w.id, [p?.displayName, w.displayName].filter(Boolean).join(" · "));
    }
    return map;
  }, [workspaces, projects]);

  const shownEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allEntries.filter((a) => {
      const lane = activityLane(a);
      if (unreadsOnly && a.readAt && lane !== "attention") return false;
      if (statusFilter === "attention" && lane !== "attention") return false;
      if (statusFilter === "done" && lane !== "done") return false;
      if (statusFilter === "failed" && lane !== "failed") return false;
      if (!q) return true;
      const ctx = contextByWorkspace.get(a.workspaceId) ?? "";
      return [a.title, a.body, ctx].join(" ").toLowerCase().includes(q);
    });
  }, [allEntries, unreadsOnly, statusFilter, searchQuery, contextByWorkspace]);

  const shownIdSet = useMemo(
    () => new Set(shownEntries.map((entry) => entry.id)),
    [shownEntries],
  );
  const pickedSet = useMemo(
    () => new Set(pickedIds.filter((id) => shownIdSet.has(id))),
    [pickedIds, shownIdSet],
  );
  const pickedEntries = useMemo(
    () => shownEntries.filter((entry) => pickedSet.has(entry.id)),
    [shownEntries, pickedSet],
  );
  const readCount = useMemo(
    () => shownEntries.filter((entry) => Boolean(entry.readAt)).length,
    [shownEntries],
  );
  const unreadCount = shownEntries.length - readCount;
  const pickedCount = pickedEntries.length;
  const pickableCount = shownEntries.length;
  const checkboxState =
    pickedCount === 0
      ? false
      : pickedCount >= pickableCount
        ? true
        : ("indeterminate" as const);
  const pickedHasRead = pickedEntries.some((entry) => Boolean(entry.readAt));
  const pickedHasUnread = pickedEntries.some((entry) => !entry.readAt);

  const handlePickAll = useCallback(() => {
    setPickedIds((prev) =>
      prev.filter((id) => shownIdSet.has(id)).length >= shownEntries.length
        ? []
        : shownEntries.map((entry) => entry.id),
    );
  }, [shownEntries, shownIdSet]);

  const handlePickPreset = useCallback(
    (preset: "all" | "none" | "read" | "unread") => {
      if (preset === "none") {
        setPickedIds([]);
        return;
      }
      if (preset === "all") {
        setPickedIds(shownEntries.map((entry) => entry.id));
        return;
      }
      setPickedIds(
        shownEntries
          .filter((entry) => (preset === "read" ? Boolean(entry.readAt) : !entry.readAt))
          .map((entry) => entry.id),
      );
    },
    [shownEntries],
  );

  const handleTogglePick = useCallback(
    (id: string, range: boolean) => {
      setPickedIds((prev) => {
        if (range && anchorRef.current) {
          const order = shownEntries.map((entry) => entry.id);
          const a = order.indexOf(anchorRef.current);
          const b = order.indexOf(id);
          if (a !== -1 && b !== -1) {
            const [start, end] = a < b ? [a, b] : [b, a];
            return [...new Set([...prev, ...order.slice(start, end + 1)])];
          }
        }
        anchorRef.current = id;
        return prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      });
    },
    [shownEntries],
  );

  const handleOpen = useCallback((item: Activity) => {
    setSelectedId(item.id);
    if (!item.readAt && activityLane(item) !== "attention") {
      void changeActivity("read", [item.id]);
    }
    openTarget(item.workspaceId, item.tabId);
  }, []);

  const handleToggleRead = useCallback((item: Activity) => {
    void changeActivity(item.readAt ? "unread" : "read", [item.id]);
  }, []);

  const handleClear = useCallback((id: string) => {
    setPickedIds((prev) => prev.filter((item) => item !== id));
    void changeActivity("clear", [id]);
  }, []);

  const runBulk = useCallback(
    (action: "read" | "unread" | "clear") => {
      const ids = pickedEntries.map((entry) => entry.id);
      if (!ids.length) return;
      void changeActivity(action, ids);
      setPickedIds([]);
    },
    [pickedEntries],
  );

  const statusLabels: Record<StatusFilter, string> = {
    all: msg("All statuses"),
    attention: msg("Needs you"),
    done: msg("Done"),
    failed: msg("Failed"),
  };

  const isSearchVisible = searchOpen || searchQuery.length > 0;
  const hasFilters = statusFilter !== "all" || searchQuery.trim().length > 0;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      role="region"
      aria-label={msg("Activity")}
    >
      {allEntries.length > 0 && (
        <div className="shrink-0 border-b border-border/60 px-2 pt-0.5 pb-1.5">
          <div className="flex h-6 min-w-0 items-center gap-1">
            <div className="inline-flex h-6 shrink-0 items-center">
              <span className="inline-flex h-full items-center rounded-l-md border border-border bg-background px-1.5 shadow-xs">
                <Checkbox
                  checked={checkboxState}
                  disabled={pickableCount === 0}
                  aria-label={msg("Select rows")}
                  onClick={(event) => {
                    event.preventDefault();
                    handlePickAll();
                  }}
                />
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    className="h-6 w-5 rounded-l-none border-l-0"
                    aria-label={msg("Select by")}
                  >
                    <ChevronDown className="size-3" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-40">
                  <DropdownMenuItem onSelect={() => handlePickPreset("all")}>
                    <span className="flex-1">{msg("All")}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{pickableCount}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={pickedCount === 0}
                    onSelect={() => handlePickPreset("none")}
                  >
                    <span className="flex-1">{msg("None")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => handlePickPreset("read")}>
                    <span className="flex-1">{msg("Read")}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{readCount}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => handlePickPreset("unread")}>
                    <span className="flex-1">{msg("Unread")}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{unreadCount}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {pickedCount > 0 ? (
              <>
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                  {pickedCount}
                  {msg(" selected")}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  className="size-6"
                  disabled={!pickedHasUnread}
                  aria-label={msg("Mark as read")}
                  onClick={() => runBulk("read")}
                >
                  <Check className="size-3" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  className="size-6"
                  disabled={!pickedHasRead}
                  aria-label={msg("Mark as unread")}
                  onClick={() => runBulk("unread")}
                >
                  <MailOpen className="size-3" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="h-6 px-1.5 text-[11px]"
                  onClick={() => runBulk("clear")}
                >
                  <X className="size-3" />
                  <span>{msg("Clear")}</span>
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant={unreadsOnly ? "secondary" : "outline"}
                  size="xs"
                  className="h-6 gap-1 px-1.5 text-[11px]"
                  aria-pressed={unreadsOnly}
                  onClick={() => setUnreadsOnly((value) => !value)}
                >
                  <MessageSquareDot className="size-3 shrink-0" />
                  <span className="truncate">{msg("Unreads")}</span>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant={statusFilter === "all" ? "outline" : "secondary"}
                      size="xs"
                      className="h-6 gap-0.5 px-1.5 text-[11px]"
                      aria-label={msg("Filter by status")}
                    >
                      <ListFilter className="size-3" />
                      <ChevronDown className="size-3" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-40">
                    {(["all", "attention", "done", "failed"] as const).map((status) => (
                      <DropdownMenuItem
                        key={status}
                        onSelect={() => setStatusFilter(status)}
                      >
                        <span className="flex-1">{statusLabels[status]}</span>
                        {statusFilter === status && <Check className="size-3.5" />}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <div className="ml-auto shrink-0">
                  <Button
                    type="button"
                    variant={isSearchVisible ? "secondary" : "outline"}
                    size="icon-xs"
                    className="size-6"
                    aria-pressed={isSearchVisible}
                    aria-label={msg("Search activity")}
                    onClick={() => {
                      const next = !isSearchVisible;
                      setSearchOpen(next);
                      if (next) {
                        requestAnimationFrame(() => searchInputRef.current?.focus());
                      } else {
                        setSearchQuery("");
                      }
                    }}
                  >
                    <Search className="size-3" />
                  </Button>
                </div>
              </>
            )}
          </div>

          {isSearchVisible && pickedCount === 0 && (
            <div className="relative mt-1.5 flex items-center">
              <Search className="pointer-events-none absolute left-2 size-3 text-muted-foreground" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                placeholder={msg("Filter activity…")}
                aria-label={msg("Search activity")}
                className="h-7 w-full rounded-md border border-border bg-background pr-6 pl-7 text-xs text-foreground outline-none focus:border-ring"
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setSearchQuery("");
                    setSearchOpen(false);
                  }
                }}
              />
              {searchQuery && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute right-0.5 size-5"
                  aria-label={msg("Clear search")}
                  onClick={() => {
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                >
                  <X className="size-3" />
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      <div
        ref={setScrollElement}
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pt-1.5 pb-2"
      >
        {query.isError ? (
          <p role="alert" className="p-2 text-xs text-destructive">
            {String(query.error)}
          </p>
        ) : shownEntries.length > 0 ? (
          <div role="list" aria-label={msg("Activity")}>
            <VirtualizedList
              rows={shownEntries}
              getRowKey={rowKey}
              scrollElement={scrollElement}
              estimateRowHeightPx={92}
              overscan={5}
              renderRow={(entry) => (
                <SidebarActivityRow
                  key={entry.id}
                  item={entry}
                  context={contextByWorkspace.get(entry.workspaceId) ?? ""}
                  now={now}
                  selected={entry.id === selectedId}
                  picked={pickedSet.has(entry.id)}
                  picking={pickedCount > 0}
                  onOpen={handleOpen}
                  onTogglePick={handleTogglePick}
                  onToggleRead={handleToggleRead}
                  onClear={handleClear}
                />
              )}
            />
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground">
            <Inbox className="size-6 opacity-60" />
            <p className="font-medium text-foreground/80">
              {query.isPending
                ? msg("Loading activity…")
                : hasFilters
                  ? msg("No matching activity")
                  : unreadsOnly && allEntries.length > 0
                    ? msg("You’re all caught up")
                    : msg("No activity yet.")}
            </p>
            {hasFilters && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  setStatusFilter("all");
                  setSearchQuery("");
                  setSearchOpen(false);
                }}
              >
                {msg("Clear filters")}
              </Button>
            )}
            {!hasFilters && unreadsOnly && allEntries.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setUnreadsOnly(false)}
              >
                {msg("Show read")}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
