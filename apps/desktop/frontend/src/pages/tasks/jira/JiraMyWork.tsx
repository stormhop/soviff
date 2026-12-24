import { Bone } from "../../../shared/ui/skeleton";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus, Search, Star, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { ToggleGroup, ToggleGroupItem } from "../../../shared/ui/toggle-group";
import { TaskEmpty } from "../TaskEmpty";
import { jiraApi } from "./api";
import { errorText } from "./issue-data";
import { JiraProgress } from "./JiraLoading";
import { loadJiraState, saveJiraState } from "./helpers";
import { useIssuePicker, type WorkEntry } from "./JiraWorkDialog";
import { addDays, formatDay, formatDuration, formatWeekday, isoDate, isWeekend, weekDates, weekStart } from "./time";
import type { JiraChatTime, JiraIssueRef } from "./types";

export function useWorkWeek(siteId: string, start: string, enabled = true) {
  return useQuery({
    queryKey: ["jira-worklogs", siteId, start],
    enabled: enabled && !!siteId,
    staleTime: 60_000,
    queryFn: ({ signal }) => jiraApi.worklogs(siteId, start, addDays(start, 6), signal),
  });
}

const roundTime = (seconds: number) => Math.max(300, Math.round(seconds / 300) * 300);
const suggestionId = (item: Pick<JiraChatTime, "key" | "date">) => item.key + "@" + item.date;

