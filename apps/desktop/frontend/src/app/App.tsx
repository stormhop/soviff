import { AppProviders } from "./providers/AppProviders";
import { useRouterStore } from "../shared/router/hash-router";
import { useReviewStore } from "../entities/diff/model/review-store";
import { useSettingsStore } from "../entities/settings/model/settings-store";
import { navigateReview } from "../entities/workspace/model/workspace-actions";
import { useWorkspaceStore } from "../entities/workspace/model/workspace-store";
import { useAgentPageColumns } from "../pages/agent/ui/AgentPage";
import { useReviewPageColumns } from "../pages/review/ui/ReviewPage";
import { useSettingsPageColumns } from "../pages/settings/ui/SettingsPage";
import { useWelcomeColumns } from "../pages/welcome/ui/WelcomePage";
import { ComparisonDialog } from "../features/revision-picker/ui/ComparisonDialog";
import { CommandPalette } from "../widgets/command-palette/ui/CommandPalette";
import { AppShell } from "../shared/ui/AppShell";
import type { ToastItem } from "../shared/ui/Toast";

function dismissToast(id: string) {
  const workspace = useWorkspaceStore.getState();
  if (id === "main-toast") workspace.setToast("");
  else workspace.dismissUndoToast(id);
}

function AppRoot() {
  const screen = useRouterStore((s) => s.route.screen);
  const frameMode = useSettingsStore((s) => s.settings.frameMode);
  const codeFontSize = useSettingsStore((s) => s.settings.codeFontSize);
  const undoToasts = useWorkspaceStore((s) => s.undoToasts);
  const toast = useWorkspaceStore((s) => s.toast);
  const revisionsOpen = useWorkspaceStore((s) => s.revisionsOpen);
  const setRevisionsOpen = useWorkspaceStore((s) => s.setRevisionsOpen);
  const welcomeBusy = useWorkspaceStore((s) => s.welcomeBusy);
  const query = useReviewStore((s) => s.query);
  const reviewError = useReviewStore((s) => s.error);
  const setReviewError = useReviewStore((s) => s.setError);

  const welcomeColumns = useWelcomeColumns();
  const reviewColumns = useReviewPageColumns();
  const settingsColumns = useSettingsPageColumns();
  const agentColumns = useAgentPageColumns();

  const columns =
    screen === "welcome"
      ? welcomeColumns
      : screen === "review"
        ? reviewColumns
        : screen === "settings"
          ? settingsColumns
          : agentColumns;

  const toastItems: ToastItem[] = toast ? [{ id: "main-toast", text: toast }] : [];

  return (
    <AppShell
      columns={columns}
      frame={frameMode}
      codeFontSize={codeFontSize}
      toasts={[...undoToasts, ...toastItems]}
      onDismissToast={dismissToast}
      overlays={
        <>
          <CommandPalette />
          {revisionsOpen && (
            <ComparisonDialog
              query={query}
              busy={welcomeBusy}
              error={reviewError}
              close={() => {
                setRevisionsOpen(false);
                setReviewError("");
              }}
              apply={(base, head) => {
                setRevisionsOpen(false);
                navigateReview({ repo: query.repo, mode: "commit", base, head });
              }}
            />
          )}
        </>
      }
    />
  );
}

export function App() {
  return (
    <AppProviders>
      <AppRoot />
    </AppProviders>
  );
}
