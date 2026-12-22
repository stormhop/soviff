import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { openCleanup } from "../../../features/workspace-cleanup/cleanup";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../shared/ui/select";

type MergePreview = {
  branch: string;
  targetBranch: string;
  targets: string[];
  head: string;
  targetHead: string;
  commitsAhead: number;
  dirtyFiles: string[];
  blockedReason: string;
};

export function WorkspaceMergeDialog({ workspace, close }: { workspace: Workspace; close: () => void }) {
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [merged, setMerged] = useState(false);
  const [error, setError] = useState("");
  const preview = useQuery({
    queryKey: ["workspace-merge", workspace.id, target],
    enabled: !merged,
    staleTime: 0,
    placeholderData: (previous) => previous,
    queryFn: () => api<MergePreview>("workspace/merge/preview", { id: workspace.id, targetBranch: target }),
  });
  const plan = preview.data;
  async function merge() {
    if (!plan || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("workspace/merge", {
        id: workspace.id,
        targetBranch: plan.targetBranch,
        head: plan.head,
        targetHead: plan.targetHead,
      });
      setMerged(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      void preview.refetch();
    } finally {
      setBusy(false);
    }
  }
  function remove(operation: "archive" | "delete") {
    close();
    openCleanup(operation, [workspace.id]);
  }
  const problem = error || (preview.error ? String(preview.error) : plan?.blockedReason ? msg(plan.blockedReason) : "");
  return (
    <Dialog open onOpenChange={(open) => {
      if (!open && !busy) close();
    }}>
      <DialogContent size="form" aria-describedby={undefined}>
        <DialogTitle>{merged ? msg("Branch merged") : msg("Merge and finish")}</DialogTitle>
        {merged ? (
          <p className="text-sm">
            {msg("{{branch}} is now in {{target}}. You can remove this workspace or keep working in it.", {
              branch: plan?.branch,
              target: plan?.targetBranch,
            })}
          </p>
        ) : (
          <div className="grid gap-3 text-sm">
            <p>
              {msg("Merge {{branch}} into the selected branch. Commits to merge: {{count}}.", {
                branch: plan?.branch ?? workspace.branch,
                count: plan?.commitsAhead ?? 0,
              })}
            </p>
            <Select value={plan?.targetBranch ?? ""} onValueChange={setTarget} disabled={busy || !plan?.targets.length}>
              <SelectTrigger aria-label={msg("Target branch")}>
                <SelectValue placeholder={msg("Choose a branch")} />
              </SelectTrigger>
              <SelectContent>
                {plan?.targets.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
          </div>
        )}
        <DialogFooter>
          {merged ? (
            <>
              <Button type="button" variant="outline" onClick={close}>{msg("Keep workspace")}</Button>
              <Button type="button" variant="outline" onClick={() => remove("archive")}>{msg("Archive")}</Button>
              <Button type="button" onClick={() => remove("delete")}>{msg("Delete workspace…")}</Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" disabled={busy} onClick={close}>{msg("Cancel")}</Button>
              <Button
                type="button"
                disabled={busy || preview.isFetching || !plan || !!plan.blockedReason}
                onClick={() => void merge()}
              >
                {msg("Merge branch")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
