import { useState } from "react";
import { toast } from "sonner";
import { msg as en } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { DatePicker } from "../../../shared/ui/date-picker";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Field, FieldLabel } from "../../../shared/ui/field";
import { Input } from "../../../shared/ui/input";
import { fromLocalDateTime, toLocalDateTime } from "../../../shared/lib/calendar";
import type { Task } from "../data";
import type { ReviewRequest } from "../ReviewInbox";
import { MarkdownEditor } from "../MarkdownEditor";
import { useReviewCommand } from "../review/review-actions";
import { OptionPicker } from "./OptionPicker";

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
type Toggle = "draft" | "squash" | "removeSourceBranch" | "allowCollaboration" | "discussionLocked";

export function EditDialog({ request, task, settings, close }: Props & { close: () => void }) {
  const [original] = useState({ settings, task });
  const before = original.settings;
  const [next, set] = useState(before);
  const [target, branch] = useState(task.targetBranch ?? "");
  const [milestone, pick] = useState({ id: before.milestoneId, name: task.milestone ?? "" });
  const [description, describe] = useState(task.body);
  const [mergeAfter, schedule] = useState(() => toLocalDateTime(before.mergeAfter));
  const [stateEvent, changeState] = useState("");
  const command = useReviewCommand(request);
  const stale = before.updated !== settings.updated || original.task.headSha !== task.headSha;
  const opened = before.state === "opened";
  const patch: Record<string, unknown> = {};
  if (next.title.trim() !== before.title) patch.title = next.title.trim();
  if (description !== original.task.body) patch.description = description;
  if (target !== (original.task.targetBranch ?? "")) patch.targetBranch = target;
  if (milestone.id !== before.milestoneId) patch.milestoneId = milestone.id;
  if (mergeAfter !== toLocalDateTime(before.mergeAfter)) patch.mergeAfter = fromLocalDateTime(mergeAfter);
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
    <label className="flex w-fit items-center gap-2 text-ui">
      <Checkbox
        checked={next[field]}
        disabled={disabled || command.busy}
        onCheckedChange={(checked) => set({ ...next, [field]: checked === true })}
      />
      {label}
    </label>
  );
  function save() {
    if (stale || !task.headSha || command.busy) return;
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
        <DialogBody className="grid gap-4 py-0.5">
          <Field label={en("Title")} required>
            <Input
              value={next.title}
              maxLength={next.draft ? 248 : 255}
              onChange={(e) => set({ ...next, title: e.target.value })}
            />
          </Field>
          <div className="grid min-w-0 gap-1.5">
            <FieldLabel>{en("Description")}</FieldLabel>
            <MarkdownEditor
              value={description}
              onChange={describe}
              label={en("Description")}
              placeholder={en("Describe the changes…")}
              url={task.url}
              rows={6}
              disabled={command.busy}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {opened && (
              <OptionPicker
                scope={request}
                field="targetBranch"
                value={{ name: target }}
                onChange={(row) => branch(row.name)}
              />
            )}
            <OptionPicker
              scope={request}
              field="milestone"
              value={milestone}
              onChange={(row) => pick({ id: row.id ?? 0, name: row.name })}
            />
            {opened && (
              <div className="grid min-w-0 content-start gap-1.5">
                <FieldLabel>{en("Merge after")}</FieldLabel>
                <DatePicker time aria-label={en("Merge after")} value={mergeAfter} onChange={schedule} disabled={command.busy} />
              </div>
            )}
          </div>
          {opened && (
            <div role="group" aria-label={en("Merge options")} className="grid gap-2">
              <FieldLabel>{en("Merge options")}</FieldLabel>
              {toggle("draft", en("Mark as draft"))}
              {toggle("squash", en("Squash commits when merging"))}
              {toggle("removeSourceBranch", en("Delete source branch when merged"), before.forceRemove)}
              {original.task.fork &&
                toggle(
                  "allowCollaboration",
                  en("Allow commits from members who can merge into the target branch"),
                )}
            </div>
          )}
          <div role="group" aria-label={en("Access and state")} className="grid gap-2">
            <FieldLabel>{en("Access and state")}</FieldLabel>
            {toggle("discussionLocked", en("Limit comments to project members"))}
            {(opened || before.state === "closed") && (
              <label className="flex w-fit items-center gap-2 text-ui">
                <Checkbox
                  checked={!!stateEvent}
                  disabled={command.busy}
                  onCheckedChange={(checked) => changeState(checked ? (opened ? "close" : "reopen") : "")}
                />
                {opened ? en("Close this merge request") : en("Reopen this merge request")}
              </label>
            )}
          </div>
        </DialogBody>
        {(stale || command.error) && (
          <p role="alert" className="text-destructive">
            {stale ? en("The merge request changed. Reopen the editor before saving.") : command.error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={command.busy}>
            {en("Cancel")}
          </Button>
          <Button
            disabled={
              command.busy || stale || !next.title.trim() || !Object.keys(patch).length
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
