import { useState } from "react";
import { isCLIProvider, type Provider } from "../../../entities/provider/model/types";
import {
  projectNameFromPath,
  providerBadgeMeta,
} from "../../../entities/session/model/types";
import { nativeWindow } from "../../../app/platform";
import { HunkloMark, Icon } from "../../../shared/ui/Icon";
import { Kbd } from "../../../shared/ui/Kbd";
import { Button, Chip, IconButton, ProviderBadge, StatusDot } from "../../../shared/ui/Primitives";
import type { ShellColumn } from "../../../shared/ui/AppShell";

type WelcomeScreenProps = {
  canGoBack: boolean;
  recent: string[];
  activeRepo: string;
  activeBranch?: string;
  activeDirtyCount?: number;
  providers: Provider[];
  providersLoading?: boolean;
  path: string;
  initFolder: string;
  busy: boolean;
  error: string;
  onBack: () => void;
  onPick: () => void;
  onChangePath: (value: string) => void;
  onOpenProject: (folder: string, initialize?: boolean) => void;
  onOpenProviders: (id?: string) => void;
};

export function buildWelcomeColumn({
  canGoBack,
  recent,
  activeRepo,
  activeBranch,
  activeDirtyCount,
  providers,
  providersLoading = false,
  path,
  initFolder,
  busy,
  error,
  onBack,
  onPick,
  onChangePath,
  onOpenProject,
  onOpenProviders,
}: WelcomeScreenProps): ShellColumn {
  return {
    id: "welcome",
    kind: "main",
    toolbar: (
      <>
        {canGoBack && (
          <IconButton icon="arrowLeft" tip="Back" shortcut="esc" onClick={onBack} />
        )}
        <div className="tb-spacer" />
      </>
    ),
    body: (
      <WelcomeBody
        recent={recent}
        activeRepo={activeRepo}
        activeBranch={activeBranch}
        activeDirtyCount={activeDirtyCount}
        providers={providers}
        providersLoading={providersLoading}
        path={path}
        initFolder={initFolder}
        busy={busy}
        error={error}
        onPick={onPick}
        onChangePath={onChangePath}
        onOpenProject={onOpenProject}
        onOpenProviders={onOpenProviders}
      />
    ),
  };
}

function WelcomeBody({
  recent,
  activeRepo,
  activeBranch,
  activeDirtyCount,
  providers,
  providersLoading = false,
  path,
  initFolder,
  busy,
  error,
  onPick,
  onChangePath,
  onOpenProject,
  onOpenProviders,
}: Omit<WelcomeScreenProps, "canGoBack" | "onBack">) {
  const [showPathInput, setShowPathInput] = useState(!nativeWindow || Boolean(initFolder));

  return (
    <div className="welcome scroll">
      <div className="welcome-inner">
        <div className="welcome-brand">
          <HunkloMark size={44} />
          <div>
            <h1>Open a project</h1>
            <p className="lead welcome-subtitle">
              Review diffs, stage hunks and run coding agents — all locally.
            </p>
          </div>
        </div>

        <button
          type="button"
          className="drop"
          disabled={busy}
          onClick={() => {
            if (nativeWindow) {
              onPick();
            } else {
              setShowPathInput(true);
            }
          }}
        >
          <Icon name="folder" size={18} />
          <span className="grow">
            <b className="foreground">Choose a folder…</b>
            <br />
            <span className="text-small">
              Hunklo finds the Git root, or offers <span className="inline-code">git init</span>.
            </span>
          </span>
          <Kbd keys={["mod", "O"]} box />
        </button>

        {(showPathInput || Boolean(initFolder)) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (path.trim()) onOpenProject(path.trim(), path.trim() === initFolder);
            }}
            className="project-form"
          >
            <div className="project-actions">
              <input
                className="text-input mono fill-space"
                value={path}
                disabled={busy}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(e) => onChangePath(e.target.value)}
                placeholder="/path/to/your/project"
                aria-label="Project folder path"
              />
              <Button variant="primary" type="submit" disabled={!path.trim() || busy}>
                {busy
                  ? "Opening…"
                  : initFolder && path === initFolder
                    ? "Initialize Git & open"
                    : "Open"}
              </Button>
            </div>
            {initFolder && path === initFolder && (
              <div className="project-warning">
                This folder has no Git repository. Click “Initialize Git &amp; open” to run{" "}
                <span className="inline-code">git init</span>.
              </div>
            )}
          </form>
        )}

        {error && (
          <div
            role="alert"
            className="project-error"
          >
            {error}
          </div>
        )}

        {recent.length > 0 && (
          <div>
            <div className="pop-title project-indent">
              Recent
            </div>
            <div className="recent">
              {recent.map((repoPath) => {
                const isCurrent = repoPath === activeRepo;
                return (
                  <button
                    key={repoPath}
                    type="button"
                    className="recent-row"
                    disabled={busy}
                    onClick={() => onOpenProject(repoPath)}
                  >
                    <Icon name="folder" size={16} />
                    <div className="grow shrink-content">
                      <div>{projectNameFromPath(repoPath)}</div>
                      <div className="p">{repoPath}</div>
                    </div>
                    {isCurrent && activeBranch && (
                      <Chip>
                        <Icon name="branch" size={12} />
                        {activeBranch}
                      </Chip>
                    )}
                    {isCurrent && Boolean(activeDirtyCount) && (
                      <Chip tone="amber">{activeDirtyCount} changed</Chip>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(providersLoading || providers.length > 0) && (
          <div>
            <div
              className="pop-title recent-project-heading"
            >
              <span>Agents</span>
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => onOpenProviders()}
              >
                Manage
              </button>
            </div>
            <div className="ready-grid">
              {providersLoading
                ? [0, 1, 2, 3].map((i) => (
                    <div key={i} className="ready">
                      <span className="skel skel-provider-icon" />
                      <div className="grow skel-stack compact-stack">
                        <span className="skel skel-project-label" />
                        <span className="skel skel-project-meta" />
                      </div>
                      <span className="skel skel-status-dot" />
                    </div>
                  ))
                : providers.map((p) => {
                    const meta = providerBadgeMeta(p);
                    const isCli = isCLIProvider(p);
                    const statusLabel = p.ready
                      ? "Ready"
                      : isCli
                        ? "Not installed"
                        : "Key needed";
                    const dotStatus = p.ready ? "done" : isCli ? "error" : "idle";
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className="ready project-link"
                        onClick={() => onOpenProviders(p.id)}
                      >
                        <ProviderBadge brand={meta.brand} mono={meta.mono} tint={meta.tint} />
                        <div className="grow shrink-content">
                          <div>{p.name}</div>
                          <div className="s">{statusLabel}</div>
                        </div>
                        <StatusDot status={dotStatus} />
                      </button>
                    );
                  })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
