import {
  Cable,
  ChevronDown,
  FolderOpen,
  GitBranch,
  GitCompareArrows,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  SquareTerminal,
  Sun,
} from "lucide-react";

type TitlebarProps = {
  repoName: string;
  hasSnapshot: boolean;
  visibleBranch?: string;
  visibleHead?: string;
  tab: string;
  changedCount: number;
  splitDiffOpen: boolean;
  light: boolean;
  onOpenRepo: () => void;
  onSelectAgent: () => void;
  onSelectChanges: () => void;
  onSelectProviders: () => void;
  onToggleSplitDiff: () => void;
  onToggleTheme: () => void;
};

export function Titlebar({
  repoName,
  hasSnapshot,
  visibleBranch,
  visibleHead,
  tab,
  changedCount,
  splitDiffOpen,
  light,
  onOpenRepo,
  onSelectAgent,
  onSelectChanges,
  onSelectProviders,
  onToggleSplitDiff,
  onToggleTheme,
}: TitlebarProps) {
  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <div className="title-brand">
          <span className="brand-icon">
            <img src="/hunklo.png" alt="" className="brand-avatar" />
          </span>
          <strong>Hunklo</strong>
        </div>
        <span className="workspace-path-separator" aria-hidden="true">/</span>
        <button className="repo-picker" onClick={onOpenRepo}>
          <FolderOpen size={14} />
          <strong>{repoName || "Open repository"}</strong>
          <ChevronDown size={12} />
        </button>
        {hasSnapshot && (
          <div className="checkout-indicator" aria-label="Current Git branch">
            <GitBranch size={13} />
            <span className="branch">{visibleBranch}</span>
            {visibleHead && <code className="head-hash">{visibleHead.slice(0, 7)}</code>}
          </div>
        )}
      </div>

      <nav className="workspace-tabs" aria-label="Workspace tabs">
        <button
          aria-current={tab === "agent" ? "page" : undefined}
          onClick={onSelectAgent}
          aria-keyshortcuts="Meta+1 Control+1"
        >
          <SquareTerminal size={14} />
          Agent
        </button>
        <button
          aria-current={tab === "changes" ? "page" : undefined}
          onClick={onSelectChanges}
          aria-keyshortcuts="Meta+2 Control+2"
        >
          <GitCompareArrows size={14} />
          Changes
          {changedCount > 0 && (
            <span className="tab-count" aria-hidden="true">
              {changedCount > 99 ? "99+" : changedCount}
            </span>
          )}
        </button>
        <button
          aria-current={tab === "providers" ? "page" : undefined}
          onClick={onSelectProviders}
        >
          <Cable size={14} />
          Providers
        </button>
      </nav>

      <div className="titlebar-right">
        {tab === "agent" && hasSnapshot && (
          <button
            className={`split-diff-toggle ${splitDiffOpen ? "active" : ""}`}
            aria-label="Toggle split diff"
            aria-pressed={splitDiffOpen}
            aria-keyshortcuts="Meta+D Control+D"
            onClick={onToggleSplitDiff}
          >
            {splitDiffOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
            <span>Diff</span>
            {changedCount > 0 && (
              <span className="tab-count" aria-hidden="true">
                {changedCount > 99 ? "99+" : changedCount}
              </span>
            )}
          </button>
        )}
        <button
          className="icon-button theme-toggle"
          aria-label="Toggle theme"
          aria-pressed={light}
          onClick={onToggleTheme}
        >
          {light ? <Moon size={15} /> : <Sun size={15} />}
        </button>
      </div>
    </header>
  );
}
