import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, CircleCheck, CircleDashed, Pencil } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../../shared/api/client";
import { msg as en } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "../../../shared/ui/command";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Field, FieldLabel } from "../../../shared/ui/field";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import type { Task } from "../data";
import type { ReviewRequest } from "../ReviewInbox";
import { TaskDescription } from "../TaskDescription";
import { formatHostedError } from "../hosted-error";
import { useReviewCommand } from "../review/review-actions";

export type MergeSettings = {
  title: string;
  state: string;
  updated: string;
  draft: boolean;
  squash: boolean;
  removeSourceBranch: boolean;
  forceRemove: boolean;
  discussionLocked: boolean;
  allowCollaboration: boolean;
  mergeAfter: string;
  milestoneId: number;
  baseSha: string;
  startSha: string;
};

type Props = { request: ReviewRequest; task: Task; settings: MergeSettings };
type Choice = { id?: number; name: string };
type Toggle = "draft" | "squash" | "removeSourceBranch" | "allowCollaboration" | "discussionLocked";

function Destination({
  request,
  field,
  value,
  onChange,
}: {
  request: ReviewRequest;
  field: "targetBranch" | "milestone";
  value: Choice;
  onChange: (choice: Choice) => void;
}) {
  const [open, show] = useState(false);
  const [search, find] = useState("");
  const branch = field === "targetBranch";
  const label = branch ? en("Target branch") : en("Milestone");
  const choices = useQuery({
    queryKey: ["review-options", request, field, search.trim()],
    queryFn: ({ signal }) =>
      api<Choice[]>("hosted/inbox/options", { ...request, id: field, query: search.trim() }, signal),
    enabled: open,
    retry: false,
    staleTime: 30_000,
  });
  const choose = (item: Choice) => {
    onChange(item);
    show(false);
    find("");
  };
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <FieldLabel>{label}</FieldLabel>
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger asChild>
          <Button variant="outline" aria-label={label} className="min-w-0 justify-between">
            <span className="truncate">{value.name || en("None")}</span>
            <ChevronDown />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" tone="panel" className="w-72 p-0">
          <Command shouldFilter={false}>
            <CommandInput
              value={search}
              onValueChange={find}
              placeholder={branch ? en("Search branches") : en("Search milestones")}
            />
            <CommandList>
              {!branch && (
                <CommandItem onSelect={() => choose({ id: 0, name: "" })}>{en("None")}</CommandItem>
              )}
              {choices.data?.map((row) => (
                <CommandItem key={row.id || row.name} value={row.name} onSelect={() => choose(row)}>
                  <span className="truncate">{row.name}</span>
                  {row.name === value.name && <Check className="ml-auto" />}
                </CommandItem>
              ))}
              {choices.error ? (
                <p className="p-3 text-xs text-destructive" role="alert">
                  {formatHostedError("GitLab", choices.error)}
                </p>
              ) : (
                <CommandEmpty>{choices.isPending ? en("Loading…") : en("No matches")}</CommandEmpty>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function localDate(value: string) {
  if (!value) return "";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function EditDialog({ request, task, settings, close }: Props & { close: () => void }) {
  const [original] = useState({ settings, task });
  const before = original.settings;
  const [next, set] = useState(before);
  const [target, branch] = useState(task.targetBranch ?? "");
  const [milestone, pick] = useState({ id: before.milestoneId, name: task.milestone ?? "" });
  const [description, describe] = useState(task.body);
  const [mergeAfter, schedule] = useState(() => localDate(before.mergeAfter));
  const [stateEvent, changeState] = useState("");
  const command = useReviewCommand(request);
  const stale = before.updated !== settings.updated || original.task.headSha !== task.headSha;
  const opened = before.state === "opened";
  const patch: Record<string, unknown> = {};
  if (next.title.trim() !== before.title) patch.title = next.title.trim();
  if (description !== original.task.body) patch.description = description;
  if (target !== (original.task.targetBranch ?? "")) patch.targetBranch = target;
  if (milestone.id !== before.milestoneId) patch.milestoneId = milestone.id;
  const invalidDate = !!mergeAfter && !Number.isFinite(Date.parse(mergeAfter));
  if (!invalidDate && mergeAfter !== localDate(before.mergeAfter))
    patch.mergeAfter = mergeAfter ? new Date(mergeAfter).toISOString() : "";
  for (const field of [
    "draft",
    "squash",
    "removeSourceBranch",
    "allowCollaboration",
    "discussionLocked",
  ] as const) {
    if (before[field] !== next[field]) patch[field] = next[field];
  }
  if (stateEvent) patch.stateEvent = stateEvent;
  const toggle = (field: Toggle, label: string, disabled = false) => (
    <label className="flex items-center gap-2 text-ui">
      <Checkbox
        checked={next[field]}
        disabled={disabled}
        onCheckedChange={(checked) => set({ ...next, [field]: checked === true })}
      />
      {label}
    </label>
  );
  function save() {
    if (stale || !task.headSha || command.busy || invalidDate) return;
    command.submit(
      { kind: "edit", expectedSha: task.headSha, mergeEdit: { ...patch, updated: before.updated } },
      () => {
        close();
        toast.success(en("Merge request updated"));
      },
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !command.busy) close();
      }}
    >
      <DialogContent
        scrollable="body"
        busy={command.busy}
        className="max-w-[680px]"
        aria-describedby={undefined}
      >
        <DialogTitle>
          {en("Edit merge request")} <span className="font-normal text-muted-foreground">{task.id}</span>
        </DialogTitle>
        <DialogBody className="grid gap-4">
          <Field label={en("Title")}>
            <Input
              value={next.title}
              maxLength={next.draft ? 248 : 255}
              onChange={(e) => set({ ...next, title: e.target.value })}
            />
          </Field>
          {opened && toggle("draft", en("Mark as draft"))}
          <TaskDescription value={description} change={describe} />
          <div className="grid gap-3 sm:grid-cols-2">
            {opened && (
              <Destination
                request={request}
                field="targetBranch"
                value={{ name: target }}
                onChange={(row) => branch(row.name)}
              />
            )}
            <Destination
              request={request}
              field="milestone"
              value={milestone}
              onChange={(row) => pick({ id: row.id ?? 0, name: row.name })}
            />
          </div>
          {opened && (
            <div className="grid gap-2.5 border-t pt-3">
              <strong className="text-ui">{en("Merge options")}</strong>
              {toggle("squash", en("Squash commits when merging"))}
              {toggle("removeSourceBranch", en("Delete source branch when merged"), before.forceRemove)}
              {original.task.fork &&
                toggle(
                  "allowCollaboration",
                  en("Allow commits from members who can merge into the target branch"),
                )}
              <Field label={en("Merge after (local time)")}>
                <Input
                  type="datetime-local"
                  value={mergeAfter}
                  aria-invalid={invalidDate}
                  onChange={(event) => schedule(event.target.value)}
                />
                {invalidDate && (
                  <span role="alert" className="text-destructive">
                    {en("Choose a valid merge date")}
                  </span>
                )}
              </Field>
            </div>
          )}
          <div className="grid gap-2.5 border-t pt-3">
            {toggle("discussionLocked", en("Limit comments to project members"))}
            {(opened || before.state === "closed") && (
              <label className="flex items-center gap-2 text-ui">
                <Checkbox
                  checked={!!stateEvent}
                  onCheckedChange={(checked) => changeState(checked ? (opened ? "close" : "reopen") : "")}
                />
                {opened ? en("Close this merge request") : en("Reopen this merge request")}
              </label>
            )}
          </div>
          {(stale || command.error) && (
            <p role="alert" className="text-destructive">
              {stale ? en("The merge request changed. Reopen the editor before saving.") : command.error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={command.busy}>
            {en("Cancel")}
          </Button>
          <Button
            disabled={
              command.busy || stale || invalidDate || !next.title.trim() || !Object.keys(patch).length
            }
            onClick={save}
          >
            {stateEvent === "close"
              ? en("Save and close")
              : stateEvent === "reopen"
                ? en("Save and reopen")
                : en("Save changes")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MergeSettingsActions(props: Props) {
  const { task, request, settings } = props;
  const [editing, edit] = useState(false);
  const action = useReviewCommand(request);
  const label = settings.draft ? en("Mark as ready") : en("Mark as draft");
  const disabled = action.busy || !task.headSha;
  return (
    <>
      {settings.state === "opened" && (
        <Button
          size="xs"
          variant="outline"
          aria-label={label}
          disabled={disabled}
          onClick={() => {
            action.submit({
              kind: "edit",
              expectedSha: task.headSha!,
              mergeEdit: { updated: settings.updated, draft: !settings.draft },
            });
          }}
        >
          {settings.draft ? <CircleCheck /> : <CircleDashed />}
          <span className="gl-agent-label">{label}</span>
        </Button>
      )}
      <Button
        size="xs"
        variant="outline"
        aria-label={en("Edit merge request")}
        disabled={disabled}
        onClick={() => {
          action.reset();
          edit(true);
        }}
      >
        <Pencil />
        <span className="gl-agent-label">{en("Edit")}</span>
      </Button>
      {action.error && (
        <p className="gl-edit-error" role="alert">
          {action.error}
        </p>
      )}
      {editing && <EditDialog {...props} close={() => edit(false)} />}
    </>
  );
}
