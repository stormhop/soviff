import { msg } from "../../../shared/i18n/use-translate";
import { chatNameError } from "../../../entities/session/model/chat-name";
import { useState } from "react";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "../../../shared/ui/dialog";

export function ChatRowDialog({ title: initialTitle, dialog, close, save, projectless }: {
  projectless?: boolean;
  title: string;
  dialog: "rename" | "delete";
  close: () => void;
  save: (title: string) => Promise<unknown>;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const validation = dialog === "rename" ? chatNameError(title) : "";
  async function submit() {
    if (busy || validation) return;
    setBusy(true);
    setError("");
    try {
      await save(title.trim());
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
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
      <DialogContent size="form" aria-describedby={undefined}>
        <DialogTitle>
          {dialog === "rename" ? msg("Rename chat") : msg("Delete chat?")}
        </DialogTitle>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {dialog === "rename" ? (
            <Input
              aria-label={msg("Chat name")}
              autoFocus
              aria-invalid={!!validation}
              value={title}
              onChange={(event) => {
                setError("");
                setTitle(event.target.value);
              }}
            />
          ) : (
            <p className="text-sm">{projectless
              ? msg("Permanently delete “{{title}}”, its history and all files in its chat folder?", { title })
              : <>{msg("Permanently delete “")}{title}{msg("” and its history?")}</>}</p>
          )}
          {(validation || error) && <p role="alert" className="text-destructive">{validation || error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={close}
            >
              {msg("Cancel")}
            </Button>
            <Button
              type="submit"
              variant={dialog === "delete" ? "destructive" : "default"}
              disabled={busy || !!validation}
            >
              {dialog === "rename" ? msg("Save") : msg("Delete chat")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
