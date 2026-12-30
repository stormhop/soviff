import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { DatePicker } from "../../../shared/ui/date-picker";
import { Field, FieldLabel } from "../../../shared/ui/field";
import { Input, Textarea } from "../../../shared/ui/input";
import { jiraApi } from "./api";
import { dropWorklog, refreshWorklogs } from "./issue-data";
import { IssueTypeIcon } from "./JiraBits";
import { BusyIcon, JiraProgress } from "./JiraLoading";
import { formatDay, formatDuration, parseDuration, workDates, isWeekend } from "./time";
import { isoDate, weekStart, addDays } from "../../../shared/lib/calendar";
import type { JiraIssueRef, JiraWorklog, JiraWorklogChange } from "./types";

export type WorkEntry = Partial<Pick<JiraWorklog, "id" | "started" | "comment" | "seconds" | "date">> & { key?: string; title?: string };

const presets = [900, 1800, 3600, 7200, 14400, 28800];

function useIssuePicker(siteId: string, query: string, enabled: boolean) {
  const [settled, setSettled] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const found = useQuery({
    queryKey: ["jira-pick", siteId, settled],
    enabled,
    staleTime: 30_000,
    queryFn: ({ signal }) => jiraApi.pick(siteId, settled, signal),
    placeholderData: (previous, old) => (old?.queryKey[1] === siteId ? previous : undefined),
  });
  return { ...found, stale: enabled && (found.isPlaceholderData || settled !== query.trim()) };
}

function IssuePicker({ siteId, value, invalid, onPick }: {
  siteId: string;
  value?: JiraIssueRef;
  invalid: boolean;
  onPick: (issue?: JiraIssueRef) => void;
}) {
  const label = value ? value.key + " · " + value.title : "";
  const [text, setText] = useState(label);
  const [open, setOpen] = useState(!value);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const query = value ? "" : text;
  const issues = useIssuePicker(siteId, query, open);
  const rows = issues.data ?? [];
  const index = Math.min(active, rows.length - 1);

  function pick(issue: JiraIssueRef) {
    setText(issue.key + " · " + issue.title);
    setOpen(false);
    onPick(issue);
  }
  return (
    <div
      ref={root}
      className="relative grid gap-1.5"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    >
      <FieldLabel>{msg("Issue")}</FieldLabel>
      <Input
        role="combobox"
        aria-label={msg("Issue")}
        aria-expanded={open}
        aria-controls="jira-work-issues"
        aria-activedescendant={open && rows[index] ? "jira-work-issue-" + index : undefined}
        aria-invalid={invalid}
        autoComplete="off"
        autoFocus={!value}
        placeholder={msg("Search issues")}
        value={text}
        onFocus={(event) => event.target.select()}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setOpen(true);
          onPick(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) setOpen(true);
            else if (rows.length) setActive((index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
          } else if (event.key === "Enter" && open) {
            event.preventDefault();
            if (rows[index] && !issues.stale) pick(rows[index]);
          }
        }}
      />
      {open && (
        <div id="jira-work-issues" role="listbox" aria-label={msg("Issues")} className="jira-picker scrollbar-sleek" aria-busy={issues.stale || undefined}>
          <JiraProgress active={issues.stale && rows.length > 0} />
          {!query.trim() && rows.length > 0 && <small>{msg("Recent")}</small>}
          {rows.map((issue, row) => (
            <button
              key={issue.key}
              id={"jira-work-issue-" + row}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={row === index}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pick(issue)}
            >
              {issue.type && <IssueTypeIcon name={issue.type} />}
              <span className="shrink-0 text-xs text-muted-foreground">{issue.key}</span>
              <span className="truncate">{issue.title}</span>
            </button>
          ))}
          {!rows.length && (
            <p role="status">{issues.error ? String(issues.error) : issues.isFetching || issues.stale ? msg("Loading…") : msg("No matching Jira issues")}</p>
          )}
        </div>
      )}
      {invalid && <p role="alert" className="text-xs text-destructive">{msg("Choose an issue from the list")}</p>}
    </div>
  );
}

