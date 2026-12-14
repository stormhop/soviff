import { useId, useState } from "react";
import { CircleDashed, CircleDot, GitPullRequest, X } from "lucide-react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { displayName, splitWorkspaceName } from "../../../entities/workspace/model/workspace-name";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { workspaceStatusDefinitions, workspaceStatusLabel } from "../../../entities/workspace/model/workspace-statuses";
import { WorkspaceStatusIcon } from "../../../entities/workspace/ui/WorkspaceStatusIcon";
import { updateWorkspace } from "../../../shared/api/workspaces";
import { msg, t } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../../../shared/ui/dialog";
import { Hint } from "../../../shared/ui/Hint";
import { Input } from "../../../shared/ui/input";
import { SelectField } from "../../../shared/ui/select";
import { Textarea } from "../../../shared/ui/textarea";
import { WorkspaceEmojiPicker } from "./WorkspaceEmojiPicker";

function initialDetails(workspace: Workspace) {
  return {
    ...splitWorkspaceName(workspace.displayName),
    comment: workspace.comment,
    status: workspace.workspaceStatus ?? "",
    links: workspace.linkedItems ?? [],
  };
}

export function EditWorkspaceDetails({ workspace, close }: { workspace: Workspace; close: () => void }) {
  const formId = useId();
  const nameId = useId();
  const settings = useSettingsStore((s) => s.settings);
  const [initial] = useState(() => initialDetails(workspace));
  const [emoji, setEmoji] = useState(initial.emoji);
  const [name, setName] = useState(initial.name);
  const [comment, setComment] = useState(initial.comment);
  const [status, setStatus] = useState(initial.status);
  const [links, setLinks] = useState(initial.links);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const statuses = workspaceStatusDefinitions(settings, [initial.status]);
  const statusOptions = statuses.filter((item) => !item.hidden || item.id === initial.status).map((item) => ({
    value: item.id,
    label: <><WorkspaceStatusIcon status={item} /><span className="truncate">{workspaceStatusLabel(item)}</span></>,
  }));
  const patch = {
    ...((emoji !== initial.emoji || name.trim() !== initial.name) && {
      displayName: [emoji, displayName(name.trim())].filter(Boolean).join(" "),
    }),
    ...(comment !== initial.comment && { comment }),
    ...(status !== initial.status && { workspaceStatus: status }),
    ...(links !== initial.links && { linkedItems: links }),
  };
  const canSave = !busy && !!name.trim() && Object.keys(patch).length > 0;
  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError("");
    try {
      await updateWorkspace(workspace.id, patch);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }}>
      <DialogContent size="form" busy={busy} className="flex flex-col overflow-hidden" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{msg("Edit Workspace Details")}</DialogTitle>
        </DialogHeader>
        <form
          id={formId}
          className="scrollbar-sleek -m-1 grid min-h-0 gap-3.5 overflow-y-auto p-1"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="grid min-w-0 gap-1.5">
            <label htmlFor={nameId} className="font-medium">{msg("Name")}</label>
            <div className="flex items-center gap-2">
              <WorkspaceEmojiPicker emoji={emoji} onChange={setEmoji} disabled={busy} />
              <Input id={nameId} value={name} onChange={(e) => setName(e.target.value)}
                className="h-8 text-ui" focusFeedback="border" autoFocus required disabled={busy} />
            </div>
          </div>
          <label className="grid min-w-0 gap-1.5">
            <span className="font-medium">{msg("Workspace status")}</span>
            <SelectField
              aria-label={msg("Workspace status")}
              className="w-full min-w-0 [&_[data-slot=select-value]]:min-w-0"
              value={status}
              disabled={busy}
              onValueChange={setStatus}
              options={[
                { value: "", label: <><CircleDashed className="size-3.5" />{msg("Default")}</> },
                ...statusOptions,
              ]}
            />
          </label>
          <label className="grid gap-1.5">
            <span className="font-medium">{t("workspaceDetails.comment", "Comment")}</span>
            <Textarea value={comment} onChange={(event) => setComment(event.target.value)}
              disabled={busy} className="resize-y text-ui" rows={2} placeholder={msg("Add a comment…")} />
          </label>
          {links.length > 0 && (
            <fieldset className="min-w-0">
              <legend className="mb-1.5 font-medium">{msg("Linked work")}</legend>
              <ul className="divide-y divide-border">
                {links.map((link) => {
                  const Icon = /review|pull|merge|^(pr|mr)$/i.test(link.type) ? GitPullRequest : CircleDot;
                  const reference = link.identifier || (link.number ? "#" + link.number : link.provider);
                  const title = link.title || reference;
                  const remove = msg("Remove {{title}}", { title });
                  return (
                    <li key={[link.provider, link.type, link.identifier, link.number].join("-")} className="flex items-center gap-2 py-1">
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      {link.title && <span className="max-w-1/3 truncate text-xs text-muted-foreground">{reference}</span>}
                      <span className="min-w-0 flex-1 truncate">{title}</span>
                      <Hint label={remove}>
                        <Button type="button" variant="ghost-muted-destructive" size="icon-xs" aria-label={remove}
                          disabled={busy} onClick={() => setLinks(links.filter((item) => item !== link))}>
                          <X />
                        </Button>
                      </Hint>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          )}
        </form>
        {error && <div role="alert" className="max-h-20 overflow-y-auto wrap-anywhere text-destructive">{error}</div>}
        <DialogFooter className="mt-0 shrink-0">
          <Button type="button" variant="outline" size="sm" onClick={close} disabled={busy}>{msg("Cancel")}</Button>
          <Button type="submit" form={formId} size="sm" disabled={!canSave}>{busy ? msg("Saving…") : msg("Save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
