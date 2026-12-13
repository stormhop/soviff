import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { currentLanguage } from "../../shared/i18n/language";
import { msg, t } from "../../shared/i18n/use-translate";
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, ChevronsUpDown, GitGraph, History } from "lucide-react";
import { Button } from "../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { cn } from "@/lib/utils";

export type GitHistoryItem = {
  id: string;
  subject: string;
  author: string;
  timestamp: number;
};

export type GitHistory = { ahead: number; behind?: number; branch: boolean; items: GitHistoryItem[] };

export type ChangeScope =
  { kind: "all" } | { kind: "uncommitted" } | { kind: "commit"; commit: GitHistoryItem };

export const ALL_CHANGES: ChangeScope = { kind: "all" };

const COMMIT_FILTER_THRESHOLD = 10;
const MENU_ITEM_SELECTOR = '[role="menuitemradio"], [role="menuitem"]';
const remembered = new Map<string, ChangeScope>();

export function useChangeScope(ws: string) {
  const [scope, set] = useState<{ ws: string; value: ChangeScope }>(() => ({
    ws,
    value: remembered.get(ws) ?? ALL_CHANGES,
  }));
  const value = scope.ws === ws ? scope.value : (remembered.get(ws) ?? ALL_CHANGES);
  const change = (next: ChangeScope) => {
    if (next.kind === "all") remembered.delete(ws);
    else remembered.set(ws, next);
    set({ ws, value: next });
  };
  return [value, change] as const;
}

export function scopeKey(scope: ChangeScope) {
  return scope.kind === "commit" ? "commit:" + scope.commit.id : scope.kind;
}

export function fileCount(count: number) {
  return msg("{{count}} files", { count, defaultValue_one: "{{count}} file" });
}

function commitCount(count: number) {
  return msg("{{count}} commits", { count, defaultValue_one: "{{count}} commit" });
}

export function allScopeDetail(files: number, commitsAhead: number) {
  return commitsAhead > 0 ? fileCount(files) + " · " + commitCount(commitsAhead) : fileCount(files);
}

export function uncommittedScopeDetail(files: number) {
  return files > 0 ? fileCount(files) : msg("None");
}


const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31536000000],
  ["month", 2592000000],
  ["week", 604800000],
  ["day", 86400000],
  ["hour", 3600000],
  ["minute", 60000],
];

export function formatGitHistoryAge(timestamp: number, now = Date.now()) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const delta = timestamp - now;
  for (const [unit, size] of units)
    if (Math.abs(delta) >= size) return new Intl.RelativeTimeFormat(currentLanguage(), { numeric: "auto" }).format(Math.round(delta / size), unit);
  return new Intl.RelativeTimeFormat(currentLanguage(), { numeric: "auto" }).format(Math.round(delta / 1000), "second");
}

export function commitMetaLine(item: GitHistoryItem, now = Date.now()) {
  return [item.id.slice(0, 7), item.author, formatGitHistoryAge(item.timestamp, now)]
    .filter(Boolean)
    .join(" · ");
}

export function filterCommits(items: GitHistoryItem[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (item) =>
      item.subject.toLowerCase().includes(q) ||
      item.id.startsWith(q) ||
      item.author.toLowerCase().includes(q),
  );
}

function ScopeItemText({ title, detail }: { title: string; detail?: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate">{title}</span>
      {detail ? <span className="truncate text-2xs text-muted-foreground">{detail}</span> : null}
    </span>
  );
}

function moveThroughCommitFilter(event: KeyboardEvent<HTMLDivElement>, input: HTMLInputElement | null) {
  if (!input || event.nativeEvent.isComposing || !(event.target instanceof HTMLElement)) return;
  const down = event.key === "ArrowDown";
  if (!down && event.key !== "ArrowUp") return;
  let above: HTMLElement | undefined;
  let below: HTMLElement | undefined;
  for (const item of event.currentTarget.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)) {
    if (item.hasAttribute("data-disabled")) continue;
    if (item.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING) above = item;
    else {
      below = item;
      break;
    }
  }
  const row = event.target.closest(MENU_ITEM_SELECTOR);
  const destination =
    event.target === input
      ? down
        ? below
        : above
      : (down && row === above) || (!down && row === below)
        ? input
        : null;
  if (destination) {
    event.preventDefault();
    event.stopPropagation();
    destination.focus();
  }
}

