import type { Space } from "../../../entities/session/model/generated";
import { projectSpaceId, spaceName, useSpaces } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { SkeletonRows } from "../../../shared/ui/skeleton";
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
import type { Project } from "../../../entities/workspace/model/generated-workspace";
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
import { Hint } from "../../../shared/ui/Hint";
import { serviceIcons, services } from "../../../features/spaces/connections";
import { openServiceEvent } from "../../../pages/activity/open-service-event";
import { activityContext, activityCopy, activityStatuses, category, serviceAction } from "../../../pages/activity/events";
import { relativeTime } from "../../../shared/lib/relative-time";
import { ApprovalButtons } from "./ApprovalButtons";

type StatusFilter = (typeof activityStatuses)[number];
const activitySources = ["All", "Agents", ...services] as const;
type SourceFilter = (typeof activitySources)[number];

const rowKey = (a: Activity) => a.id;

const SidebarActivityRow = memo(function SidebarActivityRow({
  item,
  context,
  space,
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
  space?: Space;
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
  const lane = category(item);
  const isTodo = lane === "Needs you";
  const read = !isTodo && Boolean(item.readAt);
  const badge =
    lane === "Needs you"
      ? msg("Needs you")
      : lane === "Failed"
        ? msg("Failed")
        : "";
  const ServiceIcon = item.service && serviceIcons[item.service];
  const Glyph =
    lane === "Needs you"
      ? CircleHelp
      : lane === "Failed"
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
              (picking || picked ? "invisible" : "group-has-[[data-inbox-pick]:hover]/inbox-row:invisible group-has-[[data-slot=checkbox]:focus-visible]/inbox-row:invisible")
            }
          >
            {ServiceIcon ? (
              <ServiceIcon className="size-3.5 text-muted-foreground" />
            ) : item.threadId ? (
              <AgentIcon agent={item.provider || "Agent"} />
            ) : (
              <Glyph className="size-3.5 text-muted-foreground" />
            )}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-start gap-1.5">
              <span
                className={
                  "block min-w-0 flex-1 truncate text-xs leading-4 " +
                  (read
                    ? "font-medium text-foreground/70"
                    : "font-semibold text-foreground")
                }
              >
                {item.title}
              </span>
              <time
                dateTime={item.createdAt}
                className={
                  "shrink-0 whitespace-nowrap text-2xs font-medium tabular-nums text-muted-foreground " +
                  (picking
                    ? ""
                    : "group-focus-within/inbox-row:invisible group-hover/inbox-row:invisible " +
                      (isTodo
                        ? "group-focus-within/inbox-row:min-w-5 group-hover/inbox-row:min-w-5"
                        : "group-focus-within/inbox-row:min-w-11 group-hover/inbox-row:min-w-11"))
                }
              >
                {relativeTime(item.createdAt, now)}
              </time>
            </div>
            {item.service && <span className="truncate text-xs leading-4 text-muted-foreground">{serviceAction(item)}</span>}
            {badge && !item.service && (
              <span className="self-start rounded-sm border border-border px-1 text-3xs font-medium leading-4 text-muted-foreground">
                {badge}
              </span>
            )}
            {item.body && (
              <p
                className={
                  "line-clamp-2 min-w-0 break-words text-xs leading-4 " +
                  (read ? "text-muted-foreground" : "text-foreground/80")
                }
              >
                {item.body}
              </p>
            )}
            <div className="flex min-w-0 items-center gap-1 pt-0.5 text-2xs text-muted-foreground">
              {space ? <SpaceIcon space={space} className="size-3" /> : <FolderGit2 className="size-3 shrink-0" />}
              <span className="truncate">{[space && spaceName(space), context || (!item.service && msg("Workspace"))].filter(Boolean).join(" · ")}</span>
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
        data-inbox-pick=""
        className={
          "absolute top-[9px] left-[7px] inline-flex size-4 items-center justify-center " +
          (picking || picked
            ? ""
            : "opacity-0 hover:opacity-100 has-[:focus-visible]:opacity-100")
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
        <span className="absolute top-[5px] right-[7px] hidden items-center gap-0.5 group-focus-within/inbox-row:flex group-hover/inbox-row:flex">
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

export function SidebarActivityInbox({ projects }: { projects: Record<string, Project> }) {
  const language = useLanguage();
  const spaces = useSpaces();
  const query = useActivity();
  const workspaces = useWorkspacesStore((s) => s.byId);
  const [unreadsOnly, setUnreadsOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("All");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("All");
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
    () => (query.data ?? []).map(activityCopy),
    [query.data, language],
  );

  const contextByWorkspace = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of Object.values(workspaces)) {
      const p = projects[w.projectId];
      map.set(w.id, activityContext(p?.displayName, w.displayName) || "");
    }
    return map;
  }, [workspaces, projects]);

  const contextOf = (a: Activity) => (a.service ? [a.service !== "Jira" && a.context, a.item].filter(Boolean).join(" ") : (contextByWorkspace.get(a.workspaceId) ?? ""));
  const spaceOf = (a: Activity) => spaces.find((space) => space.id === (a.service ? a.spaceId : projectSpaceId(projects[workspaces[a.workspaceId]?.projectId], spaces)));

  const shownEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allEntries.filter((a) => {
      const lane = category(a);
      if (unreadsOnly && a.readAt && lane !== "Needs you") return false;
      if (statusFilter !== "All" && lane !== statusFilter) return false;
      if (sourceFilter !== "All" && (a.service ?? "Agents") !== sourceFilter) return false;
      if (!q) return true;
      return [a.title, a.body, a.actor, contextOf(a)].join(" ").toLowerCase().includes(q);
    });
  }, [allEntries, unreadsOnly, statusFilter, sourceFilter, searchQuery, contextByWorkspace]);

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
    if (!item.readAt && category(item) !== "Needs you") {
      void changeActivity("read", [item.id]);
    }
    if (item.service) openServiceEvent(item);
    else openTarget(item.workspaceId, item.tabId);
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

  const isSearchVisible = searchOpen || searchQuery.length > 0;
  const hasFilters = statusFilter !== "All" || sourceFilter !== "All" || searchQuery.trim().length > 0;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      role="region"
      aria-label={msg("Activity inbox")}
    >
      {allEntries.length > 0 && (
        <div className="inbox-toolbar shrink-0 border-b border-border/60 px-2 pt-0.5 pb-1.5">
          <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-1">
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
              <DropdownMenu modal={false}>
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
                  <span className="inbox-action-label">{msg(" selected")}</span>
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
                  className="h-6 px-1.5 text-2xs"
                  aria-label={msg("Clear")}
                  onClick={() => runBulk("clear")}
                >
                  <X className="size-3" />
                  <span className="inbox-action-label">{msg("Clear")}</span>
                </Button>
              </>
            ) : (
              <>
                <Hint label={msg("Unreads")}>
                  <Button
                    type="button"
                    variant={unreadsOnly ? "secondary" : "outline"}
                    size="xs"
                    className="h-6 gap-1 px-1.5 text-2xs"
                    aria-label={msg("Unreads")}
                    aria-pressed={unreadsOnly}
                    onClick={() => setUnreadsOnly((value) => !value)}
                  >
                    <MessageSquareDot className="size-3 shrink-0" />
                    <span className="inbox-action-label">{msg("Unreads")}</span>
                  </Button>
                </Hint>
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant={statusFilter === "All" && sourceFilter === "All" ? "outline" : "secondary"}
                      size="xs"
                      className="h-6 gap-0.5 px-1.5 text-2xs"
                      aria-label={msg("Filter activity")}
                    >
                      <ListFilter className="size-3" />
                      <ChevronDown className="size-3" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-40">
                    {activityStatuses.map((status) => (
                      <DropdownMenuItem
                        key={status}
                        onSelect={() => setStatusFilter(status)}
                      >
                        <span className="flex-1">{msg(status === "All" ? "All statuses" : status)}</span>
                        {statusFilter === status && <Check className="size-3.5" />}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    {activitySources.map((source) => (
                      <DropdownMenuItem key={source} onSelect={() => setSourceFilter(source)}>
                        <span className="flex-1">{source === "All" ? msg("All sources") : source === "Agents" ? msg("Agents") : source}</span>
                        {sourceFilter === source && <Check className="size-3.5" />}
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
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto pt-1.5 pr-4 pb-2 pl-1.5"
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
                  context={contextOf(entry)}
                  space={spaceOf(entry)}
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
        ) : query.isPending ? (
          <SkeletonRows label={msg("Loading activity…")} rows={6} icon detail className="px-4" />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground">
            <Inbox className="size-6 opacity-60" />
            <p className="font-medium text-foreground/80">
              {hasFilters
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
                  setStatusFilter("All");
                  setSourceFilter("All");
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
