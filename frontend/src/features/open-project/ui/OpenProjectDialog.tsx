import { ArrowUpRight, Cable, ChevronRight, FolderOpen, X } from "lucide-react";
import { WorkspaceDialog } from "../../../shared/ui/WorkspaceDialog";

type OpenProjectDialogProps = {
  nativeWindow: boolean;
  path: string;
  initFolder: string;
  recent: string[];
  busy: boolean;
  error: string;
  onDismiss: () => void;
  onPick: () => void;
  onChangePath: (value: string) => void;
  onOpenProject: (folder: string, initialize?: boolean) => void;
  onConfigureProviders: () => void;
};

export function OpenProjectDialog({
  nativeWindow,
  path,
  initFolder,
  recent,
  busy,
  error,
  onDismiss,
  onPick,
  onChangePath,
  onOpenProject,
  onConfigureProviders,
}: OpenProjectDialogProps) {
  return (
    <WorkspaceDialog label="Open repository" onDismiss={onDismiss}>
      <div className="dialog-heading">
        <span className="dialog-icon">
          <FolderOpen size={21} />
        </span>
        <h2>Open a project</h2>
        <button
          className="icon-button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={onDismiss}
        >
          <X size={18} />
        </button>
      </div>
      {nativeWindow && (
        <button
          className="button primary project-browse"
          data-dialog-focus
          type="button"
          disabled={busy}
          onClick={onPick}
        >
          <FolderOpen size={17} /> Choose folder…
        </button>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onOpenProject(path, path === initFolder);
        }}
      >
        <label htmlFor="repo-path">Repository path</label>
        <div className="path-field">
          <input
            id="repo-path"
            autoFocus={!nativeWindow}
            value={path}
            disabled={busy}
            onChange={(e) => onChangePath(e.target.value)}
            placeholder="/path/to/your/project"
          />
        </div>
        {initFolder && path === initFolder && (
          <p className="project-init-note">
            This folder has no Git repository. Initialize Git here to run an agent and review its changes.
          </p>
        )}
        <button
          className={nativeWindow && !initFolder ? "button" : "button primary"}
          disabled={!path.trim() || busy}
          type="submit"
        >
          {busy
            ? "Opening…"
            : initFolder && path === initFolder
              ? "Initialize Git and open"
              : "Open repository"}
          <ArrowUpRight size={15} />
        </button>
      </form>
      <button className="repo-provider-link" onClick={onConfigureProviders}>
        <Cable size={15} />
        Configure providers
      </button>
      {error && (
        <div role="alert" className="modal-error">
          {error}
        </div>
      )}
      {recent.length > 0 && (
        <div className="recents">
          <span className="section-title">Recent repositories</span>
          {recent.map((p) => (
            <button key={p} disabled={busy} onClick={() => onOpenProject(p)}>
              <FolderOpen size={15} />
              <span>
                <strong>{p.split("/").pop()}</strong>
                <small>{p}</small>
              </span>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      )}
    </WorkspaceDialog>
  );
}
