import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronDown, CircleAlert, ExternalLink, Loader2, LoaderCircle, X } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { SelectField } from "../../../shared/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../shared/ui/tooltip";
import { msg } from "../../../shared/i18n/use-translate";
import { browse } from "../data";
import { jiraApi } from "./api";
import {
  allowedValueOptions,
  classifyJiraTransition,
  formatRelativeDate,
  jiraSelfUser,
  jiraTransitionFieldValue,
} from "./helpers";
import type { JiraIssue, JiraIssueUpdate, JiraTransition, JiraUser } from "./types";

export type JiraMutate = (
  field: string,
  updates: JiraIssueUpdate,
  optimistic?: Partial<JiraIssue>,
) => Promise<{ ok: boolean; error?: string }>;

function siteHost(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

export function JiraIssueWorkspaceHeader({
  issue,
  loading,
  onUse,
  onClose,
}: {
  issue: JiraIssue;
  loading: boolean;
  onUse: () => void;
  onClose: () => void;
}) {
  const host = siteHost(issue.url);
  return (
    <div className="flex-none border-b border-border/50 bg-muted/30 px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
            <span className="font-mono">{issue.key}</span>
            {host ? <span>{host}</span> : null}
            <span>{issue.project.key}</span>
            <span>{formatRelativeDate(issue.updatedAt)}</span>
            {loading ? <LoaderCircle className="size-3 animate-spin" /> : null}
          </div>
          <h2 className="mt-1 text-[20px] font-semibold leading-tight text-foreground">{issue.title}</h2>
        </div>
        <Button onClick={onUse} className="hidden shrink-0 gap-2 sm:inline-flex" size="sm">
          {msg("Start workspace")}
          <ArrowRight className="size-4" />
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0"
              onClick={onClose}
              aria-label={msg("Close Jira issue preview")}
            >
              <X className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {msg("Close")}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

export function JiraIssueMetadataBar({
  issue,
  pendingField,
  mutate,
}: {
  issue: JiraIssue;
  pendingField: string | null;
  mutate: JiraMutate;
}) {
  const [priorityOpen, setPriorityOpen] = useState(false);
  const prioritiesQuery = useQuery({
    queryKey: ["jira-priorities", issue.siteId ?? ""],
    staleTime: 300_000,
    queryFn: ({ signal }) => jiraApi.listPriorities(issue.siteId, signal),
  });
  const choosePriority = (priorityId: string | null) => {
    setPriorityOpen(false);
    const priority = prioritiesQuery.data?.find((p) => p.id === priorityId);
    void mutate(
      "priority",
      priorityId ? { priorityId } : { clearPriority: true },
      { priority },
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-4 py-2.5">
      <JiraIssueTransitionControl
        key={`${issue.siteId ?? ""}:${issue.key}`}
        issue={issue}
        pending={pendingField !== null}
        mutate={mutate}
      />
      <Popover open={priorityOpen} onOpenChange={setPriorityOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={pendingField === "priority"}
            className="rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition hover:bg-muted/40 disabled:opacity-50"
          >
            {issue.priority?.name ?? msg("No priority")}
            {pendingField === "priority" ? <LoaderCircle className="ml-1 inline size-3 animate-spin" /> : null}
          </button>
        </PopoverTrigger>
        <PopoverContent className="scrollbar-sleek w-48 p-1 max-h-[min(15rem,var(--radix-popover-content-available-height,15rem))] overflow-x-hidden overflow-y-auto overscroll-contain" align="start" wheelScroll>
          <button
            type="button"
            onClick={() => choosePriority(null)}
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-[12px] hover:bg-accent"
          >
            {msg("No priority")}
          </button>
          {(prioritiesQuery.data ?? []).map((priority) => (
            <button
              key={priority.id}
              type="button"
              onClick={() => choosePriority(priority.id)}
              className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-[12px] hover:bg-accent"
            >
              {priority.name}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <JiraIssueAssigneeControl issue={issue} disabled={pendingField !== null} mutate={mutate} />
    </div>
  );
}

function JiraIssueTransitionControl({
  issue,
  pending,
  mutate,
}: {
  issue: JiraIssue;
  pending: boolean;
  mutate: JiraMutate;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<JiraTransition | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const transitionsQuery = useQuery({
    queryKey: ["jira-transitions", issue.siteId ?? "", issue.key],
    staleTime: 15_000,
    queryFn: ({ signal }) => jiraApi.listTransitions(issue.key, issue.siteId, signal),
  });
  const transitions = transitionsQuery.data ?? [];
  const loading = transitionsQuery.isFetching;
  const error = transitionsQuery.error
    ? transitionsQuery.error instanceof Error
      ? transitionsQuery.error.message
      : String(transitionsQuery.error)
    : null;
  const requirement = selected ? classifyJiraTransition(selected) : null;
  const busy = pending || loading;

  const reset = () => {
    setSelected(null);
    setValues({});
    setSubmitError(null);
  };

  const apply = async (transition: JiraTransition, updates: JiraIssueUpdate) => {
    setSubmitError(null);
    const result = await mutate("transition", updates, { status: transition.to });
    if (result.ok) {
      setOpen(false);
      reset();
    } else {
      setSubmitError(result.error || msg("Failed to update Jira issue."));
    }
  };

  const choose = (transition: JiraTransition) => {
    reset();
    setSelected(transition);
    if (classifyJiraTransition(transition).kind === "none") {
      void apply(transition, { transitionId: transition.id });
    }
  };

  const formFields = requirement?.kind === "form" ? requirement.fields : [];
  const formValues = formFields.map((field) => jiraTransitionFieldValue(field, values[field.key] ?? ""));
  const canSubmit = formValues.every(Boolean);

  const submitForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || busy || !canSubmit) return;
    const transitionFields: Record<string, unknown> = {};
    formFields.forEach((field, index) => {
      transitionFields[field.key] = formValues[index];
    });
    void apply(selected, { transitionId: selected.id, transitionFields });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (!next) reset();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          aria-label={msg("Change status: {{status}}", { status: issue.status.name })}
          aria-invalid={Boolean(error)}
          disabled={pending}
        >
          {issue.status.name}
          {loading || pending ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
          ) : error ? (
            <CircleAlert className="size-3" />
          ) : (
            <ChevronDown className="size-3" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start" wheelScroll>
        <div className="scrollbar-sleek max-h-96 space-y-3 overflow-y-auto p-3">
          {error ? (
            <>
              <p className="text-xs text-destructive" role="alert">
                {msg("Could not load status changes.")} {error}
              </p>
              <Button variant="secondary" size="sm" onClick={() => void transitionsQuery.refetch()} disabled={loading}>
                {msg("Retry")}
              </Button>
            </>
          ) : loading && transitions.length === 0 ? (
            <p className="text-xs text-muted-foreground" role="status">
              {msg("Loading status changes…")}
            </p>
          ) : null}
          {requirement?.kind === "form" && selected ? (
            <form className="space-y-3" onSubmit={submitForm}>
              <p className="text-sm font-medium">{selected.name}</p>
              {formFields.map((field, index) => (
                <div key={field.key} className="space-y-2">
                  <label className="text-sm font-medium leading-none">{field.name}</label>
                  <SelectField
                    className="w-full"
                    aria-label={field.name}
                    value={values[field.key] ?? ""}
                    required
                    placeholder={index === 0 ? msg("Choose a value") : undefined}
                    disabled={busy}
                    onValueChange={(value) => setValues((prev) => ({ ...prev, [field.key]: value }))}
                    options={allowedValueOptions(field.allowedValues ?? [])}
                  />
                </div>
              ))}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={reset} disabled={busy}>
                  {msg("Back")}
                </Button>
                <Button type="submit" size="sm" disabled={busy || !canSubmit}>
                  {msg("Change status")}
                </Button>
              </div>
            </form>
          ) : error || (loading && transitions.length === 0) ? null : requirement?.kind === "unsupported" ? (
            <>
              <p className="text-sm font-medium">
                {msg("Complete “{{name}}” in Jira", { name: selected?.name })}
              </p>
              <p className="text-xs text-muted-foreground">
                {msg("Jira requires fields Hunklo cannot collect yet: {{fields}}.", {
                  fields: requirement.fields.map((field) => field.name).join(", "),
                })}
              </p>
            </>
          ) : selected && submitError ? null : transitions.length === 0 ? (
            <p className="text-xs text-muted-foreground">{msg("No status changes available.")}</p>
          ) : (
            <div className="flex flex-col gap-1">
              {transitions.map((transition) => (
                <Button
                  key={transition.id}
                  variant="ghost"
                  size="sm"
                  className="justify-start"
                  disabled={busy}
                  onClick={() => choose(transition)}
                >
                  {transition.name}
                </Button>
              ))}
            </div>
          )}
          {submitError ? (
            <p role="alert" className="text-xs text-destructive">
              {submitError}
            </p>
          ) : null}
          {requirement?.kind === "unsupported" || submitError ? (
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={reset} disabled={busy}>
                {msg("Back")}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => void browse(issue.url)}>
                <ExternalLink className="size-3" />
                {msg("Open in Jira")}
              </Button>
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const USER_SEARCH_DEBOUNCE_MS = 250;

function JiraIssueAssigneeControl({
  issue,
  disabled,
  mutate,
}: {
  issue: JiraIssue;
  disabled: boolean;
  mutate: JiraMutate;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const statusQuery = useQuery({
    queryKey: ["jira-connection-status"],
    staleTime: 30_000,
    queryFn: ({ signal }) => jiraApi.status(signal),
  });
  const self = jiraSelfUser(statusQuery.data, issue.siteId);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), USER_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const usersQuery = useQuery({
    queryKey: ["jira-users", issue.siteId ?? "", issue.project.key, debounced],
    enabled: open,
    staleTime: 30_000,
    queryFn: ({ signal }) => jiraApi.listAssignableUsers(issue.project.key, debounced, issue.siteId, signal),
  });
  const users = [...(usersQuery.data ?? [])].sort((a, b) => {
    if ((a.accountId === self?.accountId) !== (b.accountId === self?.accountId)) {
      return a.accountId === self?.accountId ? -1 : 1;
    }
    return a.displayName.localeCompare(b.displayName) || a.accountId.localeCompare(b.accountId);
  });
  const loading = open && (usersQuery.isFetching || query !== debounced);

  const assign = (user: JiraUser | null) => {
    if (disabled) return;
    setOpen(false);
    void mutate(
      "assignee",
      user ? { assigneeAccountId: user.accountId } : { clearAssignee: true },
      { assignee: user ?? undefined },
    );
  };

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="w-40">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              aria-label={msg("Assignee")}
              className="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-input bg-transparent px-2 text-left text-[12px] transition hover:bg-muted/40 disabled:opacity-50"
            >
              <span className="truncate">{issue.assignee?.displayName ?? msg("Unassigned")}</span>
              {loading ? <LoaderCircle className="size-3 shrink-0 animate-spin" /> : null}
            </button>
          </PopoverTrigger>
          <PopoverContent className="scrollbar-sleek w-64 p-1 max-h-[min(15rem,var(--radix-popover-content-available-height,15rem))] overflow-x-hidden overflow-y-auto overscroll-contain" align="start" wheelScroll>
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={msg("Search users")}
              className="mb-1 h-7 text-[12px] md:text-[12px]"
              autoFocus
            />
            <button
              type="button"
              onClick={() => assign(null)}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] hover:bg-accent"
            >
              {msg("Unassigned")}
            </button>
            {users.length === 0 && !loading ? (
              <p className="px-2 py-1.5 text-[12px] text-muted-foreground">{msg("No users found")}</p>
            ) : (
              users.map((user) => (
                <button
                  key={user.accountId}
                  type="button"
                  onClick={() => assign(user)}
                  className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] hover:bg-accent"
                >
                  {user.avatarUrl ? <img src={user.avatarUrl} alt="" className="size-5 rounded-full" /> : null}
                  <span className="truncate">{user.displayName}</span>
                </button>
              ))
            )}
          </PopoverContent>
        </Popover>
      </div>
      {self && issue.assignee?.accountId !== self.accountId ? (
        <Button variant="ghost" size="xs" disabled={disabled} onClick={() => assign(self)}>
          {msg("Assign to me ({{name}})", { name: self.displayName })}
        </Button>
      ) : null}
    </div>
  );
}
