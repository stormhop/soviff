import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  CircleUser,
  FilePen,
  GitBranch,
  GitMerge,
  LoaderCircle,
  MessagesSquare,
  Milestone,
  PenLine,
  Search,
  Tag,
  UserCheck,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import { msg } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "../../../shared/ui/popover";
import type { Entry } from "../ReviewInbox";
import { GitLabAvatar } from "./GitLabBits";
import { emptyFilters, isUserField, username, type MergeFilters, type TextFilters } from "./filters";
import { ciOptions, draftOptions, people, useFilterOptions, type FilterField, type FilterOption, type FilterScope } from "./filter-options";

const icons: Record<FilterField, LucideIcon> = {
  author: PenLine,
  assignee: CircleUser,
  reviewer: UserCheck,
  labels: Tag,
  milestone: Milestone,
  sourceBranch: GitBranch,
  targetBranch: GitMerge,
  draft: FilePen,
  ci: Workflow,
  openThreads: MessagesSquare,
};

function fieldNames(provider: string): Record<FilterField, string> {
  return {
    author: msg("Author"),
    assignee: msg("Assignee"),
    reviewer: msg("Reviewer"),
    labels: msg("Label"),
    milestone: msg("Milestone"),
    sourceBranch: msg("Source branch"),
    targetBranch: msg("Target branch"),
    draft: msg("Draft"),
    ci: provider === "GitLab" ? msg("Pipeline") : msg("Checks"),
    openThreads: msg("Open threads"),
  };
}

const labelsOf = (filters: MergeFilters) => filters.labels.split(",").map((label) => label.trim()).filter(Boolean);
const isPerson = (field: FilterField) => field in emptyFilters && isUserField(field as keyof TextFilters);

