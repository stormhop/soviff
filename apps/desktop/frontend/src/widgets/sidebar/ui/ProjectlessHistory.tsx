import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, MessageSquare, Plus, Search, X } from "lucide-react";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { chatStatus } from "../../../entities/session/model/chat-status";
import { isProjectless, openProjectless } from "../../../entities/session/model/projectless";
import type { Thread } from "../../../entities/session/model/types";
import { api } from "../../../shared/api/client";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { Hint } from "../../../shared/ui/Hint";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import { ProjectlessCreate } from "./ProjectlessCreate";
import { ProjectlessActions } from "./ProjectlessActions";
import { sidebarState, SidebarStatus, topChatState } from "./SidebarStatus";
import "./projectless-history.css";

const foldKey = "sidebar.projectless.collapsed";
type Hit = { id: string; evidence?: string };

function excerpt(text: string, query: string) {
  const word = query.split(/\s+/)[0];
  const index = text.toLowerCase().indexOf(word.toLowerCase());
  if (index < 0) return text;
  return (
    <>
      {index > 12 && "…"}
      {text.slice(Math.max(0, index - 12), index)}
      <mark>{text.slice(index, index + word.length)}</mark>
      {text.slice(index + word.length)}
    </>
  );
}

function ChatList({
  chats,
  selected,
  now,
  term,
  hits,
}: {
  chats: Thread[];
  selected?: string;
  now: number;
  term: string;
  hits: Map<string, string | undefined>;
}) {
  const language = useLanguage();
  const scroll = useRef<HTMLDivElement>(null);
  const { rows, clock, dates, yesterday } = useMemo(() => {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const week = new Date(today);
    week.setDate(today.getDate() - 6);
    const months = new Intl.DateTimeFormat(language, { month: "long", year: "numeric" });
    const clock = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", hour12: false });
    const dates = new Intl.DateTimeFormat(language, { day: "numeric", month: "short" });
    let prior = "";
    const rows = chats.map((chat) => {
      const date = new Date(chat.updatedAt);
      const group =
        date >= today
          ? msg("Today")
          : date >= yesterday
            ? msg("Yesterday")
            : date >= week
              ? msg("Last 7 days")
              : months.format(date);
      const header = prior === group ? "" : group;
      prior = group;
      return { chat, date, header };
    });
    return { rows, clock, dates, yesterday };
  }, [chats, now, language]);
  const large = rows.length > 40;
  const list = useVirtualizer({
    enabled: large,
    count: rows.length,
    getScrollElement: () => scroll.current,
    getItemKey: (index) => rows[index].chat.id,
    estimateSize: (index) => (rows[index].header ? 28 : 0) + (term && hits.get(rows[index].chat.id) ? 49 : 35),
    overscan: 6,
  });
  const selectedIndex = selected ? chats.findIndex((chat) => chat.id === selected) : -1;
  const revealed = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (selectedIndex < 0 || !scroll.current) {
      revealed.current = undefined;
      return;
    }
    if (revealed.current === selected) return;
    revealed.current = selected;
    if (large) list.scrollToIndex(selectedIndex, { align: "auto" });
    else scroll.current.querySelector("[data-current]")?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex, selected, large, list]);
  const render = ({ chat, header, date }: (typeof rows)[number]) => {
    const current = selected === chat.id;
    const status = sidebarState(chatStatus(chat), chat.unread);
    const evidence = term && hits.get(chat.id);
    return (
      <>
        {header && <h3>{header}</h3>}
        <div className="projectless-row" data-current={current || undefined}>
          <button type="button" aria-current={current ? "page" : undefined} onClick={() => openProjectless(chat.id)}>
            {status === "idle" ? <MessageSquare size={13} /> : <SidebarStatus state={status} />}
            <span className="min-w-0 flex-1">
              <span className="block truncate">{chatDisplayTitle(chat.title)}</span>
              {evidence && <small className="block truncate">{excerpt(evidence, term)}</small>}
            </span>
            <time dateTime={chat.updatedAt}>{date >= yesterday ? clock.format(date) : dates.format(date)}</time>
          </button>
          <ProjectlessActions thread={chat} />
        </div>
      </>
    );
  };
  return (
    <div className="projectless-list scrollbar-sleek" ref={scroll}>
      {large ? (
        <div className="relative" style={{ height: list.getTotalSize() }}>
          {list.getVirtualItems().map((item) => (
            <div
              key={item.key}
              data-index={item.index}
              ref={list.measureElement}
              className="projectless-entry absolute inset-x-0 top-0"
              style={{ transform: "translateY(" + item.start + "px)" }}
            >
              {render(rows[item.index])}
            </div>
          ))}
        </div>
      ) : (
        rows.map((row) => <div className="projectless-entry" key={row.chat.id}>{render(row)}</div>)
      )}
    </div>
  );
}