function ChangeScopeMenuContent({
  scope,
  base,
  changeBase,
  onScopeChange,
  allDetail,
  uncommittedDetail,
  history,
  historyError,
  onOpenGitGraph,
  onRetry,
}: {
  scope: ChangeScope;
  base: string;
  changeBase: () => void;
  onScopeChange: (scope: ChangeScope) => void;
  allDetail: string;
  uncommittedDetail: string;
  history?: GitHistory;
  historyError?: string;
  onOpenGitGraph: () => void;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  const menuWidth = useWorkspaceStore((s) => Math.min(292, s.dockWidth - 16));
  const commits = useMemo(() => history?.items ?? [], [history]);
  const visible = useMemo(() => filterCommits(commits, query), [commits, query]);
  const byId = useMemo(() => new Map(commits.map((item) => [item.id, item])), [commits]);
  const now = Date.now();
  return (
    <DropdownMenuContent
      align="start"
      density="compact"
      collisionPadding={8}
      className="scm-menu"
      style={{ width: menuWidth }}
      data-testid="source-control-change-scope-menu"
      onKeyDownCapture={(event) => moveThroughCommitFilter(event, filterRef.current)}
      onOpenAutoFocus={(event) => {
        const content = event.currentTarget;
        const checked =
          content instanceof HTMLElement ? content.querySelector<HTMLElement>('[aria-checked="true"]') : null;
        if (checked) {
          event.preventDefault();
          checked.focus();
        }
      }}
    >
      <DropdownMenuItem onSelect={changeBase}>
        <span className="flex-1 truncate">{msg("Compare to ")}{base || msg("HEAD")}</span>
        <ChevronsUpDown className="size-3 text-muted-foreground" />
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup
        value={scopeKey(scope)}
        onValueChange={(value) => {
          if (value === "all") onScopeChange(ALL_CHANGES);
          else if (value === "uncommitted") onScopeChange({ kind: "uncommitted" });
          else {
            const commit = byId.get(value.slice("commit:".length));
            if (commit) onScopeChange({ kind: "commit", commit });
          }
        }}
      >
        <DropdownMenuRadioItem value="all" className="items-start">
          <ScopeItemText title={msg("All changes")} detail={allDetail} />
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="uncommitted" className="items-start">
          <ScopeItemText title={msg("Uncommitted")} detail={uncommittedDetail} />
        </DropdownMenuRadioItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{history?.branch ? msg("Commits on this branch") : msg("Recent commits")}</DropdownMenuLabel>
        {commits.length > COMMIT_FILTER_THRESHOLD || query.length > 0 ? (
          <div className="px-1.5 pb-1">
            <input
              ref={filterRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
              }}
              placeholder={msg("Filter commits")}
              aria-label={msg("Filter commits")}
              className="h-6 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring"
            />
          </div>
        ) : null}
        {visible.map((item) => (
          <DropdownMenuRadioItem key={item.id} value={"commit:" + item.id} className="items-start">
            <ScopeItemText title={item.subject} detail={commitMetaLine(item, now)} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {historyError ? (
        <div className="flex items-center gap-2 px-2.5 py-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{historyError}</span>
          <DropdownMenuItem
            className="shrink-0"
            onSelect={(event) => {
              event.preventDefault();
              onRetry();
            }}
          >
            {msg("Retry")}
          </DropdownMenuItem>
        </div>
      ) : visible.length === 0 ? (
        <div className="px-2.5 py-1 text-xs text-muted-foreground">
          {!history
            ? msg("Loading commits…")
            : query.trim()
              ? msg("No matching commits")
              : history.branch
                ? msg("No commits on this branch yet")
                : msg("No commits yet")}
        </div>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onOpenGitGraph}>
        <GitGraph className="size-3.5 text-muted-foreground" />{msg("Older history in Git Graph")}</DropdownMenuItem>
    </DropdownMenuContent>
  );
}

export function ChangeScopeBar({
  compact,
  scope,
  base,
  changeBase,
  onScopeChange,
  count,
  countTitle,
  allDetail,
  uncommittedDetail,
  history,
  historyError,
  onOpenGitGraph,
  onRetry,
  filterRow,
}: {
  compact?: boolean;
  scope: ChangeScope;
  base: string;
  changeBase: () => void;
  onScopeChange: (scope: ChangeScope) => void;
  count?: number;
  countTitle?: string;
  allDetail: string;
  uncommittedDetail: string;
  history?: GitHistory;
  historyError?: string;
  onOpenGitGraph: () => void;
  onRetry: () => void;
  filterRow?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const label = scope.kind === "commit" ? scope.commit.subject : t("sidebar.scope.commit", "Commit");
  const meta = scope.kind === "commit" ? commitMetaLine(scope.commit) : null;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {compact ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={msg("Select commit")}
                data-testid="source-control-change-scope-trigger"
              >
                <History />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{msg("Change scope and history")}</TooltipContent>
        </Tooltip>
      ) : <div
        className="@container/change-scope flex h-[34px] shrink-0 items-center px-3"
        data-testid="source-control-change-scope"
      >
        {filterRow || (
          <div className="scm-scope-options">
            <button type="button" aria-pressed={scope.kind === "all"} aria-label={msg("Show all changes")} onClick={() => onScopeChange(ALL_CHANGES)}>{msg("All changes")}</button>
            <button type="button" aria-pressed={scope.kind === "uncommitted"} onClick={() => onScopeChange({ kind: "uncommitted" })}>{msg("Uncommitted")}</button>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <button
                    aria-label={msg("Select commit")}
                    type="button"
                    aria-pressed={scope.kind === "commit"}
                    data-testid="source-control-change-scope-trigger"
                  >
                    <span className="min-w-0 truncate">{label}</span>
                    <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                  </button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs break-words">
                {label}
                {meta ? <div>{meta}</div> : null}
                {countTitle ? <div>{countTitle}</div> : null}
              </TooltipContent>
            </Tooltip>
            {count !== undefined && countTitle ? <span className="sr-only">{countTitle}</span> : null}
          </div>
        )}
      </div>}
      {open ? (
        <ChangeScopeMenuContent
          scope={scope}
          base={base}
          changeBase={changeBase}
          onScopeChange={onScopeChange}
          allDetail={allDetail}
          uncommittedDetail={uncommittedDetail}
          history={history}
          historyError={historyError}
          onOpenGitGraph={onOpenGitGraph}
          onRetry={onRetry}
        />
      ) : null}
    </DropdownMenu>
  );
}

export function SectionHeader({
  label,
  count,
  countTitle,
  collapsed,
  onToggle,
  actions,
  pinned,
}: {
  label: string;
  count?: ReactNode;
  countTitle?: string;
  collapsed?: boolean;
  onToggle?: () => void;
  actions?: ReactNode;
  pinned?: boolean;
}) {
  const body = (
    <>
      <span className="rs-section-label">{label}</span>
      {count !== undefined ? <span className="rs-count">{count}</span> : null}
      {countTitle ? <span className="sr-only">{countTitle}</span> : null}
    </>
  );
  return (
    <div className="rs-section">
      {onToggle ? (
        <button type="button" className="rs-section-toggle" onClick={onToggle} aria-expanded={!collapsed}>
          <ChevronDown />
          {body}
        </button>
      ) : (
        <div className="rs-section-toggle">{body}</div>
      )}
      {actions ? <div className="rs-section-actions" data-pinned={pinned || undefined}>{actions}</div> : null}
    </div>
  );
}
