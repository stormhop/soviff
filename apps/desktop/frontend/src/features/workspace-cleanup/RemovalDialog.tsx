import { msg } from "../../shared/i18n/use-translate";
import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useState } from "react";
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
  const [runScripts, setRunScripts] = useState(false);
  const [trustScripts, setTrustScripts] = useState(false);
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
    placeholderData: (previous, previousQuery) =>
      JSON.stringify(previousQuery?.queryKey[1]) === JSON.stringify(ids) ? previous : undefined,
  });
  const rows = preview.data?.rows ?? [];
  const hasUnknown = rows.some((r) => Boolean(r.unknown));
  useEffect(() => {
    if (!archive && hasUnknown) setForce(true);
  }, [archive, hasUnknown]);
  const unsaved = useDirty((s) =>
    [...Object.keys(s.keys), ...Object.keys(s.sections)].some((key) =>
      rows.some((r) => r.workspace.id === JSON.parse(key)[0]),
    ),
  );
  const verb = archive ? msg("Archive") : msg("Delete");
  const label =
    verb +
    " " +
    (rows.length === 1
      ? rows[0].workspace.displayName
      : msg("{{count}} workspaces", { count: rows.length || ids.length })) +
    "?";
  const hookFailed = archive && error.includes("Archive script failed");
  const untrusted = archive
    ? rows.filter((r) => r.archiveScript && !r.archiveTrusted)
    : [];
  const hasBlocker = rows.some((r) => Boolean(r.blockers?.length));
  const deleteDisabled =
    busy ||
    unsaved ||
    preview.isFetching ||
    !rows.length ||
    hasBlocker ||
    ((archive || !force) && hasUnknown);
  async function submit() {
    if (!preview.data || preview.isPlaceholderData || busy || unsaved) return;
    setError("");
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
        skipUntrustedArchive: !runScripts,
        archiveHashes: runScripts ? untrusted.map((r) => r.archiveHash) : [],
        trustArchive: runScripts && trustScripts,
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
        toast(msg("Workspace branches preserved"), {
          action: {
            label:
              msg("Review ") +
              result.branches.length +
              (result.branches.length === 1 ? msg(" Branch") : msg(" Branches")),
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
            ? msg("Remove the worktree folder and keep its branch.")
            : msg("Remove the worktree folder. Branches with unmerged commits will be kept.")}
        </p>
        <div className="hk-loss-list">
          {rows.map((r) => (
            <section key={r.workspace.id}>
              <strong>
                {rows.length > 1 ? r.workspace.displayName : r.workspace.branch}
              </strong>
              {!!r.changes?.length && (
                <div>{msg("Uncommitted changes ")}<b>{r.changes.length}</b>
                  {details && <pre>{r.changes.join("\n")}</pre>}
                </div>
              )}
              {!!r.ignored?.length && (
                <div>{msg("Local-only files will be deleted")}<pre>{r.ignored.join("\n")}</pre>
                </div>
              )}
              {!!r.ahead && <div>{msg("Unpushed commits: ")}{r.ahead}</div>}
              {!!r.submodules?.length && (
                <div>{msg("Submodules: ")}{r.submodules.join(", ")}</div>
              )}
              {r.blockers?.map((b) => (
                <div key={b}>{msg(b)}</div>
              ))}
              {r.unknown && <div>{msg(r.unknown)}</div>}
              {archive && r.archiveScript && !r.archiveTrusted && (
                <div>{msg("Archive script from ")}{r.archiveFile || "soviff.yaml"}{msg(" is not approved")}
                  <pre>{r.archiveScript}</pre>
                </div>
              )}
            </section>
          ))}
        </div>
        {rows.some((r) => r.changes?.length) && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="self-start"
            onClick={() => setDetails(!details)}
          >
            {details ? msg("Hide details") : msg("Show details")}
          </Button>
        )}
        {!archive && rows.some((r) => r.children.length) && (
          <label>
            <Checkbox
              checked={!children}
              onCheckedChange={() => setChildren(!children)}
            />{" "}{msg("Keep children")}</label>
        )}
        {untrusted.length > 0 && (
          <label>
            <Checkbox
              checked={runScripts}
              onCheckedChange={(v) => {
                setRunScripts(v === true);
                if (v !== true) setTrustScripts(false);
              }}
            />{" "}{msg("Run the archive script")}</label>
        )}
        {untrusted.length > 0 && runScripts && (
          <label>
            <Checkbox
              checked={trustScripts}
              onCheckedChange={(v) => setTrustScripts(v === true)}
            />{" "}{msg("Trust this script for future archives")}</label>
        )}
        <p>
          {archive || !settings.deleteWorkspaceChats
            ? msg("Chats are kept in history.")
            : msg("Chats will also be deleted.")}
        </p>
        {unsaved && <p role="alert">{msg("Unsaved editor buffer")}</p>}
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
            {msg("Cancel")}
          </Button>
          <div className="inline-flex h-8 items-stretch" data-split-button="">
            <Button
              variant="destructive"
              size="sm"
              className={
                "h-8 text-ui" + (archive ? "" : " rounded-r-none")
              }
              disabled={deleteDisabled}
              onClick={() => void submit()}
            >
              {busy
                ? msg("Working…")
                : hookFailed
                  ? msg("Archive anyway")
                  : !archive && force
                    ? msg("Force delete")
                    : verb}
            </Button>
            {!archive && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="destructive"
                    size="icon-sm"
                    className="h-8 w-8 rounded-l-none border-l border-current/25"
                    disabled={busy || preview.isFetching || !rows.length || hasBlocker}
                    aria-label={msg("Deletion options")}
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
                        {msg(item)}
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
