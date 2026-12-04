import { Checkbox } from "@/components/ui/checkbox";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useDirty } from "../../widgets/editor/buffers";
import { api } from "../../shared/api/client";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "../../shared/ui/dialog";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../shared/ui/dropdown-menu";
import { Button } from "../../shared/ui/button";
import {
  closeCleanup,
  openCleanup,
  useCleanupDialog,
  type PreservedBranch,
  type Plan,
} from "./cleanup";

export function RemovalDialog({
  ids,
  archive,
}: {
  ids: string[];
  archive: boolean;
}) {
  const [children, setChildren] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [details, setDetails] = useState(false);
  const settings = useSettingsStore((s) => s.settings);
  const [force, setForce] = useState(settings.alwaysForceDelete);
  const preview = useQuery({
    queryKey: ["removal", ids, children],
    queryFn: ({ signal }) =>
      api<Plan>(
        "workspace/delete/preview",
        { ids, withChildren: children },
        signal,
      ),
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.rows.some((row) =>
        row.blockers?.includes("Workspace setup in progress"),
      )
        ? 1000
        : false,
    retry: false,
  });
  const rows = preview.data?.rows ?? [];
  const unsaved = useDirty((s) =>
    Object.keys(s.keys).some((key) =>
      rows.some((r) => r.workspace.id === JSON.parse(key)[0]),
    ),
  );
  const verb = archive ? "Archive" : "Delete";
  const label =
    verb +
    " " +
    (rows.length === 1
      ? rows[0].workspace.displayName
      : (rows.length || ids.length) + " workspaces") +
    "?";
  const hookFailed = archive && error.includes("Archive script failed");
  async function submit() {
    if (!preview.data || busy || unsaved) return;
    setBusy(true);
    try {
      const result = await api<{
        branches: string[];
        preserved: PreservedBranch[];
        remaining?: string[];
        failure?: string;
      }>("workspace/" + (archive ? "archive" : "delete"), {
        ids,
        withChildren: children,
        forceRemoval: !archive && force,
        skipHook: hookFailed,
        id: rows.find((r) =>
          error.startsWith("Error: " + r.workspace.displayName + ":"),
        )?.workspace.id,
        lossToken: preview.data.token,
      });
      if (result.remaining?.length) {
        toast.error(result.failure);
        openCleanup(archive ? "archive" : "delete", result.remaining);
      } else closeCleanup();
      if (result.branches.length)
        toast("Workspace branches preserved", {
          action: {
            label:
              "Review " +
              result.branches.length +
              (result.branches.length === 1 ? " Branch" : " Branches"),
            onClick: () =>
              useCleanupDialog.setState({ branches: result.preserved }),
          },
        });
    } catch (e) {
      setError(String(e));
      if (!archive && /modified|untracked|submodule|--force/i.test(String(e)))
        setForce(true);
      await preview.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) closeCleanup();
      }}
    >
      <DialogContent
        size={ids.length > 1 ? "list" : "confirm"}
        scrollable
        busy={busy}
        initialFocus="cancel"
        aria-describedby={undefined}
        className="hk-removal"
      >
        <DialogTitle>{label}</DialogTitle>
        <p>
          {archive
            ? "Remove the worktree folder and keep its branch."
            : "Remove the worktree folder. Branches with unmerged commits will be kept."}
        </p>
        <div className="hk-loss-list">
          {rows.map((r) => (
            <section key={r.workspace.id}>
              <strong>
                {rows.length > 1 ? r.workspace.displayName : r.workspace.branch}
              </strong>
              {!!r.changes?.length && (
                <div>
                  Uncommitted changes <b>{r.changes.length}</b>
                  {details && <pre>{r.changes.join("\n")}</pre>}
                </div>
              )}
              {!!r.ignored?.length && (
                <div>
                  Local-only files will be deleted
                  <pre>{r.ignored.join("\n")}</pre>
                </div>
              )}
              {!!r.ahead && <div>Unpushed commits: {r.ahead}</div>}
              {!!r.submodules?.length && (
                <div>Submodules: {r.submodules.join(", ")}</div>
              )}
              {r.blockers?.map((b) => (
                <div key={b}>{b}</div>
              ))}
              {r.unknown && <div>{r.unknown}</div>}
            </section>
          ))}
        </div>
        {rows.some((r) => r.changes?.length) && (
          <button onClick={() => setDetails(!details)}>
            {details ? "Hide details" : "Show details"}
          </button>
        )}
        {!archive && rows.some((r) => r.children.length) && (
          <label>
            <Checkbox
              checked={!children}
              onCheckedChange={() => setChildren(!children)}
            />{" "}
            Keep children
          </label>
        )}
        <p>
          {archive || !settings.deleteWorkspaceChats
            ? "Chats are kept in history."
            : "Chats will also be deleted."}
        </p>
        {unsaved && <p role="alert">Unsaved editor buffer</p>}
        {(error || preview.error) && (
          <p role="alert">{error || String(preview.error)}</p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            data-dialog-cancel
            disabled={busy}
            onClick={closeCleanup}
          >
            Cancel
          </Button>
          <div className="inline-flex">
            <Button
              variant="destructive"
              className={archive ? undefined : "rounded-r-none"}
              disabled={
                busy ||
                unsaved ||
                preview.isFetching ||
                !rows.length ||
                rows.some((r) => r.blockers?.length || r.unknown)
              }
              onClick={() => void submit()}
            >
              {busy
                ? "Working…"
                : hookFailed
                  ? "Archive anyway"
                  : !archive && force
                    ? "Force delete"
                    : verb}
            </Button>
            {!archive && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="destructive"
                    size="icon-sm"
                    className="h-auto rounded-l-none border-l border-white/25"
                    disabled={busy}
                    aria-label="Deletion options"
                  >
                    <ChevronDown className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {["Delete", "Force delete", "Always force delete"].map(
                    (item, i) => (
                      <DropdownMenuItem
                        key={item}
                        onSelect={() => {
                          setForce(i !== 0);
                          if (i === 2)
                            void useSettingsStore
                              .getState()
                              .updateSettings({ alwaysForceDelete: true })
                              .catch((e) => setError(String(e)));
                        }}
                      >
                        {item}
                      </DropdownMenuItem>
                    ),
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
