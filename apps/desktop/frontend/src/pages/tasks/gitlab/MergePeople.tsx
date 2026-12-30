import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, Pencil, Search } from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg, t } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { SkeletonRows } from "../../../shared/ui/skeleton";
import type { Task } from "../data";
import { useTaskLink } from "../review/review-links";
import { formatHostedError } from "../hosted-error";
import { formatDuration } from "../jira/time";
import type { Detail, Entry, ReviewRequest } from "../ReviewInbox";
import { GitLabAvatar, GitLabPeople, GitLabPerson } from "./GitLabBits";
import { cardKey, type MergeCard } from "./merge-card";
import { MergeLabels } from "./MergeLabels";
import { userOptions, useUserSearch, type Suggestion, type UserScope } from "./user-search";

type Role = "assignee" | "reviewer";

function usePeopleChange(request: ReviewRequest, role: Role) {
  const client = useQueryClient();
  return useMutation({
    mutationKey: ["review-inbox", "people", role, request],
    networkMode: "always",
    retry: false,
    mutationFn: (ids: string[]) => api<Task>("hosted/inbox/people", { ...request, action: role, ids }),
    onSuccess: async (saved) => {
      const { provider, account, name, offset } = request;
      const detail = { queryKey: ["review-inbox", "detail", request] };
      const queues = { queryKey: ["review-inbox", "queue", { provider, account }] };
      await Promise.all([client.cancelQueries(detail), client.cancelQueries(queues)]);
      const people = { assignees: saved.assignees, reviewers: saved.reviewers };
      const patch = <T extends Task>(row: T): T => ({
        ...row,
        ...people,
        participants: { ...row.participants, ...saved.participants },
      });
      client.setQueriesData<Detail>(detail, (old) =>
        old && { ...old, item: old.item && patch(old.item), reviewers: saved.reviewers ?? [] },
      );
      client.setQueriesData<Entry[]>(queues, (rows) =>
        rows?.map((row) => (row.repo === name && row.number === offset ? patch(row) : row)),
      );
      void client.invalidateQueries(detail);
      void client.invalidateQueries({ queryKey: cardKey(request) });
      void client.invalidateQueries({ queryKey: ["hosted-reviews"] });
    },
  });
}

export function PeopleChoices({
  scope,
  known,
  selected,
  url = "",
  disabled,
  toggle,
}: {
  scope: UserScope;
  known: Suggestion[];
  selected: string[];
  url?: string;
  disabled?: boolean;
  toggle: (user: string) => void;
}) {
  const [text, setText] = useState("");
  const search = text.trim().replace(/^@/, "").toLowerCase();
  const directory = useUserSearch(scope, search);
  const local = known.filter(([user, { name }]) => !search || user.toLowerCase().includes(search) || name.toLowerCase().includes(search));
  const options = userOptions(local, directory.data).slice(0, 60);
  return (
    <>
      <div className="relative m-2">
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          density="compact"
          className="w-full pl-7"
          placeholder={msg("Search people")}
          aria-label={msg("Search people")}
          value={text}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <div className="gl-label-choices scrollbar-sleek" aria-busy={directory.pending}>
        {options.map(([user, { name, avatar, url: link }]) => (
          <label key={user} className="gl-label-choice">
            <Checkbox
              checked={selected.includes(user)}
              disabled={disabled}
              aria-label={name || user}
              onCheckedChange={() => toggle(user)}
            />
            <GitLabAvatar user={user} name={name || user} url={link || url} avatar={avatar} />
            <span className="min-w-0 truncate">
              {name || user} <span className="text-xs text-muted-foreground">@{user}</span>
            </span>
          </label>
        ))}
        {!options.length && directory.pending && <SkeletonRows rows={3} icon />}
        {!options.length && !directory.pending && (
          <p className="p-3 text-center text-xs text-muted-foreground">
            {directory.error ? msg("Could not load people") : msg("No matching people")}
          </p>
        )}
      </div>
    </>
  );
}

function EditPeople({
  item,
  request,
  role,
  current,
  close,
}: {
  item: Task;
  request: ReviewRequest;
  role: Role;
  current: string[];
  close: () => void;
}) {
  const [selected, setSelected] = useState(current);
  const save = usePeopleChange(request, role);
  const known: Suggestion[] = [...new Set([...current, ...selected, ...Object.keys(item.participants ?? {})])]
    .map((user): Suggestion => [
      user,
      { name: item.participants?.[user]?.name ?? "", avatar: item.participants?.[user]?.avatarUrl, url: item.url },
    ]);
  const changed = selected.length !== current.length || selected.some((user) => !current.includes(user));
  return (
    <div className="gl-edit-labels">
      <PeopleChoices
        scope={{ provider: request.provider, accountId: request.account.siteId, spaceId: request.spaceId, projectId: request.projectId }}
        known={known}
        selected={selected}
        url={item.url}
        disabled={save.isPending}
        toggle={(user) => {
          save.reset();
          setSelected((list) => (list.includes(user) ? list.filter((value) => value !== user) : [...list, user]));
        }}
      />
      {save.error && (
        <p role="alert" className="px-3 py-2 text-xs text-destructive">
          {formatHostedError(request.provider, save.error)}
        </p>
      )}
      <div className="flex items-center justify-end gap-2 border-t p-2">
        <Button size="toolbar" variant="ghost-muted" disabled={save.isPending} onClick={close}>
          {msg("Cancel")}
        </Button>
        <Button size="toolbar" disabled={!changed || save.isPending} onClick={() => save.mutate(selected, { onSuccess: close })}>
          {save.isPending && <LoaderCircle className="animate-spin" />}
          {msg("Save")}
        </Button>
      </div>
    </div>
  );
}

