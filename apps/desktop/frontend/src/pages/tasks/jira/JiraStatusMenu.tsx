import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../shared/ui/dropdown-menu";
import { jiraApi } from "./api";
import { StatusPill } from "./JiraBits";
import type { JiraMove } from "./JiraMove";
import type { JiraIssue } from "./types";

export function JiraStatusMenu({ issue, move, large }: { issue: JiraIssue; move: JiraMove; large?: boolean }) {
  const [open, setOpen] = useState(false);
  const pending = move.pending(issue);
  const transitions = useQuery({
    queryKey: ["jira-transitions", issue.siteId ?? "", issue.key],
    enabled: open,
    staleTime: 15_000,
    queryFn: ({ signal }) => jiraApi.listTransitions(issue.key, issue.siteId, signal),
  });
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn("jira-status jira-status-button", large && "jira-status-large")}
          data-category={issue.status.categoryKey}
          disabled={pending}
          aria-busy={pending || undefined}
          aria-label={msg("Change status: {{status}}", { status: issue.status.name })}
        >
          <span className="truncate">{issue.status.name}</span>
          {pending ? <LoaderCircle className="size-3 shrink-0 animate-spin" /> : <ChevronDown className="size-3 shrink-0" />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {transitions.error ? (
          <DropdownMenuItem onSelect={(event) => { event.preventDefault(); void transitions.refetch(); }}>
            {msg("Could not load status changes.")} {msg("Retry")}
          </DropdownMenuItem>
        ) : !transitions.data ? (
          <DropdownMenuItem disabled>{msg("Loading status changes…")}</DropdownMenuItem>
        ) : transitions.data.length === 0 ? (
          <DropdownMenuItem disabled>{msg("No status changes available.")}</DropdownMenuItem>
        ) : (
          transitions.data.map((item) => (
            <DropdownMenuItem key={item.id} onSelect={() => void move.apply(issue, item)}>
              <StatusPill status={item.to} />
              {item.name !== item.to.name && <span className="truncate text-xs text-muted-foreground">{item.name}</span>}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
