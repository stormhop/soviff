import { msg } from "../../shared/i18n/use-translate";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import { apply } from "../../entities/workspace-layout/model/tabs-store";
import { Button } from "../../shared/ui/button";
import { syncWorkspaceTab } from "../tab-group/tab-navigation";
import type { FileDocument } from "./document";

function CloseTab({ tab }: { tab: Tab }) {
  return (
    <Button
      size="xs"
      variant="outline"
      onClick={() => {
        apply(tab.worktreeId, { type: "close", ids: [tab.id] });
        syncWorkspaceTab(tab.worktreeId);
      }}
    >
      {msg("Close tab")}
    </Button>
  );
}

export function MissingFileBanner({ doc, tab, onSave }: { doc: FileDocument; tab: Tab; onSave: () => void }) {
  if (!doc.missing) return null;
  return (
    <div className="editor-toolbar" role="alert">
      <span className="min-w-0 flex-1">
        {doc.dirty ? msg("File deleted from disk. Your unsaved changes are kept here.") : msg("File deleted from disk")}
      </span>
      {doc.dirty ? <Button size="xs" variant="outline" onClick={onSave}>{msg("Save file again")}</Button> : <CloseTab tab={tab} />}
    </div>
  );
}

export function DeletedFile({ tab }: { tab: Tab }) {
  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-sm font-medium text-foreground">{msg("File deleted")}</p>
      <CloseTab tab={tab} />
    </div>
  );
}
