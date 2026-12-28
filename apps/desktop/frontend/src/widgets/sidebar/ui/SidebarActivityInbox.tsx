import { useState, useCallback, useMemo, useRef, useEffect, useLayoutEffect } from "react";
import { CheckCheck, CircleCheck, Inbox, Layers, Maximize2, PanelLeft, X } from "lucide-react";
import { useVirtualizer, type Range } from "@tanstack/react-virtual";
import { toast } from "sonner";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useSpaces, projectSpaceId } from "../../../entities/space/model/spaces";
import { useActivitySummary, changeActivity, type Activity } from "../../../shared/api/activity";
import { useRouterStore } from "../../../shared/router/hash-router";
import { msg } from "../../../shared/i18n/use-translate";
import { EmptyState } from "../../../shared/ui/empty-state";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { Button } from "../../../shared/ui/button";
import { holdsPosition, measureVisible, withPinned } from "../../../shared/lib/virtual-list";
import { RailPage, RailPageHeader } from "../../../pages/rail-page/RailPage";
import { activityContext, category } from "../../../pages/activity/events";
import { EventDetails } from "./inbox/EventDetails";
import { EventRow } from "./inbox/EventRow";
import { Incoming, InboxTools, InboxPager, Tool, type MarkAction } from "./inbox/InboxTools";
import {
  expandInbox,
  groupActivity,
  launchActivity,
  leaveInbox,
  pageSize,
  resetInbox,
  useInbox,
  useInboxPages,
} from "./inbox/model";
import "./inbox/inbox.css";

function useEventContext() {
  const projects = useProjectsStore((s) => s.byId);
  const workspaces = useWorkspacesStore((s) => s.byId);
  const spaces = useSpaces();
  return useCallback(
    (item?: Activity) => {
      if (!item) return { context: "" };
      if (!item.workspaceId && item.threadId) return { context: msg("Without a project") };
      const w = workspaces[item.workspaceId];
      const project = w && projects[w.projectId];
      const context = item.service
        ? [item.service !== "Jira" && item.context, item.item].filter(Boolean).join(" ")
        : activityContext(project?.displayName, w?.displayName) || msg("Workspace");
      const spaceId = item.service ? item.spaceId : projectSpaceId(project, spaces);
      return { context, space: spaces.find((space) => space.id === spaceId) };
    },
    [projects, workspaces, spaces],
  );
}

function useActivityClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

async function editEvents(action: MarkAction, items: Activity[]) {
  const changed = items.filter(
    (item) =>
      category(item) !== "Needs you" && (action === "clear" || (action === "read" ? !item.readAt : !!item.readAt)),
  );
  if (!changed.length || !(await changeActivity(action, changed))) return;
  const text = action === "clear" ? "Removed from inbox" : "Read status changed";
  toast(msg(text) + " · " + changed.length, {
    id: "activity-change",
    duration: 5000,
    action: {
      label: msg("Undo"),
      onClick: async () => {
        if (action === "clear") {
          await changeActivity("restore", changed);
        } else await changeActivity(action === "read" ? "unread" : "read", changed);
      },
    },
  });
}

