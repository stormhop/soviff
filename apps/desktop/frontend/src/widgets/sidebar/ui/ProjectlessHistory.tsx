import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { chatStatus } from "../../../entities/session/model/chat-status";
import { isProjectless, openProjectless } from "../../../entities/session/model/projectless";
import type { Thread } from "../../../entities/session/model/types";
import { api } from "../../../shared/api/client";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { ProjectlessActions } from "./ProjectlessActions";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import "./projectless-history.css";
import { sidebarState, SidebarStatus } from "./SidebarStatus";


type Hit = { id: string; evidence?: string };
export type ProjectlessSidebarItem = { chat: Thread; header: string; date: Date; evidence?: string };
export type ProjectlessSidebarData = {
  search: string | undefined;
  setSearch: (value: string | undefined) => void;
  term: string;
  searching: boolean;
  error: boolean;
  items: ProjectlessSidebarItem[];
  count: number;
  retry: () => void;
};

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

export function useProjectlessSidebarData(threads: Record<string, Thread>, now: number): ProjectlessSidebarData {
  const language = useLanguage();
  const [search, setSearch] = useState<string>();
  const [query, setQuery] = useState("");
  const term = search?.trim() || "";
  const chats = useMemo(
    () => Object.values(threads).filter(isProjectless).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)),
    [threads],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(term), term ? 180 : 0);
    return () => clearTimeout(timer);
  }, [term]);
  const results = useQuery({
    queryKey: ["projectless-search", query, chats[0]?.updatedAt, chats.length],
    queryFn: ({ signal }) => api<Hit[]>("sessions/search", { action: "projectless", query }, signal),
    enabled: !!query && query === term,
    placeholderData: (previous, last) => last?.queryKey[1] === query ? previous : undefined,
    gcTime: 0,
    retry: false,
  });
  const hits = useMemo(() => new Map(results.data?.map(hit => [hit.id, hit.evidence])), [results.data]);
  const visible = useMemo(() => (term ? chats.filter((chat) => hits.has(chat.id)) : chats), [term, chats, hits]);
  const items = useMemo(() => {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const week = new Date(today);
    week.setDate(today.getDate() - 6);
    const months = new Intl.DateTimeFormat(language, { month: "long", year: "numeric" });
    let prior = "";
    return visible.map((chat) => {
      const date = new Date(chat.updatedAt);
      const header = date >= today ? msg("Today") : date >= yesterday ? msg("Yesterday") : date >= week ? msg("Last 7 days") : months.format(date);
      const next = prior === header ? "" : header;
      prior = header;
      return { chat, date, header: next, evidence: term ? hits.get(chat.id) : undefined };
    });
  }, [visible, now, language, term, hits]);
  return {
    search, setSearch, term, items, count: chats.length,
    searching: !!term && (query !== term || results.isPending),
    error: !!term && results.isError,
    retry: () => void results.refetch(),
  };
}

export function ProjectlessSearch({ data }: { data: ProjectlessSidebarData }) {
  const close = () => data.setSearch(undefined);
  return (
    <div className="ws-filter-summary ws-list-search">
      <Search size={13} />
      <input
        autoFocus
        aria-label={msg("Search chats")}
        placeholder={msg("Search chats")}
        value={data.search}
        onChange={event => data.setSearch(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            close();
          } else if (event.key === "Enter" && !data.searching && data.items[0]) {
            openProjectless(data.items[0].chat.id);
          }
        }}
      />
      <button type="button" aria-label={msg("Close search")} onClick={close}><X size={13} /></button>
    </div>
  );
}

export function ProjectlessEmpty({ data }: { data: ProjectlessSidebarData }) {
  if (data.searching) return <SkeletonRows rows={2} icon />;
  if (data.error) return <button className="ws-list-more" onClick={data.retry}>{msg("Retry")}</button>;
  return <p className="ws-list-empty">{msg(data.term ? "No results" : "No chats without a project yet")}</p>;
}

export function ProjectlessSidebarRow({ item, selected, now, term }: {
  item: ProjectlessSidebarItem;
  selected: boolean;
  now: number;
  term: string;
}) {
  const { chat, date, header, evidence } = item;
  const status = sidebarState(chatStatus(chat), chat.unread);
  const yesterday = new Date(now);
  yesterday.setHours(0, 0, 0, 0);
  yesterday.setDate(yesterday.getDate() - 1);
  const language = useLanguage();
  const clock = useMemo(() => new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", hour12: false }), [language]);
  const dates = useMemo(() => new Intl.DateTimeFormat(language, { day: "numeric", month: "short" }), [language]);
  return (
    <>
      {header && <h3 className="projectless-date">{header}</h3>}
      <div className="projectless-row" data-current={selected || undefined}>
        <button type="button" aria-current={selected ? "page" : undefined} onClick={() => openProjectless(chat.id)}>
          <AgentIcon agent={chat.provider} className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{chatDisplayTitle(chat.title)}</span>
            {evidence && <small className="block truncate">{excerpt(evidence, term)}</small>}
          </span>
          {status === "idle" ? <time dateTime={chat.updatedAt}>{date >= yesterday ? clock.format(date) : dates.format(date)}</time> :
            <span className="ws-chat-trailing"><SidebarStatus state={status} /></span>}
        </button>
        <ProjectlessActions thread={chat} />
      </div>
    </>
  );
}
