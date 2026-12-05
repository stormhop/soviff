import { msg } from "../../../shared/i18n/use-translate";
import { lazy, Suspense, useState } from "react";
import emojiRegex from "emoji-regex";
import shortcodes from "emojibase-data/en/shortcodes/emojibase.json";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { updateWorkspace } from "../../../shared/api/workspaces";
import { Dialog, DialogContent, DialogTitle } from "../../../shared/ui/dialog";
import {useSettingsStore} from "../../../entities/settings/model/settings-store";
import { workspaceStatusDefinitions } from "../../../entities/workspace/model/workspace-statuses";
const EmojiPicker = lazy(() => import("emoji-picker-react"));

let shortcodeIndex: Map<string, string> | undefined;
export function displayName(name: string) {
  return name.replace(/:([a-z0-9_+-]+):/gi, (original, code: string) => {
    if (!shortcodeIndex) {
      shortcodeIndex = new Map();
      for (const [hex, aliases] of Object.entries(shortcodes)) {
        const emoji = String.fromCodePoint(...hex.split("-").map((n) => parseInt(n, 16)));
        for (const alias of typeof aliases === "string" ? [aliases] : aliases)
          shortcodeIndex.set(alias, emoji);
      }
    }
    return shortcodeIndex.get(code.toLowerCase()) ?? original;
  });
}
export function EditWorkspaceDetails({ workspace, close }: { workspace: Workspace; close: () => void }) {
  const settings = useSettingsStore((s) => s.settings);
  const statuses = workspaceStatusDefinitions(settings, [workspace.workspaceStatus]).filter((status) => !status.hidden);
  const title = displayName(workspace.displayName);
  const first = title.match(emojiRegex())?.[0];
  const initialEmoji = first && title.startsWith(first) ? first : "";
  const [emoji, setEmoji] = useState(initialEmoji);
  const [name, setName] = useState(title.slice(initialEmoji.length).trim());
  const [comment, setComment] = useState(workspace.comment);
  const [status, setStatus] = useState(workspace.workspaceStatus ?? "");
  const [links, setLinks] = useState(workspace.linkedItems ?? []);
  const [picker, setPicker] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await updateWorkspace(workspace.id, {
        displayName: [emoji, displayName(name.trim())].filter(Boolean).join(" "),
        comment,
        workspaceStatus: status,
        linkedItems: links,
      });
      close();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent size="form" scrollable aria-describedby={undefined}>
        <DialogTitle>{msg("Edit Workspace Details")}</DialogTitle>
        <form
          className="ws-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label>{msg("Name")}<input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </label>
          <div>
            <button type="button" onClick={() => setPicker(!picker)}>
              {emoji || msg("Choose emoji")}
            </button>
            {emoji && (
              <button type="button" onClick={() => setEmoji("")}>{msg("Remove emoji")}</button>
            )}
          </div>
          {picker && (
            <Suspense fallback={msg("Loading emojis…")}>
              <EmojiPicker
                width="100%"
                height={280}
                onEmojiClick={(e) => {
                  setEmoji(e.emoji);
                  setPicker(false);
                }}
              />
            </Suspense>
          )}
          <label>{msg("Comment")}<input value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <label>{msg("Workspace status")}<input list="workspace-status-options" value={status} onChange={(event) => setStatus(event.target.value)} />
            <datalist id="workspace-status-options">
              {statuses.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </datalist>
          </label>
          <fieldset>
            <legend>{msg("Linked work")}</legend>
            {["Reviews", "Issues & tasks"].map((heading, i) => (
              <div key={heading}>
                <small>{msg(heading)}</small>
                {links
                  .filter((l) => /review|pull|merge|^(pr|mr)$/i.test(l.type) === !i)
                  .map((l) => (
                    <div key={[l.provider, l.type, l.identifier, l.number].join("-")}>
                      {l.title || l.identifier || "#" + l.number}
                      <button type="button" onClick={() => setLinks(links.filter((item) => item !== l))}>{msg("Remove")}</button>
                    </div>
                  ))}
              </div>
            ))}
          </fieldset>
          {error && <div role="alert">{error}</div>}
          <footer>
            <button type="button" onClick={close}>{msg("Cancel")}</button>
            <button disabled={busy || !name.trim()}>{msg("Save")}</button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