export function JiraWorkDialog({ siteId, entry, onClose, onSaved }: {
  siteId: string;
  entry: WorkEntry;
  onClose: () => void;
  onSaved?: (change: JiraWorklogChange) => void;
}) {
  const client = useQueryClient();
  const [issue, setIssue] = useState<JiraIssueRef | undefined>(entry.key ? { key: entry.key, title: entry.title ?? "" } : undefined);
  const [comment, setComment] = useState(entry.comment ?? "");
  const [period, setPeriod] = useState(false);
  const [from, setFrom] = useState(entry.date ?? isoDate(new Date()));
  const [to, setTo] = useState(() => {
    const friday = addDays(weekStart(from), 4);
    return friday > from ? friday : from;
  });
  const [time, setTime] = useState(entry.seconds ? formatDuration(entry.seconds) : "");
  const [remaining, setRemaining] = useState<string>();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [movedTo, setMovedTo] = useState("");
  const timeInput = useRef<HTMLInputElement>(null);
  const detail = useQuery({
    queryKey: ["jira-issue-detail", siteId, issue?.key ?? ""],
    enabled: !!issue,
    staleTime: 10_000,
    queryFn: ({ signal }) => jiraApi.getIssue(issue!.key, siteId, signal),
  });

  const seconds = parseDuration(time);
  const timeInvalid = !seconds || seconds > 86400;
  const dates = !from || (period && !to) ? [] : period ? workDates(from, to) : [from];
  const estimate = issue && detail.data?.key === issue.key ? detail.data.remainingEstimateSeconds : undefined;
  const returned = entry.id && issue?.key === entry.key ? entry.seconds ?? 0 : 0;
  const expected = estimate === undefined ? "" : formatDuration(Math.max(0, estimate + returned - (seconds ?? 0) * Math.max(1, dates.length)), 8);
  const left = remaining === undefined ? undefined : parseDuration(remaining);
  const leftInvalid = !!remaining?.trim() && left === null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setChecked(true);
    if (!issue || timeInvalid || leftInvalid || !dates.length || busy) return;
    const change: JiraWorklogChange = {
      id: entry.id, fromKey: entry.id ? entry.key : undefined, started: entry.started,
      key: issue.key, dates, seconds, comment: comment.trim(), remaining: left ?? undefined,
    };
    setBusy(true);
    setError("");
    try {
      const result = await jiraApi.saveWorklog(siteId, change);
      if (result.saved.length) void refreshWorklogs(client);
      setMovedTo(result.moved ?? "");
      if (!result.ok) {
        const partly = period && result.saved.length
          ? " " + msg("Already logged: {{dates}}.", { dates: result.saved.map(formatDay).join(", ") })
          : "";
        if (partly) setFrom(dates[result.saved.length] ?? from);
        setError((result.error ?? "") + partly);
        return;
      }
      onSaved?.(change);
      toast.success(dates.length > 1
        ? msg("{{key}}: {{time}} logged for each of {{count}} days", { key: issue.key, time: formatDuration(seconds), count: dates.length })
        : msg("{{time}} logged to {{key}} on {{date}}", { time: formatDuration(seconds), key: issue.key, date: formatDay(dates[0]) }));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!entry.id || !entry.key || busy) return;
    const { id, key, date, started, seconds: spent } = entry;
    setBusy(true);
    setError("");
    try {
      await jiraApi.deleteWorklog(siteId, key, id);
      dropWorklog(client, id);
      void refreshWorklogs(client);
      toast.success(msg("Work entry deleted"), {
        action: {
          label: msg("Undo"),
          onClick: () => void jiraApi
            .saveWorklog(siteId, { key, dates: [date!], started, seconds: spent!, comment: entry.comment ?? "" })
            .then((result) => { if (!result.ok) toast.error(result.error ?? ""); })
            .catch((cause) => toast.error(String(cause)))
            .finally(() => void refreshWorklogs(client)),
        },
      });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent
        size="form"
        scrollable="body"
        showCloseButton
        busy={busy}
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          if (document.getElementById("jira-work-issues")) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          if (!entry.key) return;
          event.preventDefault();
          timeInput.current?.focus();
          timeInput.current?.select();
        }}
      >
        <DialogTitle>{msg("Work")}</DialogTitle>
        <form className="contents" onSubmit={(event) => void save(event)} noValidate>
          <DialogBody className="grid gap-3 py-0.5">
            <IssuePicker siteId={siteId} value={issue} invalid={checked && !issue} onPick={setIssue} />
            <Field label={msg("Description")}>
              <Textarea rows={3} value={comment} onChange={(event) => setComment(event.target.value)} />
            </Field>
            {!entry.id && (
              <label className="flex w-fit items-center gap-2 text-ui">
                <Checkbox checked={period} onCheckedChange={(value) => setPeriod(value === true)} />
                {msg("Period")}
              </label>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid min-w-0 content-start gap-1.5">
                <FieldLabel>{period ? msg("From") : msg("Date")}</FieldLabel>
                <DatePicker aria-label={period ? msg("From") : msg("Date")} clearable={false} value={from} onChange={(next) => { setFrom(next); if (to < next) setTo(next); }} />
              </div>
              {period && (
                <div className="grid min-w-0 content-start gap-1.5">
                  <FieldLabel>{msg("To")}</FieldLabel>
                  <DatePicker aria-label={msg("To")} clearable={false} value={to} min={from} onChange={setTo} />
                </div>
              )}
            </div>
            {period && (
              <p className={cn("text-xs", dates.length ? "text-muted-foreground" : "text-destructive")} role="status">
                {dates.length
                  ? msg("Work days: {{count}}, total {{time}}. Weekends are skipped.", { count: dates.length, time: formatDuration((seconds ?? 0) * dates.length) })
                  : msg("There are no work days in this period")}
              </p>
            )}
            {!period && from && isWeekend(from) && <p className="text-xs text-muted-foreground">{msg("This is a day off")}</p>}
            <div className="grid grid-cols-2 gap-3">
              <Field label={msg("Time spent")}>
                <Input ref={timeInput} autoComplete="off" value={time} placeholder={msg("1h 30m")} aria-invalid={checked && timeInvalid} onChange={(event) => setTime(event.target.value)} />
              </Field>
              <Field label={msg("Time remaining")}>
                <Input autoComplete="off" value={remaining ?? expected} placeholder={issue && detail.isLoading ? msg("Loading…") : msg("No estimate")} aria-invalid={leftInvalid} onChange={(event) => setRemaining(event.target.value)} />
              </Field>
            </div>
            <div className="flex flex-wrap gap-1">
              {presets.map((value) => (
                <Button key={value} type="button" variant="outline" size="xs" onClick={() => setTime(formatDuration(value))}>{formatDuration(value)}</Button>
              ))}
            </div>
            {(checked && timeInvalid || leftInvalid) && <p role="alert" className="text-xs text-destructive">{msg("Enter time such as 1h 30m")}</p>}
            {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
          </DialogBody>
          <DialogFooter
            start={entry.id && (
              <Button type="button" variant="outline" className="text-destructive" disabled={busy} onClick={() => void remove()}>
                <Trash2 />{msg("Delete")}
              </Button>
            )}
          >
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{msg("Cancel")}</Button>
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>{busy && <BusyIcon />}{movedTo && movedTo === issue?.key ? msg("Finish the move") : entry.id ? msg("Save") : msg("Log time")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
