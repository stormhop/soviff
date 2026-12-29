import { create } from "zustand";
import { useInfiniteQuery, keepPreviousData, type InfiniteData } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { activityCopy, activityStatuses, category } from "../../../../pages/activity/events";
import { openServiceEvent } from "../../../../pages/activity/open-service-event";
import { openActivity, selectSidebarPanel } from "../../../../entities/ui-layout/model/sidebar-panel";
import {
  underlyingRoute,
  useRouterStore,
  type Route,
  type TaskSource,
} from "../../../../shared/router/hash-router";
import { openTarget, changeActivity, type Activity } from "../../../../shared/api/activity";
import { api } from "../../../../shared/api/client";
import { useLanguage } from "../../../../shared/i18n/language";

export const pageSize = 20;
export type Source = TaskSource | "Agents";
export type Filter = {
  sources: Source[];
  status: (typeof activityStatuses)[number];
  unreadsOnly: boolean;
  query: string;
};
type Page = {
  items: Activity[];
  total: number;
  unread: number;
  waiting: number;
  anchor: string;
  newCount: number;
  incoming?: Activity;
  incomingPage?: number;
};
type View = {
  filter: Filter;
  page: number;
  selected: string;
  anchor: string;
  generation: number;
  origin?: Route;
};
export const initialFilter: Filter = { sources: [], status: "All", unreadsOnly: false, query: "" };
export const useInbox = create<View>(() => ({
  filter: initialFilter,
  page: 1,
  selected: "",
  anchor: "",
  generation: 0,
}));

useRouterStore.subscribe((next, prev) => {
  if (underlyingRoute(prev).screen === "inbox" && underlyingRoute(next).screen !== "inbox") {
    useInbox.setState({ origin: undefined });
  }
});

export function resetInbox(filter = initialFilter, selected = "", page = 1) {
  useInbox.setState((s) => ({ filter, selected, page, anchor: "", generation: s.generation + 1 }));
}

export function expandInbox(selected: string, page: number) {
  const { route, navigate } = useRouterStore.getState();
  useInbox.setState({ selected, page, origin: route });
  selectSidebarPanel("workspaces");
  navigate({ screen: "inbox" });
}

export function leaveInbox(panel: boolean) {
  const { origin } = useInbox.getState();
  const router = useRouterStore.getState();
  if (router.route.screen === "inbox") {
    const back = origin || router.previousRoute;
    router.navigate(back.screen === "inbox" || back.screen === "settings" ? { screen: "workspaces" } : back);
  }
  if (panel) openActivity();
  else {
    selectSidebarPanel("workspaces");
    resetInbox();
  }
}

export function openInboxTab(tab: "unread" | "waiting") {
  resetInbox({ ...initialFilter, status: tab === "waiting" ? "Needs you" : "All", unreadsOnly: tab === "unread" });
  if (useRouterStore.getState().route.screen !== "inbox") openActivity();
}

export function launchActivity(item: Activity) {
  if (item.service) return openServiceEvent(item);
  if (!item.readAt && category(item) !== "Needs you") void changeActivity("read", [item]);
  openTarget(item.workspaceId, item.tabId);
}

export type Group = { item: Activity; count: number };
export function groupActivity(items: Activity[], expanded: Set<string>, picking: boolean): Group[] {
  const groups: Group[] = [];
  let previous: Group | undefined;
  for (const item of items) {
    const collapsible = !picking && item.kind === "completed" && item.threadId && item.readAt;
    if (
      collapsible &&
      previous &&
      previous.item.threadId === item.threadId &&
      previous.item.workspaceId === item.workspaceId &&
      Date.parse(previous.item.createdAt) - Date.parse(item.createdAt) <= 3600000
    ) {
      previous.count++;
      if (expanded.has(previous.item.id)) groups.push({ item, count: 1 });
    } else {
      const row = { item, count: 1 };
      groups.push(row);
      previous = collapsible ? row : undefined;
    }
  }
  return groups;
}

export function keptScrollTop(before: number, now: number, shift: number, clamped: boolean) {
  if (clamped) return before + shift;
  const moved = now - before;
  const alreadyAnchored = Math.abs(moved - shift) < Math.abs(moved);
  return alreadyAnchored ? now : now + shift;
}

export function useInboxPages(wide: boolean) {
  const language = useLanguage();
  const { filter, page, generation } = useInbox();
  const query = useInfiniteQuery<Page, Error, InfiniteData<Page, number>, readonly unknown[], number>({
    queryKey: ["activity", "pages", wide, generation, filter, page],
    initialPageParam: page,
    queryFn: async ({ pageParam, signal }) => {
      const anchor = useInbox.getState().anchor;
      const data = await api<Page>(
        "activity/page",
        { ...filter, page: pageParam, limit: pageSize, anchor },
        signal,
      );
      if (!signal.aborted && !anchor && data.anchor && useInbox.getState().generation === generation) {
        useInbox.setState({ anchor: data.anchor });
      }
      return data;
    },
    getNextPageParam: (last, _pages, index) => (!wide && index * pageSize < last.total ? index + 1 : undefined),
    getPreviousPageParam: (_first, _pages, index) => (!wide && index > 1 ? index - 1 : undefined),
    maxPages: wide ? 1 : 5,
    gcTime: 30000,
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const first = query.data?.pages[0];
  const start = query.data?.pageParams[0] ?? page;
  const last = query.data?.pageParams.at(-1) ?? page;
  const items = useMemo(
    () => query.data?.pages.flatMap((p) => p.items.map(activityCopy)) ?? [],
    [query.data, language],
  );
  const pages = Math.max(1, Math.ceil((first?.total ?? 0) / pageSize));
  useEffect(() => {
    if (first && !query.isPlaceholderData && start > pages) useInbox.setState({ page: pages, selected: "" });
  }, [first, query.isPlaceholderData, start, pages]);
  return { query, first, items, start, last, pages };
}
