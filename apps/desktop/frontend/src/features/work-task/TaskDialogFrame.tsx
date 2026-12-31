import type { FormEvent, ReactNode } from "react";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { useDirty } from "../../widgets/editor/buffers";
import { closeTaskDialog } from "./task-dialogs";
import "./work-task.css";

export function useUnsaved(ids: string[]) {
  return useDirty((state) =>
    [...Object.keys(state.keys), ...Object.keys(state.sections)].some((key) => ids.includes(JSON.parse(key)[0])));
}

export function TaskDialogFrame({ title, description, busy, error, children, footer, onSubmit, size = "form", cancel = true }: {
  title: string;
  description?: ReactNode;
  busy: boolean;
  error: string;
  children?: ReactNode;
  footer: ReactNode;
  onSubmit: () => void;
  size?: "confirm" | "form" | "list";
  cancel?: boolean;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) closeTaskDialog(); }}>
      <DialogContent size={size} busy={busy} scrollable="body" initialFocus={cancel ? "cancel" : undefined} {...(!description && { "aria-describedby": undefined })}>
        <DialogTitle>{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
        <form className="contents" onSubmit={(event: FormEvent) => { event.preventDefault(); onSubmit(); }}>
          <DialogBody className="grid gap-3 py-0.5">
            {children}
            {error && <p role="alert" className="text-xs text-destructive [overflow-wrap:anywhere]">{error}</p>}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" data-dialog-cancel disabled={busy} onClick={closeTaskDialog}>{msg("Cancel")}</Button>
            {footer}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