export function JiraMyWork({ siteId, onEntry }: { siteId: string; onEntry: (entry: WorkEntry) => void }) {
  const today = isoDate(new Date());
  const [start, setStart] = useState(() => weekStart(today));
  const [scope, setScope] = useState("recent");
  const [query, setQuery] = useState("");
  const [favourites, setFavourites] = useState<JiraIssueRef[]>(() => loadJiraState("favourites", siteId, []));
  const [dismissed, setDismissed] = useState<string[]>(() => loadJiraState("dismissed", siteId, []));
  const [over, setOver] = useState("");
  const dragged = useRef<JiraIssueRef | null>(null);
  const dates = weekDates(start);
  const week = useWorkWeek(siteId, start);
  const chatTime = useQuery({
    queryKey: ["jira-chat-time", start],
    staleTime: 60_000,
    queryFn: ({ signal }) => jiraApi.chatTime(start, addDays(start, 6), signal),
  });
  const picker = useIssuePicker(siteId, query, scope === "assigned" ? "assigned" : "recent", scope !== "favourites" || !!query.trim());
  const worklogs = week.data?.worklogs ?? [];
  const norm = (week.data?.hoursPerDay ?? 8) * 3600;
  const total = worklogs.reduce((sum, entry) => sum + entry.seconds, 0);
  const suggestions = !week.data ? [] : (chatTime.data ?? []).filter((item) =>
    (!item.siteId || item.siteId === siteId) && item.seconds >= 150 && !dismissed.includes(suggestionId(item)) &&
    !worklogs.some((entry) => entry.key === item.key && entry.date === item.date));
  const rows = query.trim() || scope !== "favourites" ? picker.data ?? [] : favourites;
  const searching = scope !== "favourites" || !!query.trim();
  const listLoading = searching && !rows.length && !picker.error && (picker.isFetching || picker.stale);
  const listStale = searching && picker.stale && rows.length > 0;
  const defaultDate = dates.includes(today) ? today : start;

  function dismiss(item: JiraChatTime) {
    const next = [...dismissed, suggestionId(item)].slice(-300);
    setDismissed(next);
    saveJiraState("dismissed", siteId, next);
  }
  function toggleFavourite(issue: JiraIssueRef) {
    const next = favourites.some((item) => item.key === issue.key)
      ? favourites.filter((item) => item.key !== issue.key)
      : [...favourites, { key: issue.key, title: issue.title, type: issue.type }];
    setFavourites(next);
    saveJiraState("favourites", siteId, next);
  }

  return (
    <div className="jira-work">
      <div className="relative flex min-w-0 flex-1 flex-col" aria-busy={week.isFetching || undefined}>
        <JiraProgress active={week.isFetching} />
        <div className="jira-work-bar">
          <Button variant="outline" size="icon-toolbar" aria-label={msg("Previous week")} onClick={() => setStart(addDays(start, -7))}><ChevronLeft /></Button>
          <Button variant="outline" size="toolbar" onClick={() => setStart(weekStart(today))}>{msg("Today")}</Button>
          <Button variant="outline" size="icon-toolbar" aria-label={msg("Next week")} onClick={() => setStart(addDays(start, 7))}><ChevronRight /></Button>
          <b className="ml-1 font-semibold tabular-nums">{formatDay(start)} – {formatDay(dates[6])}</b>
          {week.data && <span className="text-muted-foreground tabular-nums">{msg("{{shown}} of {{total}}", { shown: formatDuration(total), total: formatDuration(norm * 5) })}</span>}
          <span className="flex-1" />
          <Button variant="outline" size="toolbar" onClick={() => onEntry({ date: defaultDate })}><Plus />{msg("Log time")}</Button>
        </div>
        {week.error && !week.data ? (
          <TaskEmpty kind="error" title={msg("Could not load logged time")} description={errorText(week.error)} action={msg("Retry")} onAction={() => void week.refetch()} />
        ) : (
          <div className="jira-week scrollbar-sleek scrollbar-sleek-persistent">
            <div className="jira-week-grid">
              {dates.map((date) => {
                const entries = worklogs.filter((entry) => entry.date === date);
                const logged = entries.reduce((sum, entry) => sum + entry.seconds, 0);
                const off = isWeekend(date);
                return (
                  <section
                    key={date}
                    className="jira-day"
                    data-date={date}
                    data-today={date === today || undefined}
                    data-off={off || undefined}
                    data-over={over === date || undefined}
                    aria-label={formatWeekday(date) + " " + formatDay(date)}
                    onDragEnter={(event) => { if (dragged.current) event.preventDefault(); }}
                    onDragOver={(event) => {
                      if (!dragged.current) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "copy";
                      setOver(date);
                    }}
                    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(""); }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const issue = dragged.current;
                      setOver("");
                      if (issue) onEntry({ key: issue.key, title: issue.title, date });
                    }}
                  >
                    <header>
                      <span><b>{formatWeekday(date)}</b> <span className="text-muted-foreground">{formatDay(date)}</span></span>
                      <small>{!week.data ? "\u00a0" : off ? formatDuration(logged) : msg("{{shown}} of {{total}}", { shown: formatDuration(logged), total: formatDuration(norm) })}</small>
                      <span className="jira-meter" aria-hidden="true"><i data-tone="spent" style={{ width: Math.min(100, (logged / norm) * 100) + "%" }} /></span>
                    </header>
                    {!week.data && !off && Array.from({ length: 1 + (dates.indexOf(date) % 2) }, (_, index) => (
                      <div key={index} className="jira-entry loading-cue" aria-hidden="true"><Bone className="h-3 w-full" /><Bone className="h-3 w-3/5" /><Bone className="mt-1 h-2.5 w-2/5" /></div>
                    ))}
                    {entries.map((entry) => (
                      <button key={entry.id} type="button" className="jira-entry" onClick={() => onEntry(entry)}>
                        <span className="line-clamp-2 font-medium">{entry.title}</span>
                        {entry.comment && <span className="truncate text-xs text-(--workspace-sub)">{entry.comment}</span>}
                        <span className="flex flex-wrap justify-between gap-x-2 text-xs"><span className="text-muted-foreground">{entry.key}</span><b className="shrink-0 font-semibold tabular-nums">{formatDuration(entry.seconds)}</b></span>
                      </button>
                    ))}
                    {suggestions.filter((item) => item.date === date).map((item) => (
                      <div key={suggestionId(item)} className="jira-entry" data-suggested="" role="group" aria-label={msg("Suggested from chats: {{key}}", { key: item.key })}>
                        <span className="text-xs text-muted-foreground">{msg("From time in chats")}</span>
                        <span className="line-clamp-2 font-medium">{item.title}</span>
                        <span className="flex flex-wrap items-center gap-1 text-xs">
                          <span className="flex-1 whitespace-nowrap tabular-nums">{formatDuration(roundTime(item.seconds))}</span>
                          <Button variant="ghost-muted" size="icon-xs" aria-label={msg("Hide suggestion")} onClick={() => dismiss(item)}><X /></Button>
                          <Button variant="outline" size="xs" onClick={() => onEntry({ key: item.key, title: item.title, date, seconds: roundTime(item.seconds) })}>{msg("Add")}</Button>
                        </span>
                      </div>
                    ))}
                    <Button variant="ghost-muted" size="xs" className="jira-day-add" aria-label={msg("Log time on {{date}}", { date: formatDay(date) })} onClick={() => onEntry({ date })}><Plus />{msg("Log time")}</Button>
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <aside className="jira-work-issues" aria-label={msg("Issues")}>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input density="compact" inset="leadingIcon" value={query} placeholder={msg("Search issues")} aria-label={msg("Search issues")} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <ToggleGroup type="single" variant="outline" size="toolbar-compact" className="w-full [&>*]:flex-auto" value={scope} aria-label={msg("Issue list")} onValueChange={(value) => value && setScope(value)}>
          <ToggleGroupItem value="recent">{msg("Recent")}</ToggleGroupItem>
          <ToggleGroupItem value="assigned">{msg("Mine")}</ToggleGroupItem>
          <ToggleGroupItem value="favourites">{msg("Favourites")}</ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">{msg("Drag an issue to a day or click it")}</p>
        <div className="scrollbar-sleek -mr-3 grid min-h-0 content-start gap-1.5 overflow-y-auto pr-3" data-stale={listStale || undefined}>
          {rows.map((issue) => {
            const starred = favourites.some((item) => item.key === issue.key);
            return (
              <div
                key={issue.key}
                className="jira-work-issue group"
                draggable
                onDragStart={(event) => {
                  dragged.current = issue;
                  event.dataTransfer.setData("text/plain", issue.key);
                  event.dataTransfer.effectAllowed = "copy";
                }}
                onDragEnd={() => { dragged.current = null; setOver(""); }}
              >
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onEntry({ key: issue.key, title: issue.title, date: defaultDate })}>
                  <span className="block truncate">{issue.title}</span>
                  <small className="text-xs text-muted-foreground">{issue.key}</small>
                </button>
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  className={cn(!starred && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100")}
                  aria-pressed={starred}
                  aria-label={starred ? msg("Remove {{key}} from favourites", { key: issue.key }) : msg("Add {{key}} to favourites", { key: issue.key })}
                  onClick={() => toggleFavourite(issue)}
                >
                  <Star className={cn(starred && "fill-current")} />
                </Button>
              </div>
            );
          })}
          {listLoading && Array.from({ length: 6 }, (_, index) => <div key={index} className="jira-work-issue loading-cue"><span className="grid flex-1 gap-1.5"><Bone className="h-3 w-4/5" /><Bone className="h-2.5 w-16" /></span></div>)}
          {!rows.length && !listLoading && (
            <p className="py-4 text-center text-xs text-muted-foreground">
              {scope === "favourites" && !query.trim() ? msg("Star issues to keep them here")
                : picker.error ? errorText(picker.error) : msg("No matching Jira issues")}
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
