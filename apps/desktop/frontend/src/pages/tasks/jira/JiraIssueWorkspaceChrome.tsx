import { RefreshButton } from "@/components/ui/refresh-icon";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clipboard, ChevronDown, CircleAlert, ExternalLink, Loader2, LoaderCircle, X } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { JiraField, empty } from "./JiraFields";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../shared/ui/tooltip";
import { msg } from "../../../shared/i18n/use-translate";
import { browse } from "../data";
import { jiraApi } from "./api";
import { classifyJiraTransition, formatRelativeDate, jiraSelfUser } from "./helpers";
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
  onCopyKey,
  onClose,
}: {
  issue: JiraIssue;
  loading: boolean;
  onCopyKey: () => void;
  onClose: () => void;
}) {
  const host = siteHost(issue.url);
  return (
    <div className="flex-none border-b border-border/50 bg-card px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
            <span className="font-mono">{issue.key}</span>
            <Button size="icon-xs" variant="ghost" aria-label={msg("Copy key")} onClick={onCopyKey}>
              <Clipboard className="size-3" />
            </Button>
            {host ? <span>{host}</span> : null}
            <span>{issue.project.key}</span>
            <span>{formatRelativeDate(issue.updatedAt)}</span>
            {loading ? <LoaderCircle className="size-3 animate-spin" /> : null}
          </div>
        </div>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={msg("Open in Jira")}
          onClick={() => void browse(issue.url)}
        >
          <ExternalLink className="size-3.5" />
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
    void mutate("priority", priorityId ? { priorityId } : { clearPriority: true }, { priority });
  };
  return (
    <div className="jira-properties">
      <span>{msg("Status")}</span>
      <JiraIssueTransitionControl
        key={`${issue.siteId ?? ""}:${issue.key}`}
        issue={issue}
        pending={pendingField !== null}
        mutate={mutate}
      />
      <span>{msg("Priority")}</span>
      <Popover open={priorityOpen} onOpenChange={setPriorityOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={pendingField === "priority"}
            className="rounded-md px-1.5 py-0.5 text-2xs text-muted-foreground transition hover:bg-muted/40 disabled:opacity-50"
          >
            {issue.priority?.name ?? msg("No priority")}
            {pendingField === "priority" ? (
              <LoaderCircle className="ml-1 inline size-3 animate-spin" />
            ) : null}
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="scrollbar-sleek w-48 p-1 pr-4 max-h-[min(15rem,var(--radix-popover-content-available-height,15rem))] overflow-x-hidden overflow-y-auto overscroll-none"
          align="start"
          wheelScroll
        >
          <button
            type="button"
            onClick={() => choosePriority(null)}
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
          >
            {msg("No priority")}
          </button>
          {(prioritiesQuery.data ?? []).map((priority) => (
            <button
              key={priority.id}
              type="button"
              onClick={() => choosePriority(priority.id)}
              className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
            >
              {priority.name}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <span>{msg("Assignee")}</span>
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
  const [values, setValues] = useState<Record<string, unknown>>({});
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

  const formFields = selected?.fields?.filter((f) => f.required) ?? [];
  const canSubmit = formFields.every((f) => !empty(values[f.key]));
  const submitForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selected && !busy && canSubmit)
      void apply(selected, { transitionId: selected.id, transitionFields: values });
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
          <span className="truncate">{issue.status.name}</span>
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
        <div className="scrollbar-sleek max-h-[min(24rem,var(--radix-popover-content-available-height))] space-y-3 overflow-y-auto p-3 pr-5">
          {error ? (
            <>
              <p className="text-xs text-destructive" role="alert">
                {msg("Could not load status changes.")} {error}
              </p>
              <RefreshButton
                variant="secondary"
                size="sm"
                pending={transitionsQuery.isFetching}
                onRefresh={() => transitionsQuery.refetch()}
              >
                {msg("Retry")}
              </RefreshButton>
            </>
          ) : loading && transitions.length === 0 ? (
            <p className="loading-cue text-xs text-muted-foreground" role="status">
              {msg("Loading status changes…")}
            </p>
          ) : null}
          {formFields.length > 0 && selected ? (
            <form className="space-y-3" onSubmit={submitForm}>
              <p className="text-sm font-medium">{selected.name}</p>
              {formFields.map((f) => (
                <JiraField
                  key={f.key}
                  issue={issue}
                  field={f}
                  name={f.key}
                  value={values[f.key]}
                  change={(v) => setValues((prev) => ({ ...prev, [f.key]: v }))}
                />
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
          ) : error || (loading && transitions.length === 0) ? null : selected &&
            submitError ? null : transitions.length === 0 ? (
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
                  <span className="truncate">{transition.name}</span>
                </Button>
              ))}
            </div>
          )}
          {submitError ? (
            <p role="alert" className="text-xs text-destructive">
              {submitError}
            </p>
          ) : null}
          {submitError ? (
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
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === (issue.siteId ?? "") && previousQuery.queryKey[2] === issue.project.key
        ? previous
        : undefined,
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
    void mutate("assignee", user ? { assigneeAccountId: user.accountId } : { clearAssignee: true }, {
      assignee: user ?? undefined,
    });
  };

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="w-40 max-w-full">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              aria-label={msg("Assignee")}
              className="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-input bg-transparent px-2 text-left text-xs transition hover:bg-muted/40 disabled:opacity-50"
            >
              <span className="truncate">{issue.assignee?.displayName ?? msg("Unassigned")}</span>
              {loading ? <LoaderCircle className="size-3 shrink-0 animate-spin" /> : null}
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="scrollbar-sleek w-64 p-1 pr-5 max-h-[min(15rem,var(--radix-popover-content-available-height,15rem))] overflow-x-hidden overflow-y-auto overscroll-none"
            align="start"
            wheelScroll
          >
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={msg("Search users")}
              className="mb-1 h-7 text-xs md:text-xs"
              autoFocus
            />
            <button
              type="button"
              onClick={() => assign(null)}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
            >
              {msg("Unassigned")}
            </button>
            {users.length === 0 && !loading ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">{msg("No users found")}</p>
            ) : (
              users.map((user) => (
                <button
                  key={user.accountId}
                  type="button"
                  onClick={() => assign(user)}
                  className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
                >
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt="" className="size-5 rounded-full" />
                  ) : null}
                  <span className="truncate">{user.displayName}</span>
                </button>
              ))
            )}
          </PopoverContent>
        </Popover>
      </div>
      {self && issue.assignee?.accountId !== self.accountId ? (
        <Button variant="ghost" size="xs" disabled={disabled} onClick={() => assign(self)}>
          <span className="truncate">{msg("Assign to me ({{name}})", { name: self.displayName })}</span>
        </Button>
      ) : null}
    </div>
  );
}
