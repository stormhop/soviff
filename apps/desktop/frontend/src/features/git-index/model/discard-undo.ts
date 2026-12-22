import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { reportError } from "../../../shared/api/activity";
import { api } from "../../../shared/api/client";
import { invalidateRepoQueries, queryClient } from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";

export function offerDiscardUndo(repo: string, workspaceId: string, undoToken: string, count = 1) {
  const store = useWorkspaceStore.getState();
  const id = "discard-undo";
  store.dismissUndoToast(id);
  store.addUndoToast({
    id,
    text: msg("Changes discarded in {{count}} files", { count, defaultValue_one: "Changes discarded in {{count}} file" }),
    actionLabel: msg("Undo"),
    onAction: () => {
      void api("git/discard/undo", { repo, workspaceId, undoToken })
        .catch(reportError)
        .finally(() => {
          void invalidateRepoQueries(repo);
          void queryClient.invalidateQueries({ queryKey: ["combined-diff", workspaceId] });
        });
    },
  });
}
