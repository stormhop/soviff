import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  Mail,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { formatKeys } from "../../../../app/platform";
import { services, serviceIcons } from "../../../../features/spaces/connections";
import { activityStatuses } from "../../../../pages/activity/events";
import { type Activity } from "../../../../shared/api/activity";
import { msg } from "../../../../shared/i18n/use-translate";
import { Checkbox } from "../../../../shared/ui/checkbox";
import { Hint } from "../../../../shared/ui/Hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../../shared/ui/dropdown-menu";
import { pageSize, initialFilter, resetInbox, useInbox, type Filter } from "./model";
import { EventBrand } from "./EventParts";

export function Tool({
  label,
  children,
  disabled,
  run,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean;
  run: () => void;
}) {
  return (
    <Hint label={label}>
      <button type="button" className="inbox-tool" aria-label={label} disabled={disabled} onClick={run}>
        {children}
      </button>
    </Hint>
  );
}

const Jira = serviceIcons.Jira;
const sources = ["All", "Agents", ...services] as const;
function filterLabel(source: Filter["source"]) {
  return source === "All" ? msg("All sources") : source === "Agents" ? msg("Agents") : source;
}

export type MarkAction = "read" | "unread" | "clear";
export function InboxTools({
  wide,
  unread,
  waiting,
  selectable,
  picked,
  setPicked,
  onChange,
  busy,
}: {
  wide: boolean;
  unread?: number;
  waiting?: number;
  selectable: Activity[];
  picked: Activity[];
  setPicked: (items: Activity[]) => void;
  onChange: (action: MarkAction, items: Activity[]) => void;
  busy: boolean;
}) {
  const filter = useInbox((s) => s.filter);
  const { source, status, unreadsOnly, query } = filter;
  const [search, setSearch] = useState(false);
  const [term, setTerm] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  const active = source !== "All" || status !== "All";
  const selecting = picked.length > 0;
  const reading = selectable.filter((item) => item.readAt);
  const unseen = selectable.filter((item) => !item.readAt);
  const all = picked.length === selectable.length;
  const showSearch = wide || search || !!term;
  const change = (patch: Partial<Filter>) => resetInbox({ ...filter, ...patch });
  const closeSearch = () => {
    setTerm("");
    setSearch(false);
    if (query) change({ query: "" });
  };
  useEffect(() => setTerm(query), [query]);
  useEffect(() => {
    if (query === term) return;
    const token = window.setTimeout(() => resetInbox({ ...useInbox.getState().filter, query: term }), 150);
    return () => window.clearTimeout(token);
  }, [term, query]);
  useEffect(() => {
    function find(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.shiftKey ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.code !== "KeyF" ||
        document.querySelector('[role="dialog"], [role="alertdialog"], .settings-layout')
      )
        return;
      if (!wide && !(event.target as Element)?.closest?.(".ws-sidebar")) return;
      event.preventDefault();
      event.stopPropagation();
      setPicked([]);
      setSearch(true);
      const focus = () => {
        input.current?.focus();
        input.current?.select();
      };
      if (input.current) focus();
      else requestAnimationFrame(focus);
    }
    window.addEventListener("keydown", find, true);
    return () => window.removeEventListener("keydown", find, true);
  }, [wide, setPicked]);
  return (
    <>
      <div className="inbox-tabs">
        <button
          type="button"
          aria-pressed={!unreadsOnly && status !== "Needs you"}
          onClick={() => change({ status: "All", unreadsOnly: false })}
        >
          {msg("All")}
        </button>
        <button
          type="button"
          aria-pressed={unreadsOnly}
          onClick={() => change({ status: "All", unreadsOnly: true })}
        >
          {msg("New events")}
          {!!unread && <span className="inbox-count">{unread}</span>}
        </button>
        <button
          type="button"
          aria-pressed={status === "Needs you"}
          onClick={() => change({ status: "Needs you", unreadsOnly: false })}
        >
          {msg(wide ? "Waiting for you" : "Waiting")}
          {!!waiting && <span className="inbox-wait">{waiting}</span>}
        </button>
      </div>
      <div className="inbox-toolbar">
        <div className="inbox-pick-menu">
          <Checkbox
            aria-label={msg("Select rows")}
            disabled={busy || !selectable.length}
            checked={selecting ? all || "indeterminate" : false}
            onClick={() => setPicked(all ? [] : selectable)}
          />
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="inbox-select-by" disabled={busy} aria-label={msg("Select by")}>
                <ChevronDown />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {(
                [
                  ["All", selectable],
                  ["None", []],
                  ["Read", reading],
                  ["Unread", unseen],
                ] as const
              ).map(([key, items]) => (
                <DropdownMenuItem
                  key={key}
                  disabled={key === "None" ? !selecting : !items.length}
                  onSelect={() => setPicked([...items])}
                >
                  <span className="flex-1">{msg(key)}</span>
                  {key !== "None" && items.length}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {selecting ? (
          <>
            <span className="inbox-picked">
              {picked.length}
              <span>{msg(" selected")}</span>
            </span>
            <Tool
              label={msg("Mark as read")}
              disabled={busy || !picked.some((item) => !item.readAt)}
              run={() => onChange("read", picked)}
            >
              <Check />
            </Tool>
            <Tool
              label={msg("Mark as unread")}
              disabled={busy || !picked.some((item) => !!item.readAt)}
              run={() => onChange("unread", picked)}
            >
              <Mail />
            </Tool>
            <Tool label={msg("Clear")} disabled={busy} run={() => onChange("clear", picked)}>
              <Trash2 />
            </Tool>
            <Tool label={msg("Deselect all")} run={() => setPicked([])}>
              <X />
            </Tool>
          </>
        ) : (
          <>
            {(wide || !showSearch) && (
              <>
                {!wide && (
                  <button
                    className="inbox-filter inbox-jira"
                    type="button"
                    aria-pressed={source === "Jira"}
                    onClick={() => change({ source: source === "Jira" ? "All" : "Jira" })}
                  >
                    <Jira />
                    Jira
                  </button>
                )}
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={msg("Filter activity")}
                      className="inbox-filter"
                      data-filtered={active || undefined}
                    >
                      <ListFilter />
                      <span className="truncate">
                        {status !== "All" && status !== "Needs you"
                          ? msg(status)
                          : source !== "All" || wide
                            ? filterLabel(source)
                            : msg("Filters")}
                      </span>
                      <ChevronDown />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-40">
                    {sources.map((value) => {
                      const Brand = value !== "All" && value !== "Agents" ? serviceIcons[value] : null;
                      return (
                        <DropdownMenuItem key={value} onSelect={() => change({ source: value })}>
                          {Brand && <Brand className="size-3.5" />}
                          <span className="flex-1">{filterLabel(value)}</span>
                          {source === value && <Check />}
                        </DropdownMenuItem>
                      );
                    })}
                    <DropdownMenuSeparator />
                    {activityStatuses.map((value) => (
                      <DropdownMenuItem key={value} onSelect={() => change({ status: value, unreadsOnly: false })}>
                        <span className="flex-1">{msg(value === "All" ? "All statuses" : value)}</span>
                        {status === value && <Check />}
                      </DropdownMenuItem>
                    ))}
                    {active && (
                      <DropdownMenuItem onSelect={() => resetInbox(initialFilter)}>
                        {msg("Clear filters")}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
            {showSearch ? (
              <div className="inbox-search">
                <Search />
                <input
                  ref={input}
                  autoFocus={!wide}
                  aria-label={msg("Search activity")}
                  placeholder={msg("Search inbox")}
                  value={term}
                  onChange={(event) => setTerm(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      closeSearch();
                      input.current?.blur();
                    }
                  }}
                />
                {term || !wide ? (
                  <Tool label={msg("Clear search")} run={closeSearch}>
                    <X />
                  </Tool>
                ) : (
                  <kbd>{formatKeys(["mod", "F"])}</kbd>
                )}
              </div>
            ) : (
              <Tool label={msg("Search activity")} run={() => setSearch(true)}>
                <Search />
              </Tool>
            )}
          </>
        )}
      </div>
    </>
  );
}

export function Incoming({ count, head, page }: { count: number; head?: Activity; page?: number }) {
  return (
    <button
      className="inbox-arrival"
      type="button"
      onClick={() => resetInbox(initialFilter, head?.id, page)}
      aria-label={msg("Show new events ({{count}})", { count })}
    >
      <ArrowUp />
      {head && <EventBrand item={head} />}
      <span className="truncate">{head?.item || msg("New events")}</span>+{count}
    </button>
  );
}

export function InboxPager({
  wide,
  start,
  last,
  total,
  pages,
  busy,
  arrival,
  more,
  previous,
  go,
  top,
}: {
  wide: boolean;
  start: number;
  last: number;
  total: number;
  pages: number;
  busy: boolean;
  arrival?: ReactNode;
  more: () => void;
  previous: () => void;
  go: (page: number) => void;
  top: () => void;
}) {
  const end = Math.min(total, last * pageSize);
  const first = (start - 1) * pageSize + 1;
  return (
    <div className="inbox-pager">
      {arrival || (
        <span className="inbox-range">
          {(wide || start > 1) && end > 0 && first + "–"}
          {msg("{{end}} of {{total}}", { end, total })}
        </span>
      )}
      {wide ? (
        <>
          <Tool label={msg("First page")} disabled={busy || start <= 1} run={() => go(1)}>
            <ChevronFirst />
          </Tool>
          <Tool label={msg("Previous page")} disabled={busy || start <= 1} run={() => go(start - 1)}>
            <ChevronLeft />
          </Tool>
          <span>
            {start} / {pages}
          </span>
          <Tool label={msg("Next page")} disabled={busy || start >= pages} run={() => go(start + 1)}>
            <ChevronRight />
          </Tool>
          <Tool label={msg("Last page")} disabled={busy || start >= pages} run={() => go(pages)}>
            <ChevronLast />
          </Tool>
        </>
      ) : (
        <>
          {start > 1 && (
            <Tool label={msg("Show newer events")} disabled={busy} run={previous}>
              <ChevronLeft />
            </Tool>
          )}
          {end < total && (
            <button type="button" className="inbox-more" disabled={busy} onClick={more}>
              {msg("{{count}} more events", { count: Math.min(pageSize, total - end) })}
              <ChevronDown />
            </button>
          )}
          <Tool label={msg("Back to top")} disabled={busy} run={top}>
            <ArrowUp />
          </Tool>
        </>
      )}
    </div>
  );
}
