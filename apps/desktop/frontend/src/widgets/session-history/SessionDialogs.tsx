import { portablePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../shared/ui/dialog";
import type { AgentSession, Row } from "./session-library";

export type DeleteTarget =
  | { kind: "chat"; chat: Extract<Row, { kind: "chat" }> }
  | { kind: "disk"; session: AgentSession };

export function DeleteSessionDialog({
  target,
  error,
  busy,
  onCancel,
  onConfirm,
}: {
  target: DeleteTarget;
  error: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const disk = target.kind === "disk" ? target.session : undefined;
  const title =
    target.kind === "chat" ? target.chat.title : target.session.title;
  const path =
    disk?.agent === "antigravity"
      ? portablePath(disk.path).split("/").slice(0, -3).join("/")
      : disk?.path;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <DialogContent
        role="alertdialog"
        size="confirm"
        initialFocus="cancel"
        busy={busy}
        scrollable
      >
        <DialogTitle>
          {disk ? msg("Move session to Trash") : msg("Delete chat")}
        </DialogTitle>
        <div className="line-clamp-3 text-sm font-medium [overflow-wrap:anywhere]">
          {title}
        </div>
        <DialogDescription>
          {!disk
            ? msg(
                "This permanently deletes the chat from Soviff. Session files on disk are kept.",
              )
            : disk.agent === "antigravity"
              ? msg("The entire Antigravity session folder will move to Trash.")
              : disk.agent === "claude"
                ? msg(
                    "The transcript and its companion folder, if present, will move to Trash.",
                  )
                : msg("The transcript file will move to Trash.")}
          {disk?.chatId && <> {msg("The chat in Soviff will be kept.")}</>}
        </DialogDescription>
        {path && (
          <p className="select-text break-all rounded-md bg-muted p-2 font-mono text-xs">
            {path}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="text-sm text-destructive [overflow-wrap:anywhere]"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            data-dialog-cancel
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            {msg("Cancel")}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {disk ? msg("Move to Trash") : msg("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ImportSessionDialog({
  session,
  workspace,
  error,
  busy,
  onRetry,
  onImport,
  onCancel,
}: {
  session: AgentSession;
  workspace?: string;
  error: string;
  busy: boolean;
  onRetry: () => void;
  onImport: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <DialogContent
        role="alertdialog"
        size="confirm"
        showCloseButton
        initialFocus="cancel"
        busy={busy}
        scrollable
      >
        <DialogTitle>{msg("Import session into this workspace")}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {msg("Could not open the original directory ")}
          {session.cwd}
          {workspace && (
            <>
              {msg(". You can retry or import a copy into")} {workspace}.
            </>
          )}
        </DialogDescription>
        {error && (
          <p
            className="text-sm text-destructive [overflow-wrap:anywhere]"
            role="alert"
          >
            {error}
          </p>
        )}
        <DialogFooter className="flex-wrap">
          <Button
            data-dialog-cancel
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            {msg("Cancel")}
          </Button>
          {workspace && (
            <Button variant="outline" disabled={busy} onClick={onImport}>
              {msg("Import into this workspace")}
            </Button>
          )}
          <Button disabled={busy} onClick={onRetry}>
            {msg("Open original project")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
