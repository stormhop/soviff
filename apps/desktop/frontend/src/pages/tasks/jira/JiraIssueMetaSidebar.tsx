import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Plus, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { jiraApi } from "./api";
import { formatJiraEstimate, formatRelativeDate } from "./helpers";
import { JiraStatusTransitionControl } from "./JiraStatusTransitionControl";
import type { JiraIssue, JiraIssueUpdate } from "./types";

interface JiraIssueMetaSidebarProps {
  issue: JiraIssue;
  onUpdated: () => void;
}

export function JiraIssueMetaSidebar({ issue, onUpdated }: JiraIssueMetaSidebarProps) {
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [savingField, setSavingField] = useState<string | null>(null);

  const usersQuery = useQuery({
    queryKey: ["jira-users", issue.siteId ?? "", issue.project.key, userSearch],
    enabled: assigneeOpen,
    staleTime: 30_000,
    queryFn: ({ signal }) =>
      jiraApi.listAssignableUsers(issue.project.key, userSearch, issue.siteId, signal),
  });

  const prioritiesQuery = useQuery({
    queryKey: ["jira-priorities", issue.siteId ?? ""],
    enabled: priorityOpen,
    staleTime: 300_000,
    queryFn: ({ signal }) => jiraApi.listPriorities(issue.siteId, signal),
  });

  async function patch(field: string, update: JiraIssueUpdate) {
    setSavingField(field);
    try {
      const res = await jiraApi.updateIssue(issue.key, update, issue.siteId);
      if (!res.ok) {
        toast.error(res.error || msg("Failed to update issue"));
        return;
      }
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingField(null);
    }
  }

  async function handleAddLabel() {
    const trimmed = newLabel.trim().replace(/\s+/g, "-");
    if (!trimmed) return;
    if (issue.labels.includes(trimmed)) {
      setNewLabel("");
      return;
    }
    setNewLabel("");
    await patch("labels", { labelOperations: { add: [trimmed] } });
  }

  return (
    <aside className="flex w-full shrink-0 flex-col gap-4 border-t border-border/70 bg-muted/15 p-4 text-xs md:w-[250px] md:border-t-0 md:border-l">
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">{msg("Status")}</span>
        <div>
          <JiraStatusTransitionControl issue={issue} onTransitioned={onUpdated} />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">{msg("Assignee")}</span>
        <Popover open={assigneeOpen} onOpenChange={setAssigneeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={savingField === "assignee"}
              className="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-border/80 bg-background px-2.5 text-left text-xs transition-colors hover:bg-accent/50"
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                {issue.assignee?.avatarUrl ? (
                  <img
                    src={issue.assignee.avatarUrl}
                    alt={issue.assignee.displayName}
                    className="size-4 shrink-0 rounded-full object-cover"
                  />
                ) : null}
                <span className="truncate">
                  {issue.assignee?.displayName || msg("Unassigned")}
                </span>
              </span>
              <ChevronsUpDown className="size-3 shrink-0 opacity-50" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[240px] p-0">
            <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-2">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder={msg("Search users…")}
                className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                autoFocus
              />
            </div>
            <div className="max-h-[220px] overflow-y-auto p-1">
              <button
                type="button"
                onClick={() => {
                  setAssigneeOpen(false);
                  void patch("assignee", { clearAssignee: true });
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent",
                  !issue.assignee && "bg-accent/60 font-medium",
                )}
              >
                <Check className={cn("size-3.5", !issue.assignee ? "opacity-100" : "opacity-0")} />
                <span>{msg("Unassigned")}</span>
              </button>
              {(usersQuery.data ?? []).map((u) => {
                const isCurrent = issue.assignee?.accountId === u.accountId;
                return (
                  <button
                    key={u.accountId}
                    type="button"
                    onClick={() => {
                      setAssigneeOpen(false);
                      void patch("assignee", { assigneeAccountId: u.accountId });
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent",
                      isCurrent && "bg-accent/60 font-medium",
                    )}
                  >
                    <Check className={cn("size-3.5 shrink-0", isCurrent ? "opacity-100" : "opacity-0")} />
                    {u.avatarUrl ? (
                      <img src={u.avatarUrl} alt="" className="size-4 shrink-0 rounded-full" />
                    ) : null}
                    <span className="truncate">{u.displayName}</span>
                  </button>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">{msg("Priority")}</span>
        <Popover open={priorityOpen} onOpenChange={setPriorityOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={savingField === "priority"}
              className="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-border/80 bg-background px-2.5 text-left text-xs transition-colors hover:bg-accent/50"
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                {issue.priority?.iconUrl ? (
                  <img src={issue.priority.iconUrl} alt="" className="size-3.5 shrink-0" />
                ) : null}
                <span className="truncate">{issue.priority?.name || msg("None")}</span>
              </span>
              <ChevronsUpDown className="size-3 shrink-0 opacity-50" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[210px] p-1">
            {(prioritiesQuery.data ?? []).map((p) => {
              const isCurrent = issue.priority?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setPriorityOpen(false);
                    void patch("priority", { priorityId: p.id });
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent",
                    isCurrent && "bg-accent/60 font-medium",
                  )}
                >
                  <Check className={cn("size-3.5 shrink-0", isCurrent ? "opacity-100" : "opacity-0")} />
                  {p.iconUrl ? <img src={p.iconUrl} alt="" className="size-3.5 shrink-0" /> : null}
                  <span className="truncate">{p.name}</span>
                </button>
              );
            })}
          </PopoverContent>
        </Popover>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-muted-foreground">{msg("Labels")}</span>
        <div className="flex flex-wrap gap-1">
          {issue.labels.map((lbl) => (
            <span
              key={lbl}
              className="inline-flex items-center gap-1 rounded-sm border border-border bg-background px-1.5 py-0.5 text-[11px]"
            >
              <span>{lbl}</span>
              <button
                type="button"
                disabled={savingField === "labels"}
                onClick={() => void patch("labels", { labelOperations: { remove: [lbl] } })}
                className="text-muted-foreground hover:text-foreground"
                aria-label={`Remove ${lbl}`}
              >
                <X className="size-2.5" />
              </button>
            </span>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAddLabel();
              }
            }}
            placeholder={msg("Add label…")}
            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs outline-none focus:ring-2 focus:ring-ring"
          />
          <button
            type="button"
            disabled={!newLabel.trim() || savingField === "labels"}
            onClick={() => void handleAddLabel()}
            className="inline-flex size-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
            aria-label={msg("Add label")}
          >
            <Plus className="size-3.5" />
          </button>
        </div>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 border-t border-border/60 pt-3 text-[11px]">
        <dt className="text-muted-foreground">{msg("Project")}</dt>
        <dd className="truncate text-right font-medium">
          {issue.project.key} · {issue.project.name}
        </dd>

        <dt className="text-muted-foreground">{msg("Type")}</dt>
        <dd className="truncate text-right">{issue.issueType.name}</dd>

        {issue.reporter && (
          <>
            <dt className="text-muted-foreground">{msg("Reporter")}</dt>
            <dd className="truncate text-right">{issue.reporter.displayName}</dd>
          </>
        )}

        {issue.parent && (
          <>
            <dt className="text-muted-foreground">{msg("Parent")}</dt>
            <dd className="truncate text-right font-mono" title={issue.parent.title}>
              {issue.parent.key}
            </dd>
          </>
        )}

        {issue.sprint && (
          <>
            <dt className="text-muted-foreground">{msg("Sprint")}</dt>
            <dd className="truncate text-right">{issue.sprint}</dd>
          </>
        )}

        {issue.storyPoints !== undefined && (
          <>
            <dt className="text-muted-foreground">{msg("Points")}</dt>
            <dd className="text-right font-mono">{issue.storyPoints}</dd>
          </>
        )}

        {issue.originalEstimateSeconds !== undefined && (
          <>
            <dt className="text-muted-foreground">{msg("Estimate")}</dt>
            <dd className="text-right">{formatJiraEstimate(issue.originalEstimateSeconds)}</dd>
          </>
        )}

        {issue.remainingEstimateSeconds !== undefined && (
          <>
            <dt className="text-muted-foreground">{msg("Remaining")}</dt>
            <dd className="text-right">{formatJiraEstimate(issue.remainingEstimateSeconds)}</dd>
          </>
        )}

        <dt className="text-muted-foreground">{msg("Updated")}</dt>
        <dd className="text-right" title={issue.updatedAt}>
          {formatRelativeDate(issue.updatedAt)}
        </dd>
      </dl>
    </aside>
  );
}
