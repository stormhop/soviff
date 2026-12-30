import { Bone } from "../../../shared/ui/skeleton";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { TaskEmpty } from "../TaskEmpty";
import { jiraApi } from "./api";
import { errorText } from "./issue-data";
import { JiraProgress } from "./JiraLoading";
import { loadJiraState, saveJiraState } from "./helpers";
import type { WorkEntry } from "./JiraWorkDialog";
import { formatDay, formatDuration, formatWeekday, isWeekend, weekDates } from "./time";
import { addDays, isoDate, weekStart } from "../../../shared/lib/calendar";
import type { JiraChatTime } from "./types";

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
  const [dismissed, setDismissed] = useState<string[]>(() => loadJiraState("dismissed", siteId, []));
  const dates = weekDates(start);
  const week = useWorkWeek(siteId, start);
  const chatTime = useQuery({
    queryKey: ["jira-chat-time", start],
    staleTime: 60_000,
    queryFn: ({ signal }) => jiraApi.chatTime(start, addDays(start, 6), signal),
  });
  const worklogs = week.data?.worklogs ?? [];
  const norm = (week.data?.hoursPerDay ?? 8) * 3600;
  const total = worklogs.reduce((sum, entry) => sum + entry.seconds, 0);
  const suggestions = !week.data ? [] : (chatTime.data ?? []).filter((item) =>
    (!item.siteId || item.siteId === siteId) && item.seconds >= 150 && !dismissed.includes(suggestionId(item)) &&
    !worklogs.some((entry) => entry.key === item.key && entry.date === item.date));
  const defaultDate = dates.includes(today) ? today : start;

  function dismiss(item: JiraChatTime) {
    const next = [...dismissed, suggestionId(item)].slice(-300);
    setDismissed(next);
    saveJiraState("dismissed", siteId, next);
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
          <div className="jira-week scrollbar-sleek" inert={!!week.data && week.isFetching} data-stale={!!week.data && week.isFetching || undefined}>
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
                    aria-label={formatWeekday(date) + " " + formatDay(date)}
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
    </div>
  );
}
