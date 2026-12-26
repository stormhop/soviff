import { List, Columns2 } from "lucide-react";
import { msg, t } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { SelectField } from "../../../shared/ui/select";
import { ToggleGroup, ToggleGroupItem } from "../../../shared/ui/toggle-group";
import { RailPageViews } from "../../rail-page/RailPage";
import { useFindInput } from "../../../shared/ui/use-find-input";
import { JiraIcon } from "../../settings/ui/integrations/JiraIcon";
import type { JiraIssueTarget } from "../jira/issue-data";
import { openJiraIssue } from "../jira/jira-target";
import type { Entry } from "../ReviewInbox";
import {
  type ReviewRole,
  type ReviewState,
  type Sort,
  type MergeQuery,
  type SavedSearch,
} from "./filters";
import { NewMergeRequest } from "./NewMergeRequest";
import { FilterBar } from "./FilterBar";
import type { FilterScope } from "./filter-options";
import { reviewWords } from "./words";
import { SavedSearches } from "./SavedSearches";

export function GitLabFilters({
  value,
  origin,
  update,
  rows,
  text,
  search,
  split,
  toggle,
  count,
  scope,
  apply,
  byProject,
  userScope,
  createProjects,
}: {
  userScope: FilterScope;
  createProjects: string[];
  origin?: JiraIssueTarget;
  scope: string;
  apply: (entry: SavedSearch) => void;
  byProject: boolean;
  value: MergeQuery;
  update: (next: Partial<MergeQuery>) => void;
  rows: Entry[];
  text: string;
  search: (next: string) => void;
  split: boolean;
  toggle: (split: boolean) => void;
  count?: number;
}) {
  const input = useFindInput();
  const words = reviewWords(userScope.provider);
  return (
    <div className="gl-toolbar" data-rail-page-toolbar="">
      <div className="gl-titlebar">
        <h2>{words.reviews}</h2>
        <span className="gl-result-count" aria-live="polite">
          {count != null && <span className="review-count">{count}</span>}
        </span>
        {origin && (
          <Button
            variant="ghost-muted"
            className="min-w-0"
            size="xs"
            aria-label={msg("Back to {{key}} in Jira", { key: origin.key })}
            onClick={() => openJiraIssue(origin)}
          >
            <JiraIcon />
            <span className="truncate">{origin.key}</span>
          </Button>
        )}
        <ToggleGroup
          className="ml-auto"
          type="single"
          variant="outline"
          size="toolbar-compact"
          aria-label={words.layout}
          value={split ? "split" : "list"}
          onValueChange={(next) => next && toggle(next === "split")}
        >
          <ToggleGroupItem value="list" aria-label={msg("List")}>
            <Hint label={msg("List")}><span className="flex"><List /></span></Hint>
          </ToggleGroupItem>
          <ToggleGroupItem value="split" aria-label={msg("Split view")}>
            <Hint label={msg("Split view")}><span className="flex"><Columns2 /></span></Hint>
          </ToggleGroupItem>
        </ToggleGroup>
        <NewMergeRequest provider={userScope.provider} projectIds={createProjects} accountId={userScope.accountId} />
      </div>
      <div className="gl-state-tabs">
        <RailPageViews<ReviewState>
          label={words.state}
          value={value.state}
          onValueChange={(state) => update({ state })}
          items={[
            { value: "opened", label: t("gitlab.states.open", "Open") },
            { value: "merged", label: t("gitlab.states.merged", "Merged") },
            { value: "closed", label: msg("Closed") },
            { value: "all", label: msg("All") },
          ]}
        />
        <SelectField
          size="xs"
          aria-label={msg("Review queue")}
          value={value.role}
          onValueChange={(role) => update({ role: role as ReviewRole })}
          options={[
            { value: "assigned", label: msg("Assigned to me") },
            { value: "review", label: msg("Review requested") },
            { value: "author", label: msg("Created by me") },
            { value: "all", label: msg("All roles") },
          ]}
        />
      </div>
      <div className="gl-search-line">
        <FilterBar
          input={input}
          scope={userScope}
          rows={rows}
          value={value.filters}
          change={(filters) => update({ filters })}
          text={text}
          search={search}
          label={words.search}
          placeholder={byProject ? words.searchIn : msg("Search title or description")}
        >
          <SavedSearches scope={scope} text={text} options={value} apply={apply} />
        </FilterBar>
        <SelectField
          size="xs"
          value={value.sort}
          aria-label={msg("Sort by")}
          onValueChange={(sort) => update({ sort: sort as Sort })}
          options={[
            { value: "recent", label: msg("Recently updated") },
            { value: "oldest", label: msg("Least recently updated") },
            { value: "created", label: msg("Newest first") },
            ...(userScope.provider === "GitLab" ? [{ value: "title", label: msg("Title A–Z") }] : []),
          ]}
        />
      </div>
    </div>
  );
}