export function ProjectlessHistory({ threads, now }: { threads: Record<string, Thread>; now: number }) {
  const route = useRouterStore(underlyingRoute);
  const selected = route.screen === "projectless" ? route.threadId || "" : undefined;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(foldKey) === "true");
  const [search, setSearch] = useState<string>();
  const [query, setQuery] = useState("");
  const chats = useMemo(
    () =>
      Object.values(threads)
        .filter(isProjectless)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)),
    [threads],
  );
  const term = search?.trim() || "";
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(term), term ? 180 : 0);
    return () => clearTimeout(timer);
  }, [term]);
  const results = useQuery({
    queryKey: ["projectless-search", query, chats[0]?.updatedAt, chats.length],
    queryFn: ({ signal }) => api<Hit[]>("sessions/search", { action: "projectless", query }, signal),
    enabled: !collapsed && !!query && query === term,
    placeholderData: (previous, last) => (last?.queryKey[1] === query ? previous : undefined),
    gcTime: 0,
    retry: false,
  });
  const hits = useMemo(() => new Map(results.data?.map((hit) => [hit.id, hit.evidence])), [results.data]);
  const visible = useMemo(() => (term ? chats.filter((chat) => hits.has(chat.id)) : chats), [term, chats, hits]);
  const state = collapsed ? topChatState(chats) : "idle";
  const searching = !!term && (query !== term || results.isPending);
  const heading = msg("Without a project");
  function fold(next: boolean) {
    setCollapsed(next);
    localStorage.setItem(foldKey, String(next));
    if (next) setSearch(undefined);
  }
  function start() {
    fold(false);
    setSearch(undefined);
  }
  return (
    <section
      className="projectless"
      aria-label={heading}
      onKeyDown={(e) => {
        if (e.key === "Escape" && search !== undefined && !e.defaultPrevented && !e.nativeEvent.isComposing) {
          setSearch(undefined);
          e.stopPropagation();
        }
      }}
    >
      <header className="ws-heading">
        <h2 className="ws-heading-title">
          {chats.length || search !== undefined ? <button type="button" aria-expanded={!collapsed} onClick={() => fold(!collapsed)}>
            <ChevronRight size={13} />
            <span className="truncate">{heading}</span>
            {collapsed && state !== "idle" && <SidebarStatus state={state} />}
          </button> : <span className="px-2">{heading}</span>}
        </h2>
        {(chats.length > 0 || search !== undefined) && <Hint label={msg("Search chats")}>
          <button
            type="button"
            aria-label={msg("Search chats")}
            aria-pressed={search !== undefined}
            onClick={() => {
              fold(false);
              setSearch(search === undefined ? "" : undefined);
            }}
          >
            <Search size={14} />
          </button>
        </Hint>}
        <ProjectlessCreate side="right" onStart={start}>
          <button type="button" aria-label={msg("New chat without a project")}>
            <Plus size={16} />
          </button>
        </ProjectlessCreate>
      </header>
      {!collapsed && (
        <>
          {search !== undefined && (
            <div className="ws-filter-summary ws-list-search">
              <Search size={13} />
              <input
                autoFocus
                aria-label={msg("Search chats")}
                placeholder={msg("Search chats")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter" && !searching && visible[0]) openProjectless(visible[0].id);
                }}
              />
              <button type="button" aria-label={msg("Close search")} onClick={() => setSearch(undefined)}>
                <X size={13} />
              </button>
            </div>
          )}
          {searching ? (
            <SkeletonRows rows={2} icon />
          ) : term && results.isError ? (
            <button type="button" className="ws-nav-row" onClick={() => void results.refetch()}>
              {msg("Retry")}
            </button>
          ) : term && !visible.length ? (
            <p className="ws-space-empty">{msg("No results")}</p>
          ) : (
            <ChatList key={term} chats={visible} selected={selected} now={now} term={term} hits={hits} />
          )}
        </>
      )}
    </section>
  );
}