function PeopleSection({
  role,
  title,
  editLabel,
  users,
  item,
  request,
  detail,
  card,
}: {
  role: Role;
  title: string;
  editLabel: string;
  users: string[];
  item: Task;
  request: ReviewRequest;
  detail?: Detail;
  card?: MergeCard;
}) {
  const [open, setOpen] = useState(false);
  const assign = usePeopleChange(request, role);
  const live = ["open", "opened", "draft"].includes(item.state.toLowerCase());
  const pull = detail?.pull;
  const editable = pull ? (role === "assignee" ? pull.canAssign : live && (pull.canWrite || pull.isAuthor)) : !!card && !!detail;
  return (
    <section data-people={role}>
      <div className="gl-label-heading">
        <h3>{title}</h3>
        {editable && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button size="xs" variant="ghost-muted" aria-label={editLabel}>
                <Pencil className="size-3" />
                <span className="gl-edit-label">{msg("Edit")}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent tone="panel" align="start" className="gl-label-menu" aria-label={editLabel}>
              <EditPeople item={item} request={request} role={role} current={pull && role === "reviewer" ? pull.requested ?? [] : users} close={() => setOpen(false)} />
            </PopoverContent>
          </Popover>
        )}
      </div>
      {users.length || !card?.me || !live || !editable ? (
        <GitLabPeople
          item={item}
          users={users}
          approvedBy={detail?.approvedBy}
          members={live && pull ? Object.fromEntries(Object.entries(pull.reviewStates ?? {}).map(([user, state]) =>
            [user, { review: state === "CHANGES_REQUESTED" ? "requested_changes" : state }])) : live ? card?.members : undefined}
          expanded
        />
      ) : (
        <span className="text-muted-foreground">
          {msg("None")} ·{" "}
          <button
            type="button"
            className="text-primary hover:text-primary/80 disabled:opacity-50"
            disabled={assign.isPending}
            onClick={() => assign.mutate([card.me!])}
          >
            {role === "assignee" ? msg("Assign to me") : msg("Review it myself")}
          </button>
        </span>
      )}
      {assign.error && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {formatHostedError(request.provider, assign.error)}
        </p>
      )}
    </section>
  );
}

export function MergePeople({
  item,
  detail,
  request,
  card,
}: {
  item: Task;
  detail?: Detail;
  request: ReviewRequest;
  card?: MergeCard;
}) {
  const follow = useTaskLink();
  const has = (part: MergeCard["unavailable"][number]) => !!card && !card.unavailable.includes(part);
  const profiles = { ...item.participants };
  for (const [user, { name, avatarUrl }] of Object.entries(card?.members ?? {}))
    profiles[user] = { name: name || profiles[user]?.name, avatarUrl: avatarUrl || profiles[user]?.avatarUrl };
  const known = { ...item, participants: profiles };
  const shared = { item: known, request, detail, card };
  const pull = detail?.pull;
  const participants = pull?.participants ?? (has("participants") ? card?.participants : undefined);
  return (
    <aside className="gl-people-panel" aria-label={request.provider === "GitHub" ? msg("Pull request details") : msg("Merge request details")}>
      <PeopleSection role="assignee" title={msg("Assignee")} editLabel={msg("Edit assignees")} users={item.assignees ?? []} {...shared} />
      <PeopleSection
        role="reviewer"
        title={t("gitlab.reviewers", "Reviewers")}
        editLabel={msg("Edit reviewers")}
        users={detail?.reviewers ?? item.reviewers ?? []}
        {...shared}
      />
      <MergeLabels item={item} request={request} ready={!!detail && pull?.canLabel !== false} />
      {(card || pull || item.milestone) && (
        <section data-empty={!item.milestone || undefined}>
          <h3>{msg("Milestone")}</h3>
          {item.milestone || <span className="text-muted-foreground">{msg("None")}</span>}
        </section>
      )}
      {!!pull?.issues?.length && (
        <section>
          <h3>{msg("Linked issues")}</h3>
          <ul className="gl-linked-issues">
            {pull.issues.map((issue) => (
              <li key={issue.url} data-closed={issue.state === "CLOSED" || undefined}>
                <button type="button" onClick={() => follow(issue.url)}>
                  <span className="text-primary">#{issue.number}</span> {issue.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {has("issues") && (
        <section className="gl-issues-section" data-empty={!card!.issues.length || undefined}>
          <h3>{msg("Linked issues")}</h3>
          {card!.issues.length ? (
            <ul className="gl-linked-issues">
              {card!.issues.map((issue) => (
                <li key={issue.url} data-closed={issue.state === "closed" || undefined}>
                  <button type="button" onClick={() => follow(issue.url)}>
                    <span className="text-primary">{issue.id}</span> {issue.title}
                  </button>
                  {issue.closes && <small>{msg("Closes after merge")}</small>}
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-muted-foreground">{msg("None")}</span>
          )}
        </section>
      )}
      {card && (
        <section data-empty={!(card.estimate || card.spent) || undefined}>
          <h3>{msg("Time tracking")}</h3>
          {card.estimate || card.spent ? (
            <span className="tabular-nums">
              {msg("Spent {{spent}}", { spent: formatDuration(card.spent, 0, "en") })}
              {!!card.estimate && (
                <span className="text-muted-foreground"> · {msg("Estimate {{estimate}}", { estimate: formatDuration(card.estimate, 0, "en") })}</span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">{msg("No estimate or time spent")}</span>
          )}
        </section>
      )}
      {!!participants?.length && (
        <section>
          <h3>
            {msg("Participants")} <span className="review-count">{participants.length}</span>
          </h3>
          <span className="gl-participants">
            {participants.map((user) => (
              <GitLabPerson key={user} user={user} item={known} />
            ))}
          </span>
        </section>
      )}
    </aside>
  );
}