function ActivityInbox({ wide }: { wide: boolean }) {
  const { filter, page, selected, generation, anchor } = useInbox();
  const { query, items, first, start, last, pages } = useInboxPages(wide);
  const { data: summary } = useActivitySummary();
  const [pickedIds, setPickedIds] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [inspected, setInspected] = useState<Activity>();
  const [showDetail, setShowDetail] = useState(false);
  const [readBusy, setReadBusy] = useState(false);
  const lastPicked = useRef("");
  const now = useActivityClock();
  const contextOf = useEventContext();
  const selectable = useMemo(() => items.filter((item) => category(item) !== "Needs you"), [items]);
  const picked = useMemo(() => selectable.filter((item) => pickedIds.has(item.id)), [pickedIds, selectable]);
  const picking = picked.length > 0;
  const groups = useMemo(() => groupActivity(items, expanded, picking), [items, expanded, picking]);
  const selectedIndex = groups.findIndex((row) => row.item.id === selected);
  const index =
    selectedIndex >= 0
      ? selectedIndex
      : wide
        ? Math.max(
            0,
            groups.findIndex((row) => !row.item.readAt),
          )
        : -1;
  const active = groups[index]?.item;
  const detail = inspected || active;
  useEffect(() => {
    if (wide && active && !query.isPlaceholderData && selected !== active.id)
      useInbox.setState({ selected: active.id });
  }, [active, query.isPlaceholderData, selected, wide]);
  const blocked = query.isPlaceholderData || readBusy;
  const hasFilters = filter.source !== "All" || filter.status !== "All" || !!filter.query;
  const scroll = useRef<HTMLDivElement>(null);
  const positions = useRef<{ id: string; top: number } | undefined>(undefined);
  const keyOf = useCallback((i: number) => groups[i].item.id, [groups]);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = scroll.current;
    if (wide || !node) return;
    const update = () => setWidth(node.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [wide]);
  const sizes = useMemo(
    () => new Map(groups.map(({ item, count }) => [
      item.id, [width, item.createdAt, item.readAt, item.resolvedAt, count].join("/"),
    ])),
    [groups, width],
  );
  const [measured, setMeasured] = useState(new Map<string, string>());
  const pending = useMemo(() => groups.flatMap(({ item }, i) =>
    measured.get(item.id) === sizes.get(item.id) ? [] : [i]), [groups, measured, sizes]);
  const rangeExtractor = useCallback((range: Range) => withPinned(range, pending), [pending]);
  const list = useVirtualizer({
    count: groups.length,
    enabled: !wide,
    getScrollElement: () => scroll.current,
    getItemKey: keyOf,
    rangeExtractor,
    overscan: 5,
    estimateSize: (i) => (groups[i].item.kind === "completed" && groups[i].item.readAt ? 53 : 112),
    measureElement: measureVisible,
    useAnimationFrameWithResizeObserver: true,
  });
  list.shouldAdjustScrollPositionOnItemSizeChange = holdsPosition;
  const rows = list.getVirtualItems();
  useLayoutEffect(() => {
    if (wide || !width || !rows.length || !pending.length) return;
    for (const i of pending) {
      const node = list.elementsCache.get(keyOf(i));
      if (node instanceof HTMLElement) list.resizeItem(i, node.offsetHeight);
    }
    setMeasured(sizes);
  }, [wide, width, pending, list, keyOf, sizes, rows]);
  const moveTo = useCallback(
    (i: number) => {
      if (i < 0) return;
      if (!wide) list.scrollToIndex(i, { align: "auto" });
      else
        scroll.current
          ?.querySelectorAll<HTMLElement>("[data-activity-inbox-key]")
          [i]?.scrollIntoView({ block: "nearest" });
    },
    [wide, list],
  );
  const location = page + "-" + generation;
  const revealed = useRef("");
  useLayoutEffect(() => {
    if (query.isPlaceholderData || !first || revealed.current === location) return;
    revealed.current = location;
    if (scroll.current) scroll.current.scrollTop = 0;
    if (selectedIndex >= 0) moveTo(selectedIndex);
  }, [first, location, selectedIndex, query.isPlaceholderData, moveTo]);
  useLayoutEffect(() => {
    const saved = positions.current;
    if (!saved || query.isFetching) return;
    positions.current = undefined;
    const i = groups.findIndex((g) => g.item.id === saved.id);
    if (i < 0) {
      if (scroll.current) scroll.current.scrollTop = 0;
      return;
    }
    const offset = list.getOffsetForIndex(i, "start");
    if (offset) list.scrollToOffset(offset[0] - saved.top);
  }, [groups, query.isFetching, list]);
  function append(previous: boolean) {
    if (query.isFetching) return;
    const node = scroll.current;
    const visible = list.getVirtualItems().find((item) => item.end > (node?.scrollTop ?? 0));
    if (visible && node)
      positions.current = { id: groups[visible.index].item.id, top: visible.start - node.scrollTop };
    if (previous) void query.fetchPreviousPage();
    else void query.fetchNextPage();
  }
  const setPicked = useCallback((entries: Activity[]) => {
    setPickedIds(new Set(entries.map((item) => item.id)));
    lastPicked.current = "";
  }, []);
  useEffect(() => {
    setPicked([]);
    setExpanded(new Set());
    setInspected(undefined);
    setShowDetail(false);
  }, [location, setPicked]);
  const onTogglePick = useCallback(
    (id: string, range: boolean) => {
      const from = selectable.findIndex((e) => e.id === lastPicked.current);
      const to = selectable.findIndex((e) => e.id === id);
      if (to < 0) return;
      lastPicked.current = id;
      setPickedIds((prev) => {
        const next = new Set(prev);
        if (range && from >= 0)
          for (const entry of selectable.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(entry.id);
        else if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [selectable],
  );
  const onFold = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const onChange = useCallback(
    (action: MarkAction, entries: Activity[]) => {
      if (blocked) return;
      setPicked([]);
      if (inspected && entries.some((e) => e.id === inspected.id)) setInspected(undefined);
      void editEvents(action, entries);
    },
    [blocked, setPicked, inspected],
  );
  const toggle = useCallback((item: Activity) => onChange(item.readAt ? "unread" : "read", [item]), [onChange]);
  const clear = useCallback(
    (id: string) => {
      const item = inspected?.id === id ? inspected : items.find((e) => e.id === id);
      if (item) onChange("clear", [item]);
    },
    [inspected, items, onChange],
  );
  const open = useCallback(
    (item: Activity) => {
      if (blocked) return;
      if (picking) {
        onTogglePick(item.id, false);
        return;
      }
      useInbox.setState({ selected: item.id });
      setInspected(undefined);
      if (wide) setShowDetail(true);
      else launchActivity(item);
    },
    [blocked, picking, onTogglePick, wide],
  );
  const move = useCallback(
    (step: number) => {
      const to = index + step;
      const entry = groups[to];
      if (entry) {
        open(entry.item);
        moveTo(to);
      }
    },
    [index, groups, open, moveTo],
  );
  function go(target: number) {
    useInbox.setState({ page: target, selected: "" });
  }
  function expand() {
    const visible = list.getVirtualItems().find((v) => v.end > (scroll.current?.scrollTop ?? 0));
    const selectedVisible =
      active &&
      list
        .getVirtualItems()
        .some(
          (row) =>
            row.index === index &&
            row.end > (scroll.current?.scrollTop ?? 0) &&
            row.start < (scroll.current?.scrollTop ?? 0) + (scroll.current?.clientHeight ?? 0),
        );
    const item = selectedVisible ? active : visible && groups[visible.index]?.item;
    const pos = item ? items.findIndex((e) => e.id === item.id) : 0;
    expandInbox(
      selectedVisible || start > 1 || pos > 0 ? (item?.id ?? "") : "",
      start + Math.floor(Math.max(0, pos) / pageSize),
    );
  }
  const back = useCallback(() => {
    if (inspected) setInspected(undefined);
    else setShowDetail(false);
  }, [inspected]);
  useEffect(() => {
    if (!wide || blocked) return;
    function keys(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        e.isComposing ||
        useRouterStore.getState().route.screen !== "inbox" ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') ||
        (e.target as Element)?.closest?.("input,textarea,select,[contenteditable=true],.ws-sidebar")
      )
        return;
      const target = e.target instanceof Element ? e.target : null;
      const focused = target?.closest<HTMLElement>("[data-activity-inbox-key]")?.dataset.activityInboxKey;
      const focusedIndex = focused ? groups.findIndex((g) => g.item.id === focused) : -1;
      const current = groups[focusedIndex]?.item ?? detail;
      if (e.key === "Escape") {
        if (picking) setPicked([]);
        else if (inspected || (showDetail && document.querySelector(".inbox-detail-back")?.getClientRects().length))
          back();
        else leaveInbox(false);
      } else if (picking || !current) return;
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        if (inspected && focusedIndex === -1) return;
        if (e.target instanceof HTMLElement) e.target.blur();
        const step = e.key === "ArrowUp" ? -1 : 1;
        if (focusedIndex === -1) move(step);
        else if (groups[focusedIndex + step]) {
          open(groups[focusedIndex + step].item);
          moveTo(focusedIndex + step);
        }
      } else if (e.key === "Enter" && !target?.closest("button")) launchActivity(current);
      else if (e.code === "KeyM" && category(current) !== "Needs you") toggle(current);
      else return;
      e.preventDefault();
      e.stopPropagation();
    }
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [wide, blocked, picking, detail, move, toggle, inspected, showDetail, back, setPicked, open, groups, moveTo]);
  const readAll = async () => {
    setReadBusy(true);
    try {
      await changeActivity("read-all", [], anchor);
    } finally {
      setReadBusy(false);
    }
  };
  const disableRead = blocked || !first || !summary?.unread || summary.unread <= summary.waiting.length;
  const arrival = first?.newCount ? (
    <Incoming count={first.newCount} head={first.incoming} page={first.incomingPage} />
  ) : null;
  const title = msg("Activity inbox");
  const renderRow = ({ item, count }: (typeof groups)[number]) => (
    <EventRow
      key={item.id}
      item={item}
      {...contextOf(item)}
      now={now}
      wide={wide}
      selected={item.id === active?.id}
      picked={pickedIds.has(item.id)}
      picking={picking}
      groupCount={count}
      expanded={expanded.has(item.id)}
      onOpen={open}
      onTogglePick={onTogglePick}
      onClear={clear}
      onToggleRead={toggle}
      onFold={onFold}
    />
  );
  const feed = (
    <section className="inbox-feed" aria-label={title} role="region" data-wide={wide || undefined}>
      <InboxTools
        wide={wide}
        unread={first?.unread}
        waiting={first?.waiting}
        selectable={selectable}
        picked={picked}
        setPicked={setPicked}
        onChange={onChange}
        busy={blocked}
      />
      {query.isError && (
        <div role="alert" className="inbox-error">
          <span>{String(query.error)}</span>
          <Button size="xs" variant="outline" onClick={() => void query.refetch()}>
            {msg("Retry")}
          </Button>
        </div>
      )}
      <div
        className="inbox-scroll scrollbar-sleek"
        ref={scroll}
        aria-busy={query.isFetching}
        inert={blocked}
        data-stale={query.isPlaceholderData || undefined}
      >
        {query.isPending ? (
          <SkeletonRows label={msg("Loading activity…")} rows={6} icon detail className="px-4" />
        ) : !groups.length && !query.isError ? (
          <EmptyState
            size="panel"
            icon={filter.unreadsOnly ? CircleCheck : Inbox}
            title={msg(
              hasFilters
                ? "No matching activity"
                : filter.unreadsOnly
                  ? "You’re all caught up"
                  : "No activity yet.",
            )}
            action={hasFilters || filter.unreadsOnly ? msg("Show all events") : undefined}
            onAction={() => resetInbox()}
          />
        ) : (
          <div
            role="list"
            aria-label={msg("Activity")}
            className="inbox-list"
            style={wide ? undefined : { height: list.getTotalSize() }}
          >
            {wide
              ? groups.map(renderRow)
              : rows.map((row) => (
                  <div
                    key={row.key}
                    className="inbox-virtual-row"
                    data-index={row.index}
                    ref={list.measureElement}
                    style={{ transform: "translateY(" + row.start + "px)" }}
                  >
                    {renderRow(groups[row.index])}
                  </div>
                ))}
          </div>
        )}
      </div>
      {first && (
        <InboxPager
          wide={wide}
          start={start}
          last={last}
          total={first.total}
          pages={pages}
          busy={blocked || query.isFetching}
          arrival={!wide && arrival}
          more={() => append(false)}
          previous={() => append(true)}
          go={go}
          top={() => {
            if (start > 1) resetInbox(filter);
            else list.scrollToOffset(0);
          }}
        />
      )}
    </section>
  );
  if (!wide)
    return (
      <>
        <header className="ws-heading inbox-heading">
          <span className="ws-heading-title">{title}</span>
          <Tool label={msg("Mark all read")} disabled={disableRead} run={readAll}>
            <CheckCheck />
          </Tool>
          <Tool label={msg("Expand inbox")} disabled={blocked} run={expand}>
            <Maximize2 />
          </Tool>
          <Tool label={msg("Close")} run={() => leaveInbox(false)}>
            <X />
          </Tool>
        </header>
        {feed}
      </>
    );
  return (
    <RailPage className="inbox-screen">
      <RailPageHeader
        title={title}
        scope={
          arrival || (
            <span className="inbox-scope">
              <Layers />
              {msg("All spaces")}
            </span>
          )
        }
      >
        <Button
          variant="outline"
          size="toolbar"
          aria-label={msg("Mark all read")}
          disabled={disableRead}
          onClick={readAll}
        >
          <CheckCheck />
          <span className="inbox-read-all">{msg("Read all events")}</span>
        </Button>
        <Tool
          label={msg("Collapse to sidebar")}
          run={() => {
            useInbox.setState({ selected: active?.id ?? "" });
            leaveInbox(true);
          }}
        >
          <PanelLeft />
        </Tool>
        <Tool label={msg("Close")} run={() => leaveInbox(false)}>
          <X />
        </Tool>
      </RailPageHeader>
      <div className="inbox-split" data-detail={(showDetail && !!detail) || undefined}>
        {feed}
        <div className="inbox-preview" inert={blocked}>
          <EventDetails
            item={detail}
            {...contextOf(detail)}
            inspecting={!!inspected}
            canPrev={!inspected && index > 0}
            canNext={!inspected && index + 1 < groups.length}
            onMove={move}
            onLaunch={launchActivity}
            onRelated={(item) => {
              const i = groups.findIndex((row) => row.item.id === item.id);
              if (i >= 0) {
                open(groups[i].item);
                moveTo(i);
              } else setInspected(item);
            }}
            onClear={clear}
            onToggleRead={toggle}
            onBack={back}
          />
        </div>
      </div>
    </RailPage>
  );
}

export function SidebarActivityInbox() {
  return <ActivityInbox wide={false} />;
}
export function InboxPage() {
  return <ActivityInbox wide />;
}