export function FilterBar({ input, scope, rows, value, change, text, search, label, placeholder, children, issues }: {
  issues?: boolean;
  input: RefObject<HTMLInputElement | null>;
  scope: FilterScope;
  rows: Entry[];
  value: MergeFilters;
  change: (value: MergeFilters) => void;
  text: string;
  search: (value: string) => void;
  label: string;
  placeholder: string;
  children?: ReactNode;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const known = useRef(new Map<string, FilterOption>());
  const [expanded, expand] = useState(false);
  const [field, edit] = useState<FilterField | null>(null);
  const [typed, type] = useState("");
  const [active, setActive] = useState(-1);
  const names = fieldNames(scope.provider);
  const all: FilterField[] = issues ? ["author", "assignee", "labels", "milestone"] : Object.keys(emptyFilters) as FilterField[];
  const found = useFilterOptions(scope, rows, expanded ? field : null, typed, field === "labels" ? labelsOf(value) : []);
  const query = text.trim().toLowerCase();
  const fields = all.filter((key) => (key === "labels" || !value[key]) && (!query || names[key].toLowerCase().startsWith(query)));
  const count = field ? found.options.length : fields.length;
  const index = active < count ? active : -1;
  const hint = !field || found.pending
    ? ""
    : found.error
      ? found.user ? msg("User search unavailable. Enter the full username.") : msg("Could not load values. Type the exact name and press Enter.")
      : count ? "" : typed.trim() ? msg("Press Enter to use “{{value}}”", { value: typed.trim() }) : msg("Type a value");
  const open = expanded && (count > 0 || !!hint || found.pending);

  for (const [login, { name, avatar, url }] of people(rows)) known.current.set(login, { value: login, label: name || login, user: { avatar, url } });

  function reset() {
    edit(null);
    type("");
    setActive(-1);
  }
  function begin(key: FilterField) {
    if (!field && query) search("");
    if (key === "openThreads") {
      change({ ...value, openThreads: true });
      reset();
      return;
    }
    edit(key);
    type("");
    setActive(-1);
    expand(true);
    input.current?.focus({ preventScroll: true });
  }
  function commit(option: FilterOption) {
    if (!field) return;
    const next = isPerson(field) ? username(option.value) : option.value.trim();
    if (!next) return;
    known.current.set(next, option);
    change({ ...value, [field]: field === "labels" ? [...new Set([...labelsOf(value), next])].join(",") : next });
    reset();
    expand(false);
    input.current?.focus({ preventScroll: true });
  }
  function remove(key: FilterField, part?: string) {
    change({ ...value, [key]: key === "labels" && part ? labelsOf(value).filter((name) => name !== part).join(",") : emptyFilters[key] });
    input.current?.focus({ preventScroll: true });
  }

  const tokens = all.flatMap((key): { key: FilterField; part?: string; option?: FilterOption }[] => {
    if (!value[key] || (key === field && key !== "labels")) return [];
    if (key === "openThreads") return [{ key }];
    if (key === "labels") return labelsOf(value).map((part) => ({ key, part, option: known.current.get(part) ?? { value: part, label: part } }));
    const current = String(value[key]);
    const fixed = key === "draft" ? draftOptions() : key === "ci" ? ciOptions(scope.provider) : [];
    return [{ key, option: fixed.find((option) => option.value === current) ?? known.current.get(current) ?? { value: current, label: current } }];
  });

  useLayoutEffect(() => {
    list.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  return (
    <div
      className="gl-search"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        input.current?.focus();
        expand(true);
      }}
    >
      <Search className="size-3.5 shrink-0 text-muted-foreground" />
      {tokens.map(({ key, part, option }) => (
        <span className="gl-token" key={key + (part ?? "")}>
          <button type="button" aria-label={msg("Change filter: {{name}}", { name: names[key] })} disabled={key === "openThreads"} onClick={() => begin(key)}>
            <span>{names[key]}</span>
            {option && (
              <span>
                {isPerson(key) && <GitLabAvatar user={option.value} name={option.label} url={option.user?.url ?? ""} avatar={option.user?.avatar} />}
                {option.color && <i style={{ background: "#" + option.color }} />}
                <span className="truncate">{option.label}</span>
              </span>
            )}
          </button>
          <button type="button" aria-label={msg("Remove filter: {{name}}", { name: names[key] })} onClick={() => remove(key, part)}><X /></button>
        </span>
      ))}
      {field && <span className="gl-token gl-token-draft"><span>{names[field]}</span></span>}
      <Popover open={open} onOpenChange={expand}>
        <PopoverAnchor asChild>
          <Input
            ref={input}
            surface="embedded"
            role="combobox"
            aria-label={field ? names[field] : label}
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-activedescendant={index >= 0 ? id + "-" + index : undefined}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={field ? (isPerson(field) ? msg("Name or @username") : "") : placeholder}
            value={field ? typed : text}
            onChange={(event) => {
              if (field) type(event.target.value);
              else search(event.target.value);
              setActive(-1);
              expand(true);
            }}
            onClick={() => expand(true)}
            onBlur={() => {
              expand(false);
              reset();
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              const empty = field ? !typed : !text;
              if (event.key === "Backspace" && empty && (field || tokens.length)) {
                if (field) reset();
                else remove(tokens.at(-1)!.key, tokens.at(-1)!.part);
              } else if (event.key === "Escape" && (open || field)) {
                if (field) reset();
                else expand(false);
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                if (!open) expand(true);
                else if (count) setActive(event.key === "ArrowDown" ? (index + 1) % count : index < 1 ? count - 1 : index - 1);
              } else if (event.key === "Enter" && !field) {
                if (open && index >= 0) begin(fields[index]);
                else expand(false);
              } else if (event.key === "Enter" && field) {
                const exact = found.options.find((option) => option.value.toLowerCase() === username(typed).toLowerCase());
                const option = found.options[index] ?? exact ?? (found.options.length === 1 && !found.pending ? found.options[0] : undefined);
                commit(option ?? { value: typed, label: typed.trim() });
              } else return;
              event.preventDefault();
              event.stopPropagation();
            }}
          />
        </PopoverAnchor>
        <PopoverContent
          tone="menu"
          id={id}
          ref={list}
          role="listbox"
          aria-label={field ? names[field] : msg("Filters")}
          aria-busy={found.pending || undefined}
          align="start"
          className="gl-filter-options scrollbar-sleek"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target === input.current) event.preventDefault();
          }}
        >
          {field
            ? found.options.map((option, i) => (
                <button key={option.value} type="button" role="option" id={id + "-" + i} tabIndex={-1} aria-selected={index === i} data-active={index === i || undefined} onPointerMove={() => setActive(i)} onClick={() => commit(option)}>
                  {option.user && <GitLabAvatar user={option.value} name={option.label} url={option.user.url} avatar={option.user.avatar} />}
                  {option.color && <i style={{ background: "#" + option.color }} />}
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {option.detail && <small className="max-w-[50%] truncate">{option.detail}</small>}
                </button>
              ))
            : fields.map((key, i) => {
                const Icon = icons[key];
                return (
                  <button key={key} type="button" role="option" id={id + "-" + i} tabIndex={-1} aria-selected={index === i} data-active={index === i || undefined} onPointerMove={() => setActive(i)} onClick={() => begin(key)}>
                    <Icon />
                    <span className="flex-1">{names[key]}</span>
                    {(key === "ci" || key === "openThreads") && <small>{msg("on this page")}</small>}
                  </button>
                );
              })}
          {found.pending && field && (
            <div role="status" className="gl-filter-hint"><LoaderCircle className="size-3.5 animate-spin" />{msg("Searching…")}</div>
          )}
          {hint && <div role="status" className="gl-filter-hint">{hint}</div>}
        </PopoverContent>
      </Popover>
      {(text || tokens.length > 0) && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={msg("Clear search and filters")}
          onClick={() => {
            search("");
            change(emptyFilters);
            input.current?.focus();
          }}
        >
          <X />
        </Button>
      )}
      {children}
    </div>
  );
}
