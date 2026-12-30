import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, Pencil, Search, X } from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import type { Task } from "../data";
import { formatHostedError } from "../hosted-error";
import type { Detail, Entry, ReviewRequest } from "../ReviewInbox";
import { GitLabLabels } from "./GitLabBits";

export type LabelScope = Pick<ReviewRequest, "provider" | "account" | "spaceId" | "projectId"> & Partial<ReviewRequest>;
export type Label = { name: string; color?: string; description?: string };
type Page = { labels: Label[]; hasMore: boolean };
type Props = { item: Task; request: ReviewRequest };
type Changes = { add: string[]; remove: string[] };

const writeKey = ({ provider, account, name, offset }: ReviewRequest) => [
  "review-inbox",
  "update-labels",
  { provider, account, name, offset },
];

function choices(initial: Label[], selected: Map<string, Label>, loaded: Label[], filter: string) {
  const found = new Map<string, Label>();
  const matches = (label: Label) => label.name.toLowerCase().includes(filter.toLowerCase());
  for (const label of initial) if (matches(label)) found.set(label.name, label);
  for (const label of loaded) found.set(label.name, label);
  for (const label of selected.values()) if (matches(label) && !found.has(label.name)) found.set(label.name, label);
  return [...found.values()];
}

export function useLabelCatalog(scope: LabelScope, query: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["review-inbox", "labels", scope, query],
    queryFn: ({ signal, pageParam }) =>
      api<Page>("hosted/inbox/labels", { ...scope, query, labelPage: pageParam }, signal),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length + 1 : undefined),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
}

export function LabelChoices({ scope, initial, selected, disabled, toggle }: {
  scope: LabelScope;
  initial: Label[];
  selected: Map<string, Label>;
  disabled?: boolean;
  toggle: (label: Label) => void;
}) {
  const [input, search] = useState("");
  const [query, submitSearch] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const text = input.trim();
  const waiting = query !== text;
  useEffect(() => {
    if (!waiting) return;
    const timeout = setTimeout(() => submitSearch(text), 200);
    return () => clearTimeout(timeout);
  }, [text, waiting]);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [query]);
  const catalog = useLabelCatalog(scope, query, !waiting);
  const labels = choices(
    initial,
    selected,
    waiting ? [] : (catalog.data?.pages.flatMap((page) => page.labels) ?? []),
    text,
  );
  return (
    <>
      <div className="relative m-2">
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          density="compact"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              body.current?.querySelector<HTMLButtonElement>('[role="checkbox"]')?.focus();
            }
          }}
          className="w-full pr-7 pl-7"
          placeholder={msg("Search labels")}
          aria-label={msg("Search labels")}
          value={input}
          disabled={disabled}
          onChange={(event) => search(event.target.value)}
        />
        {!!input && (
          <Button
            className="absolute top-1/2 right-1 -translate-y-1/2"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={msg("Clear search")}
            disabled={disabled}
            onClick={() => search("")}
          >
            <X />
          </Button>
        )}
      </div>
      <div className="gl-label-choices scrollbar-sleek" ref={body} aria-busy={catalog.isFetching || waiting}>
        {labels.map((label) => (
          <label key={label.name} className="gl-label-choice">
            <Checkbox
              disabled={disabled}
              checked={selected.has(label.name)}
              onCheckedChange={() => toggle(label)}
              aria-label={label.name}
            />
            <span className="min-w-0">
              <GitLabLabels
                labels={[label.name]}
                colors={label.color ? { [label.name]: label.color } : undefined}
                all
              />
              {label.description && (
                <span className="block truncate text-xs text-muted-foreground">{label.description}</span>
              )}
            </span>
          </label>
        ))}
        {(catalog.isPending || waiting) && !labels.length && <SkeletonRows rows={3} icon />}
        {!waiting && catalog.error && (
          <div role="alert" className="grid gap-2 p-2 text-xs text-destructive">
            {formatHostedError(scope.provider, catalog.error)}
            <Button
              size="xs"
              variant="outline"
              onClick={() => void (catalog.isFetchNextPageError ? catalog.fetchNextPage() : catalog.refetch())}
            >
              {msg("Retry")}
            </Button>
          </div>
        )}
        {!labels.length && !waiting && catalog.isSuccess && (
          <p className="p-3 text-center text-xs text-muted-foreground">
            {text ? msg("No matching labels") : msg("No project labels")}
          </p>
        )}
        {catalog.hasNextPage && !catalog.isFetchNextPageError && !waiting && (
          <Button
            className="w-full"
            variant="ghost-muted"
            size="xs"
            disabled={catalog.isFetching || disabled}
            onClick={() => void catalog.fetchNextPage()}
          >
            {msg("Load more labels")}
          </Button>
        )}
      </div>
    </>
  );
}

