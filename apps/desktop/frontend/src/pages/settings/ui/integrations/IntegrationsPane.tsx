import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Github,
  Gitlab,
  LoaderCircle,
  Terminal,
  Unlink,
} from "lucide-react";
import { msg } from "../../../../shared/i18n/use-translate";
import { api } from "../../../../shared/api/client";
import { Button } from "../../../../shared/ui/button";
import { TaskSourceSettings } from "../../../tasks/TrackerSettings";
import { SettingsGroup } from "../SettingsGroup";
import {
  IntegrationCardDetails,
  IntegrationCardPresentationProvider,
  IntegrationCardShell,
  useIntegrationCommandRowClass,
  useIntegrationSubordinateRowClass,
} from "./IntegrationCardShell";
import { JiraIcon } from "./JiraIcon";
import { JiraConnectDialog } from "./JiraConnectDialog";
import type {
  IntegrationCLIState,
  IntegrationCLIStatus,
  JiraActionResult,
  JiraConnectionStatus,
} from "./types";

type DisplayStatus = IntegrationCLIState | "checking";
type VerificationResult = { state: "ok" | "error"; error?: string };

function integrationStatusLabel(status: DisplayStatus): string {
  switch (status) {
    case "connected":
      return msg("Connected");
    case "unavailable":
      return msg("Unavailable");
    case "not-installed":
      return msg("Not installed");
    case "not-authenticated":
      return msg("Not authenticated");
    case "checking":
      return "";
  }
}

function ProviderRow({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      data-settings-row=""
      className="scroll-mt-6 border-t border-border first:border-t-0 [&_.border-t]:border-t-0 [&>*]:-mx-4"
    >
      {children}
    </div>
  );
}

