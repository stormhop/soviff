import { create } from "zustand";
import { nativeWindow } from "../../app/platform";
import { api } from "../../shared/api/client";
import { locateProject } from "../../shared/api/workspaces";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Input } from "../../shared/ui/input";

const initial = { projectId: "", path: "", error: "", busy: false };
const useLocator = create(() => initial);

async function chooseFolder(id: string, path?: string) {
  if (useLocator.getState().busy) return;
  useLocator.setState({ busy: true, error: "" });
  try {
    const selected = path ?? await api<string>("pick");
    if (selected) await locateProject(id, selected);
    useLocator.setState(initial);
  } catch (reason) {
    const error = reason instanceof Error ? reason.message : String(reason);
    useLocator.setState({ projectId: id, error, busy: false });
  }
}

export function requestProjectLocate(projectId: string) {
  if (nativeWindow) void chooseFolder(projectId);
  else useLocator.setState({ ...initial, projectId });
}

export function ProjectFolderLocator() {
  const { projectId, path, busy, error } = useLocator();
  if (!projectId) return null;
  const close = () => {
    if (!busy) useLocator.setState(initial);
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent size="form" aria-describedby={undefined}>
        <DialogTitle>{msg("Locate project folder")}</DialogTitle>
        <form className="grid gap-3" onSubmit={(event) => {
          event.preventDefault();
          void chooseFolder(projectId, path.trim());
        }}>
          <Input
            autoFocus
            aria-label={msg("Project folder path")}
            placeholder={msg("Project folder path")}
            value={path}
            onChange={(event) => useLocator.setState({ path: event.target.value })}
            disabled={busy}
          />
          {error && <p role="alert">{msg(error)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>{msg("Cancel")}</Button>
            {nativeWindow && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => void chooseFolder(projectId)}>
                {msg("Browse…")}
              </Button>
            )}
            <Button type="submit" disabled={busy || !path.trim()}>{msg("Locate folder")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