function EditLabels({ item, request, close }: Props & { close: () => void }) {
  const client = useQueryClient();
  const [initial] = useState<Label[]>(() =>
    (item.labels ?? []).map((name) => ({ name, color: item.labelColors?.[name] })),
  );
  const [selected, setSelected] = useState(() => new Map(initial.map((label) => [label.name, label])));
  const mutationKey = writeKey(request);
  const save = useMutation({
    mutationKey,
    retry: false,
    networkMode: "always",
    mutationFn: (labelChanges: Changes) =>
      api<{ labels: string[] }>("hosted/inbox/labels/update", { ...request, labelChanges }),
    onError: () =>
      void client.invalidateQueries({ queryKey: ["review-inbox", "labels", request], refetchType: "none" }),
    onSuccess: async ({ labels }) => {
      const { provider, account, name, offset } = request;
      const details = { queryKey: ["review-inbox", "detail", { provider, account, name, offset }] };
      const queues = { queryKey: ["review-inbox", "queue", { provider, account }] };
      await Promise.all([client.cancelQueries(details), client.cancelQueries(queues)]);
      const colors = Object.fromEntries(
        labels.map((label) => [label, selected.get(label)?.color || item.labelColors?.[label] || ""]),
      );
      const patch = (row: Entry) => ({ ...row, labels, labelColors: colors });
      client.setQueriesData<Detail>(details, (prev) => prev && { ...prev, item: patch(prev.item ?? item) });
      client.setQueriesData<Entry[]>(queues, (entries) =>
        entries?.map((row) => (row.repo === name && row.number === offset ? patch(row) : row)),
      );
      void client.invalidateQueries(details);
      void client.invalidateQueries(queues);
      void client.invalidateQueries({ queryKey: ["hosted-reviews"] });
      close();
    },
  });
  const added = [...selected.keys()].filter((name) => !initial.some((label) => label.name === name));
  const removed = initial.filter((label) => !selected.has(label.name)).map((label) => label.name);
  const changed = !!(added.length || removed.length);
  const busy = save.isPending;
  function toggle(label: Label) {
    save.reset();
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(label.name)) next.delete(label.name);
      else next.set(label.name, label);
      return next;
    });
  }
  return (
    <div className="gl-edit-labels">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <h4 className="font-medium">
          {msg("Labels")} <span className="review-count">{selected.size}</span>
        </h4>
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={!selected.size || busy}
          onClick={() => {
            save.reset();
            setSelected(new Map());
          }}
        >
          {msg("Clear selection")}
        </Button>
      </div>
      <LabelChoices scope={request} initial={initial} selected={selected} disabled={busy} toggle={toggle} />
      {save.error && (
        <p role="alert" className="px-3 py-2 text-xs text-destructive">
          {formatHostedError(request.provider, save.error)}
        </p>
      )}
      <div className="flex items-center justify-end gap-2 border-t p-2">
        <Button size="toolbar" variant="ghost-muted" disabled={busy} onClick={close}>
          {msg("Cancel")}
        </Button>
        <Button
          size="toolbar"
          disabled={busy || !changed}
          onClick={() => {
            if (!client.isMutating({ mutationKey })) save.mutate({ add: added, remove: removed });
          }}
        >
          {busy && <LoaderCircle className="animate-spin" />}
          {msg("Save labels")}
        </Button>
      </div>
    </div>
  );
}

export function MergeLabels({ item, request, ready }: Props & { ready: boolean }) {
  const [open, edit] = useState(false);
  const saving = useIsMutating({ mutationKey: writeKey(request) }) > 0;
  return (
    <section className="gl-label-section">
      <div className="gl-label-heading">
        <h3>{msg("Labels")}</h3>
        <Popover
          open={open}
          onOpenChange={(state) => {
            if (!saving) edit(state);
          }}
        >
          <PopoverTrigger asChild>
            <Button size="xs" variant="ghost-muted" aria-label={msg("Edit labels")} disabled={!ready || saving}>
              <Pencil className="size-3" />
              <span className="gl-edit-label">{msg("Edit")}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent tone="panel" align="start" className="gl-label-menu" aria-label={msg("Edit labels")}>
            <EditLabels request={request} item={item} close={() => edit(false)} />
          </PopoverContent>
        </Popover>
      </div>
      <button
        type="button"
        className="gl-current-labels"
        disabled={!ready || saving}
        aria-label={msg("Choose labels")}
        onClick={() => edit(true)}
      >
        {item.labels?.length ? (
          <GitLabLabels labels={item.labels} colors={item.labelColors} all />
        ) : (
          <span className="text-muted-foreground">{msg("None")}</span>
        )}
      </button>
    </section>
  );
}