function CLIIntegrationCard({
  provider,
  onLogin,
}: {
  provider: "github" | "gitlab";
  onLogin?: () => void;
}) {
  const isGitHub = provider === "github";
  const [signingIn, setSigningIn] = useState(false);
  const [manualChecking, setManualChecking] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const commandRowClass = useIntegrationCommandRowClass();

  const query = useQuery({
    queryKey: ["integration-cli", provider],
    queryFn: () =>
      api<IntegrationCLIStatus>("integrations/cli-status", { provider }),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

  useEffect(() => {
    if (query.data?.status === "not-authenticated") {
      void query.refetch();
    }
    const onFocus = () => {
      if (query.data?.status === "not-authenticated") {
        void query.refetch();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [query.data?.status, query.refetch]);

  const initialChecking = query.isPending && !query.data;
  const refreshing = manualChecking || (query.isFetching && !initialChecking);
  const status: DisplayStatus = initialChecking
    ? "checking"
    : query.isError
      ? "unavailable"
      : (query.data?.status ?? "unavailable");
  const connected = status === "connected";

  const handleRecheck = () => {
    setLoginError(null);
    setManualChecking(true);
    void Promise.all([
      query.refetch(),
      new Promise((resolve) => setTimeout(resolve, 350)),
    ]).finally(() => setManualChecking(false));
  };

  const handleSignIn = async () => {
    if (onLogin) {
      onLogin();
      return;
    }
    setSigningIn(true);
    setLoginError(null);
    try {
      await api("integrations/cli-login", { provider });
    } catch (error) {
      setLoginError(
        error instanceof Error ? error.message : msg("Could not start sign-in"),
      );
    } finally {
      setSigningIn(false);
    }
  };

  const installUrl = isGitHub
    ? "https://cli.github.com"
    : "https://gitlab.com/gitlab-org/cli#installation";
  const authDocsUrl = isGitHub
    ? "https://cli.github.com/manual/gh_auth_login"
    : "https://gitlab.com/gitlab-org/cli/-/blob/main/docs/source/auth/login.md";
  const cliName = isGitHub ? "gh" : "glab";
  const loginCommand = isGitHub ? "gh auth login" : "glab auth login";

  return (
    <IntegrationCardShell
      icon={
        isGitHub ? (
          <Github className="size-5" />
        ) : (
          <Gitlab className="size-5" />
        )
      }
      name={isGitHub ? "GitHub" : "GitLab"}
      description={
        <>
          {isGitHub
            ? msg("Pull requests, issues, and checks via the")
            : msg("Merge requests, issues, todos, and pipelines via the")}{" "}
          <span className="font-mono text-[11px]">{cliName}</span> {msg("CLI.")}
        </>
      }
      checking={initialChecking || refreshing}
      statusTone={connected ? "connected" : "attention"}
      statusLabel={integrationStatusLabel(status)}
    >
      {!initialChecking && !connected ? (
        <IntegrationCardDetails>
          {status === "unavailable" ? (
            <>
              <p className="text-xs text-muted-foreground">
                {isGitHub
                  ? msg("GitHub CLI status is not available in this runtime yet.")
                  : msg("GitLab CLI status is not available in this runtime yet.")}
              </p>
              <Button
                variant="ghost"
                size="sm"
                disabled={refreshing}
                onClick={handleRecheck}
              >
                {msg("Re-check")}
              </Button>
            </>
          ) : status === "not-installed" ? (
            <>
              <p className="text-xs text-muted-foreground">
                {isGitHub
                  ? msg(
                      "Install the GitHub CLI to enable pull requests, issues, and checks.",
                    )
                  : msg(
                      "Install the GitLab CLI to enable merge requests, issues, and pipelines.",
                    )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" asChild>
                  <a href={installUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="mr-1.5 size-3.5" />
                    {isGitHub
                      ? msg("Install GitHub CLI")
                      : msg("Install GitLab CLI")}
                  </a>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={refreshing}
                  onClick={handleRecheck}
                >
                  {msg("Re-check")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                {isGitHub
                  ? msg(
                      "The GitHub CLI is installed but not authenticated. Run this command in a terminal:",
                    )
                  : msg(
                      "The GitLab CLI is installed but not authenticated. Run this command in a terminal:",
                    )}
              </p>
              <div className={commandRowClass}>
                <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                {loginCommand}
              </div>
              {loginError ? (
                <p role="alert" className="text-xs text-destructive">
                  {loginError}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={signingIn}
                  onClick={() => void handleSignIn()}
                >
                  {signingIn ? (
                    <LoaderCircle className="mr-1.5 size-3.5 animate-spin" />
                  ) : null}
                  {msg("Sign in")}
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <a href={authDocsUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="mr-1.5 size-3.5" />
                    {msg("Learn more")}
                  </a>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={refreshing}
                  onClick={handleRecheck}
                >
                  {msg("Re-check")}
                </Button>
              </div>
            </>
          )}
        </IntegrationCardDetails>
      ) : null}
    </IntegrationCardShell>
  );
}

export function GitHubIntegrationCard({
  onLogin,
}: {
  onLogin?: () => void;
}) {
  return <CLIIntegrationCard provider="github" onLogin={onLogin} />;
}

export function GitLabIntegrationCard({
  onLogin,
}: {
  onLogin?: () => void;
}) {
  return <CLIIntegrationCard provider="gitlab" onLogin={onLogin} />;
}

export function JiraIntegrationCard() {
  const client = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [manualChecking, setManualChecking] = useState(false);
  const [testingSiteId, setTestingSiteId] = useState<string | null>(null);
  const [disconnectingSiteId, setDisconnectingSiteId] = useState<string | null>(
    null,
  );
  const [testResultBySite, setTestResultBySite] = useState<
    Record<string, VerificationResult>
  >({});

  const query = useQuery({
    queryKey: ["integration-jira"],
    queryFn: () => api<JiraConnectionStatus>("integrations/jira/status"),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

  const initialChecking = query.isPending && !query.data;
  const refreshing = manualChecking || (query.isFetching && !initialChecking);
  const connected = Boolean(query.data?.connected);
  const sites = query.data?.sites ?? [];
  const siteCount = sites.length || (connected ? 1 : 0);
  const subordinateRowClass = useIntegrationSubordinateRowClass(
    "flex items-center gap-3",
  );

  const refreshJira = async (withMinDelay = false) => {
    if (withMinDelay) setManualChecking(true);
    try {
      await Promise.all([
        query.refetch(),
        client.invalidateQueries({ queryKey: ["hosted-source", "Jira"] }),
        ...(withMinDelay
          ? [new Promise((resolve) => setTimeout(resolve, 350))]
          : []),
      ]);
    } finally {
      if (withMinDelay) setManualChecking(false);
    }
  };

  const handleDisconnect = async (siteId?: string) => {
    setDisconnectingSiteId(siteId ?? "__all__");
    try {
      await api<JiraConnectionStatus>("integrations/jira/disconnect", {
        id: siteId ?? "",
      });
      setTestResultBySite({});
      await refreshJira();
    } finally {
      setDisconnectingSiteId(null);
    }
  };

  const handleTest = async (siteId: string) => {
    setTestingSiteId(siteId);
    setTestResultBySite((prev) => {
      const next = { ...prev };
      delete next[siteId];
      return next;
    });
    try {
      const result = await api<JiraActionResult>("integrations/jira/test", {
        id: siteId,
      });
      setTestResultBySite((prev) => ({
        ...prev,
        [siteId]: result.ok
          ? { state: "ok" }
          : { state: "error", error: result.error || msg("Connection failed") },
      }));
    } catch (error) {
      setTestResultBySite((prev) => ({
        ...prev,
        [siteId]: {
          state: "error",
          error:
            error instanceof Error ? error.message : msg("Connection failed"),
        },
      }));
    } finally {
      setTestingSiteId(null);
    }
  };

  return (
    <IntegrationCardShell
      settingsSectionId="jira"
      icon={<JiraIcon className="size-5" />}
      name="Jira"
      description={
        connected
          ? siteCount === 1
            ? msg("{{count}} site connected", { count: siteCount })
            : msg("{{count}} sites connected", { count: siteCount })
          : initialChecking
            ? msg("Checking Jira access before showing setup actions.")
            : msg("Browse, create, and start work from Jira Cloud issues.")
      }
      checking={initialChecking || refreshing}
      statusTone={connected ? "connected" : "attention"}
      statusLabel={connected ? msg("Connected") : msg("Not connected")}
      actions={
        !initialChecking ? (
          <Button
            variant={connected ? "outline" : "default"}
            size="sm"
            onClick={() => setDialogOpen(true)}
          >
            {connected ? msg("Add Jira site") : msg("Connect Jira")}
          </Button>
        ) : null
      }
    >
      <IntegrationCardDetails>
        {connected && sites.length > 0 ? (
          <div className="space-y-2">
            {sites.map((site) => {
              const testResult = testResultBySite[site.id];
              const testing = testingSiteId === site.id;
              const disconnecting = disconnectingSiteId === site.id;
              return (
                <div key={site.id} className={subordinateRowClass}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {site.displayName}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {site.siteUrl}
                      {site.email ? ` · ${site.email}` : ""}
                    </p>
                  </div>
                  {testResult?.state === "ok" ? (
                    <span className="flex shrink-0 items-center gap-1 text-xs text-status-success">
                      <CheckCircle2 className="size-3.5" />
                      {msg("Verified")}
                    </span>
                  ) : null}
                  {testResult?.state === "error" ? (
                    <span
                      title={testResult.error}
                      className="flex min-w-0 max-w-[220px] shrink items-center gap-1 truncate text-xs text-destructive"
                    >
                      <AlertCircle className="size-3.5 shrink-0" />
                      <span className="truncate">{testResult.error}</span>
                    </span>
                  ) : null}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleTest(site.id)}
                    disabled={testing || disconnecting}
                  >
                    {testing ? (
                      <>
                        <LoaderCircle className="mr-1.5 size-3.5 animate-spin" />
                        {msg("Testing...")}
                      </>
                    ) : (
                      msg("Test")
                    )}
                  </Button>
                  <button
                    type="button"
                    disabled={disconnecting}
                    onClick={() => void handleDisconnect(site.id)}
                    aria-label={msg("Disconnect {{name}}", {
                      name: site.displayName,
                    })}
                    className="rounded-md p-1 text-muted-foreground/50 transition-colors hover:text-destructive disabled:opacity-50"
                  >
                    <Unlink className="size-3.5" />
                  </button>
                </div>
              );
            })}
            <p className="text-[11px] text-muted-foreground/70">
              {msg(
                "Each connected Jira site has its token stored securely in macOS Keychain.",
              )}
            </p>
          </div>
        ) : connected ? (
          <>
            <p className="text-xs text-muted-foreground">
              {msg(
                "Jira is connected. Re-check if the connected site list looks stale.",
              )}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={refreshing}
                onClick={() => void refreshJira(true)}
              >
                {msg("Re-check")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleDisconnect()}
              >
                {msg("Disconnect")}
              </Button>
            </div>
          </>
        ) : !initialChecking ? (
          <>
            <p className="text-xs text-muted-foreground">
              {msg(
                "Connect a Jira Cloud site with an API token, or a self-hosted Jira with a personal access token or username and password. Credentials are stored locally in macOS Keychain.",
              )}
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={refreshing}
              onClick={() => void refreshJira(true)}
            >
              {msg("Re-check")}
            </Button>
          </>
        ) : null}
      </IntegrationCardDetails>

      <JiraConnectDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onConnected={() => {
          setTestResultBySite({});
          void refreshJira();
        }}
        overlayClassName="z-[110]"
        contentClassName="z-[120]"
      />
    </IntegrationCardShell>
  );
}

export function IntegrationsPane() {
  return (
    <IntegrationCardPresentationProvider value="setup-guide">
      <div className="space-y-8">
        <SettingsGroup
          title={msg("Review providers")}
          description={msg(
            "Connect the source hosts Hunklo can use for pull requests, merge requests, checks, and review status.",
          )}
        >
          <ProviderRow id="github">
            <GitHubIntegrationCard />
          </ProviderRow>
          <ProviderRow id="gitlab">
            <GitLabIntegrationCard />
          </ProviderRow>
        </SettingsGroup>

        <SettingsGroup
          title={msg("Task providers")}
          description={msg(
            "Connect issue trackers Hunklo can use to browse tasks and start workspaces with linked context.",
          )}
        >
          <ProviderRow id="jira">
            <JiraIntegrationCard />
          </ProviderRow>
        </SettingsGroup>

        <SettingsGroup
          id="task-sources"
          title={msg("Task sources")}
          description={msg("Choose which providers appear in Tasks.")}
        >
          <TaskSourceSettings />
        </SettingsGroup>
      </div>
    </IntegrationCardPresentationProvider>
  );
}
