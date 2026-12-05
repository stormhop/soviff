import { msg } from "../../shared/i18n/use-translate";
import { Checkbox } from "@/components/ui/checkbox";
import { useState } from "react";
import { api } from "../../shared/api/client";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "../../shared/ui/dialog";
import { Button } from "../../shared/ui/button";
import { useCleanupDialog, type PreservedBranch } from "./cleanup";

export function PreservedBranches({
  branches,
}: {
  branches: PreservedBranch[];
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const close = () => useCleanupDialog.setState({ branches: undefined });
  async function remove() {
    setBusy(true);
    setError("");
    let pending = branches;
    try {
      for (const id of selected) {
        await api("workspace/branches/remove-preserved", { id });
        pending = pending.filter((b) => b.id !== id);
        useCleanupDialog.setState({ branches: pending });
      }
      if (!pending.length) close();
    } catch (e) {
      setError(String(e));
    } finally {
      setSelected([]);
      setConfirm(false);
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
      <DialogContent
        size="list"
        scrollable
        busy={busy}
        initialFocus="cancel"
        aria-describedby={undefined}
        className="hk-removal"
      >
        <DialogTitle>{msg("Preserved branches")}</DialogTitle>
        <p>
          {confirm
            ? msg("Permanently delete the selected local branches, including any unmerged commits?")
            : msg("These branches remain in their repositories.")}
        </p>
        {branches.map((b) => (
          <label key={b.id}>
            <Checkbox
              checked={selected.includes(b.id)}
              disabled={busy || confirm}
              onCheckedChange={(checked) =>
                setSelected(
                  checked === true
                    ? [...selected, b.id]
                    : selected.filter((id) => id !== b.id),
                )
              }
            />{" "}
            {b.name} · {b.repository}
          </label>
        ))}
        {error && <p role="alert">{error}</p>}
        <DialogFooter>
          <Button
            variant="outline"
            data-dialog-cancel
            disabled={busy}
            onClick={confirm ? () => setConfirm(false) : close}
          >
            {confirm ? msg("Cancel") : msg("Done")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy || !selected.length}
            onClick={() => (confirm ? void remove() : setConfirm(true))}
          >
            {confirm ? msg("Force delete branches") : msg("Delete selected branches…")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
