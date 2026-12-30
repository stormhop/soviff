import { SettingsStatus } from "../settings/ui/SettingsItem";
import { RefreshButton } from "@/components/ui/refresh-icon";
import { msg } from "../../shared/i18n/use-translate";
import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Check,
  ChevronRight,
  Settings,
  TriangleAlert,
} from "lucide-react";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useProjectIds, useProjectsStore } from "../../entities/project/model/projects-store";
import { useAgentHealth, useProvidersQuery } from "../../shared/api/query-client";
import { useRouterStore } from "../../shared/router/hash-router";
import { api } from "../../shared/api/client";
import { Button } from "../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogHeader,
  DialogDescription,
} from "../../shared/ui/dialog";
import { SpaceServices } from "../settings/ui/spaces/SpaceServices";
import { useActiveSpace } from "../../entities/space/model/spaces";
import { activateProject, AdmissionOptions } from "./ProjectAdmission";
import { showAdmission } from "./admission";
import { SetupTerminal, type SetupSession } from "./SetupTerminal";
import { ThemeLookCardPreview } from "./ThemeLookPreview";
import { OnboardingFooter } from "./OnboardingFooter";
import {
  isRuntimeRunning,
  runtimeDownload,
  runtimePhase,
  useAgentRuntimeAction,
  useAgentRuntimeStatus,
  type RuntimeStatus,
} from "../settings/ui/AgentRuntimeInstall";
import { Progress } from "../../shared/ui/progress";
import { SettingsSegmentedControl } from "../settings/ui/SettingsSegmentedControl";
import { WelcomeHome } from "../welcome/ui/WelcomeHome";
import { isAntigravity, type Provider } from "../../entities/provider/model/types";
import { AgentIcon } from "../../shared/ui/agent-icon";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../shared/ui/tooltip";
import { formatKeys, nativeWindow, osPlatform } from "../../app/platform";
import { useNotificationSoundOptions } from "../../shared/api/notification-sounds";
import { playNotificationSound } from "../activity/use-activity-navigation";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../shared/ui/select";
import "./onboarding.css";

const FoundServers = lazy(() => import("../settings/ui/FoundServers").then((m) => ({ default: m.FoundServers })));

const steps = [
  "Theme",
  "Agents and permissions",
  "Notifications",
  "Integrations",
  "MCP servers",
  "First project",
];
const mcpStep = 4;
const lastStep = steps.length - 1;
const headings = [
  "How should Soviff look?",
  "Which agents do you use?",
  "Notify you when an agent needs you?",
  "Connect code hosting and tasks",
  "Bring your MCP servers",
  "Add your first project",
];
const descriptions = [
  "You can change your theme at any time in Settings.",
  "Soviff works with local CLIs. Choose your default agent and the permissions it gets in a new chat.",
  "Get a desktop notification when a chat needs your input or finishes.",
  "Work with pull requests, CI checks, review comments and issues in Soviff. You can connect these tools later.",
  "Soviff looks for servers in the agents and editors you already use.",
  "A project can be a Git repository or a regular folder. Open one to start working locally.",
];
const initial = { step: 0, done: false, completed: [] as number[] };

export async function openOnboardingWizard(step = 0, clear = false): Promise<boolean> {
  const progress = useSettingsStore.getState().settings.onboarding ?? initial;
  const saved = await useSettingsStore.getState().updateSettings({
    onboarding: {
      ...progress,
      step,
      done: false,
      completed: clear ? [] : progress.completed,
    },
  });
  if (saved) {
    useRouterStore.getState().navigate({ screen: "welcome" });
  }
  return saved;
}

export function OnboardingChecklist({ reset = false }: { reset?: boolean }) {
  const progress = useSettingsStore((s) => s.settings.onboarding) ?? initial;
  const hasProject = useProjectIds().length > 0;
  if (reset)
    return (
      <Button variant="outline" size="sm" onClick={() => void openOnboardingWizard(0, true)}>{msg("Start again")}</Button>
    );
  return (
    <div className="ob-options">
      {steps.map((label, i) => {
        const done = i === lastStep ? hasProject : progress.completed.includes(i);
        return (
          <button key={msg(label)} onClick={() => void openOnboardingWizard(i)}>
            <span>{msg(label)}</span>
            <SettingsStatus tone={done ? "connected" : "neutral"}>{done ? msg("Complete") : msg("To do")}</SettingsStatus>
            <ChevronRight size={16} />
          </button>
        );
      })}
    </div>
  );
}

function ThemeChoices() {
  const theme = useSettingsStore((s) => s.settings.themeMode);
  const language = useSettingsStore((s) => s.settings.uiLanguage);
  const save = useSettingsStore((s) => s.updateSettings);
  const modes = [
    ["light", "Light", "Warm paper for daylight"],
    ["dark", "Dark", "Easy on the eyes at night"],
    ["system", "System", osPlatform === "win" ? "Follow your Windows appearance" : "Follow your macOS appearance"],
  ] as const;
  return (
    <>
      <div className="ob-themes">
        <SettingsSegmentedControl
          ariaLabel={msg("Color mode")}
          value={theme}
          onChange={(themeMode) => void save({ themeMode })}
          options={modes.map(([value, name, hint]) => ({
            value,
            ariaLabel: msg(name),
            label: <>
              <ThemeLookCardPreview mode={value} />
              <strong>{msg(name)}</strong><small>{msg(hint)}</small>
            </>,
          }))}
        />
      </div>
      <h2 className="ob-subtitle">{msg("Interface language")}</h2>
      <SettingsSegmentedControl
        ariaLabel={msg("Interface language")}
        value={language}
        onChange={(uiLanguage) => void save({ uiLanguage })}
        options={[
          { value: "ru", label: "Русский" },
          { value: "en", label: "English" },
          { value: "system", label: msg("System language") },
        ]}
      />
    </>
  );
}

function AgentSignIn({ agent, login }: { agent: Provider; login: (id: string) => void }) {
  const health = useAgentHealth(agent, true);
  if (health.data?.ok)
    return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Check className="size-3" />{msg(" Signed in")}</span>;
  if (health.data?.signInRequired)
    return <Button variant="outline" onClick={() => login(agent.id)}>{msg("Sign in")}</Button>;
  return (
    <RefreshButton variant="ghost" size="xs" pending={health.isFetching} onRefresh={() => health.refetch()}>
      {msg("Check connection")}
    </RefreshButton>
  );
}

const installGuides = {
  codex: "https://developers.openai.com/codex/cli/",
  claude: "https://code.claude.com/docs/en/setup",
  antigravity: "https://antigravity.google/docs/getting-started?tab=cli",
};

function AgentInstall({ name, kind, status, guide }: { name: string; kind: string; status?: RuntimeStatus; guide: string }) {
  const action = useAgentRuntimeAction(kind);
  const running = isRuntimeRunning(status);
  const progress = status && runtimeDownload(status);
  const retry = status?.phase === "failed" || status?.phase === "cancelled";
  const error = status?.error || (action.error instanceof Error ? action.error.message : "");
  return (
    <div className="ob-install">
      {running && status ? (
        <>
          <span role="status" className="text-xs text-muted-foreground tabular-nums">{runtimePhase(status)}</span>
          {progress !== undefined && <Progress className="h-1 w-full" aria-label={name + msg(" download")} value={progress} />}
          <Button
            variant="outline"
            aria-label={msg("Cancel") + " " + name}
            disabled={action.isPending || status.phase === "cancelling"}
            onClick={() => status.operation && action.mutate({ cancel: status.operation })}
          >
            {msg("Cancel")}
          </Button>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {status && (
            <Button
              variant="outline"
              aria-label={(retry ? msg("Try again") : msg("Install")) + " " + name}
              disabled={action.isPending}
              onClick={() => action.mutate("install")}
            >
              {retry ? msg("Try again") : msg("Install")}
            </Button>
          )}
          <a className="text-xs underline" href={guide} target="_blank" rel="noreferrer">{msg("Install guide")}</a>
        </div>
      )}
      {error && <p role="alert" className="text-xs break-words text-destructive">{error}</p>}
    </div>
  );
}

function Agents({ login }: { login: (id: string) => void }) {
  const providers = useProvidersQuery(true);
  const versions = useQuery({
    queryKey: ["settings-agent-versions"],
    queryFn: () => api<Record<string, string>>("settings/agents"),
  });
  const runtimes = useAgentRuntimeStatus();
  const { refetch: refetchProviders } = providers;
  const { refetch: refetchVersions } = versions;
  useEffect(() => {
    const refresh = () => {
      void refetchProviders();
      void refetchVersions();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refetchProviders, refetchVersions]);
  const provider = useSettingsStore((s) => s.settings.provider),
    mode = useSettingsStore((s) => s.settings.agentPermissionDefault),
    save = useSettingsStore((s) => s.updateSettings);
  return (
    <div className="space-y-4">
      <div className="ob-card-grid">
        {(["codex", "claude", "antigravity"] as const).map((kind) => {
          const agent = providers.data?.find((p) => kind === "antigravity" ? isAntigravity(p) : p.kind === kind);
          const label = kind === "antigravity" ? msg("Antigravity") : kind === "claude" ? msg("Claude") : msg("Codex");
          const loginId = kind === "antigravity" ? agent?.id : kind;
          const version = loginId && versions.data?.[loginId];
          const installed = !!agent && (!!version || agent.ready);
          return (
            <div
              className="ob-agent"
              key={kind}
            >
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                <input
                  className="sr-only peer"
                  type="radio"
                  name="default-agent"
                  checked={provider === agent?.id}
                  disabled={!installed}
                  onChange={() =>
                    agent &&
                    void save({
                      provider: agent.id,
                      newWorkspaceAgent: agent.id,
                    })
                  }
                />
                <span className="peer-focus-visible:ring-2">
                  <AgentIcon agent={kind} className="size-[22px]" />
                </span>
                <span>
                  <span className="block text-sm font-medium">{msg(label)}</span>
                  <small className="block text-2xs text-muted-foreground">
                    {versions.isLoading
                      ? msg("Checking installation…")
                      : version || (installed ? msg("Installed") : msg("Not installed"))}
                  </small>
                </span>
              </label>
              {installed ? (
                <AgentSignIn agent={agent} login={login} />
              ) : (
                <AgentInstall
                  name={label}
                  kind={kind === "antigravity" ? "agy" : kind}
                  status={runtimes.data?.[kind === "antigravity" ? "agy" : kind]}
                  guide={installGuides[kind]}
                />
              )}
            </div>
          );
        })}
      </div>
      <h2 className="ob-subtitle">{msg("Default permissions")}</h2>
      <div className="ob-permissions">
        <SettingsSegmentedControl
          ariaLabel={msg("Default permissions")}
          value={mode}
          onChange={(value) => void save({ agentPermissionDefault: value })}
          options={[
            ["ask", "Ask for approval", "Confirm commands and edits"],
            ["accept-edits", "Accept edits", "Allow edits, confirm commands"],
            ["auto", "Approve for me", "Ask before risky actions"],
            ["full-access", "Full access", "Run without confirmation"],
          ].map(([value, name, hint]) => ({
            value, ariaLabel: msg(name),
            label: <><strong>{msg(name)}</strong><small>{msg(hint)}</small></>,
          }))}
        />
      </div>
      {mode === "full-access" && (
        <p className="rounded-lg border border-status-warning-border bg-status-warning-background px-4 py-3 text-xs">{msg("Agents can edit files and run commands without asking. Use this in projects you trust.")}</p>
      )}
    </div>
  );
}

function NotificationSoundPicker() {
  const sound = useSettingsStore((s) => s.settings.notificationSound);
  const options = useNotificationSoundOptions(sound);
  return (
    <Select
      value={sound}
      onValueChange={(value) =>
        void useSettingsStore
          .getState()
          .updateSettings({ notificationSound: value })
      }
    >
      <SelectTrigger
        aria-label={msg("Notification sound")}
        size="sm"
        className="w-56 max-w-full"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {msg(label)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type NotificationPermission = "awaiting-permission" | "enabled" | "blocked" | "unsupported";
const notificationPermissionKey = ["onboarding-notification-permission"];

function NotificationPermissionCard({
  permission,
  busy,
  enableNotifications,
  openSettings,
}: {
  permission: NotificationPermission | "checking";
  busy: boolean;
  enableNotifications?: () => void;
  openSettings: () => void;
}) {
  if (permission === "unsupported") return null;
  if (permission === "checking") {
    return (
      <section role="status" className="rounded-lg border border-border px-4 py-3.5 text-ui text-muted-foreground">{msg("Checking notification permission…")}</section>
    );
  }
  if (permission === "enabled") {
    return (
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border px-4 py-3.5">
        <div role="status" className="flex min-w-0 items-start gap-3">
          <Check className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-medium">
              {enableNotifications ? msg("Notifications are off in Soviff") : msg("Notifications are enabled")}
            </h3>
            <p className="text-ui leading-relaxed text-muted-foreground">{msg(osPlatform === "win" ? "Manage desktop notifications in Windows Settings." : "macOS allows Soviff to send desktop notifications.")}</p>
          </div>
        </div>
        {enableNotifications && (
          <Button size="sm" variant="outline" disabled={busy} onClick={enableNotifications}>{msg("Enable notifications")}</Button>
        )}
      </section>
    );
  }
  const blocked = permission === "blocked";
  return (
    <section
      role={blocked ? "alert" : undefined}
      className={`rounded-lg border px-4 py-3.5 ${blocked ? "border-status-warning-border" : "border-border"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          {blocked ? (
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-status-warning" />
          ) : (
            <BellRing className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          )}
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-medium">
              {blocked ? msg(osPlatform === "win" ? "Windows notifications are disabled" : "macOS is not delivering Soviff notifications") : msg("Allow notifications for Soviff")}
            </h3>
            <p className="max-w-[58ch] text-ui leading-relaxed text-muted-foreground">
              {blocked
                ? msg(osPlatform === "win" ? "Turn on notifications for Soviff in Windows Settings." : "Turn on Allow notifications for Soviff in System Settings.")
                : msg(osPlatform === "win" ? "Allow notifications in Windows Settings." : "Click Allow in the macOS dialog.")}
            </p>
          </div>
        </div>
        <Button size="sm" variant={blocked ? "default" : "outline"} disabled={busy} onClick={openSettings}>
          <Settings className="size-3.5" />{msg(osPlatform === "win" ? "Open Windows Settings" : "Open System Settings")}</Button>
      </div>
    </section>
  );
}

export function OnboardingPage() {
  const progress = useSettingsStore((s) => s.settings.onboarding);
  const queries = useQueryClient();
  const loaded = useSettingsStore((s) => s.loaded);
  const notificationsEnabled = useSettingsStore((s) => s.settings.notificationsEnabled);
  const mcpServers = useSettingsStore((s) => s.settings.mcpServers);
  const count = useProjectIds().length;
  const projectsLoaded = useProjectsStore((s) => s.loaded);
  const [skip, setSkip] = useState(false),
    [session, setSession] = useState<SetupSession | null>(null),
    [message, notify] = useState(""),
    [busy, wait] = useState(false);
  const [testingNotification, setTestingNotification] = useState(false);
  const [notificationTestMessage, setNotificationTestMessage] = useState("");
  const space = useActiveSpace();
  const state = progress ?? initial;
  const step = Math.max(0, Math.min(lastStep, state.step));
  const settingsOpen = useRouterStore((s) => s.route.screen === "settings");
  const wizard = !settingsOpen && !state.done && (!!progress || (projectsLoaded && !count));
  const notificationPermission = useQuery({
    queryKey: notificationPermissionKey,
    queryFn: ({ signal }) =>
      api<NotificationPermission>("notifications/permission", {}, signal),
    enabled: loaded && wizard && step === 2,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) =>
      state.data === "unsupported" || state.dataUpdateCount + state.errorUpdateCount >= 72 ? false : 2500,
    refetchIntervalInBackground: true,
    retry: false,
  });
  async function move(next: number, complete = false, done = false) {
    notify("");
    setNotificationTestMessage("");
    return useSettingsStore.getState().updateSettings({
      onboarding: {
        step: next,
        done,
        completed: complete
          ? [...new Set([...state.completed, step])]
          : state.completed,
      },
    });
  }
  function stepComplete() {
    if (step === 2)
      return (notificationsEnabled && notificationPermission.data === "enabled") || state.completed.includes(2);
    if (step === 3) return !!space && Object.values(space.accounts ?? {}).some(Boolean);
    if (step === mcpStep) return mcpServers.length > 0;
    return true;
  }
  async function login(provider: string) {
    wait(true);
    try {
      setSession(await api<SetupSession>("onboarding/login", { provider }));
    } catch (e) {
      notify(String(e));
    } finally {
      wait(false);
    }
  }
  async function testNotification() {
    notify("");
    setNotificationTestMessage("");
    setTestingNotification(true);
    try {
      if (notificationPermission.data === "unsupported" && nativeWindow) {
        setNotificationTestMessage(msg("Notifications are not supported on this system."));
        return;
      }
      const result = await api<"sent" | "blocked">("notifications/test-onboarding");
      await queries.cancelQueries({ queryKey: notificationPermissionKey });
      if (result === "blocked") {
        queries.setQueryData<NotificationPermission>(notificationPermissionKey, "blocked");
      } else {
        if (!nativeWindow) playNotificationSound();
        if (notificationPermission.data === "unsupported") {
          setNotificationTestMessage("Test notification sent");
        } else {
          queries.setQueryData<NotificationPermission>(notificationPermissionKey, "enabled");
        }
      }
    } catch {
      setNotificationTestMessage(msg("Test notification was not delivered."));
    } finally {
      setTestingNotification(false);
    }
  }
  async function openNotificationSettings() {
    notify("");
    wait(true);
    try {
      await api("notifications/open-settings");
    } catch {
      notify(msg(osPlatform === "win" ? "Could not open Windows Settings." : "Could not open System Settings."));
    } finally {
      wait(false);
    }
  }
  async function enableNotifications() {
    notify("");
    wait(true);
    try {
      if (!(await useSettingsStore.getState().updateSettings({ notificationsEnabled: true }))) {
        notify(msg("Could not enable Soviff notifications."));
      }
    } finally {
      wait(false);
    }
  }
  if (!loaded) return null;
  return (
    <main className="flex h-full items-center justify-center">
      {wizard ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setSkip(true);
          }}
        >
          <DialogContent
            showCloseButton={false}
            aria-describedby="onboarding-description"
            surface="media"
            className="ob-wizard"
            onKeyDown={(event) => {
              if (
                (event.metaKey || event.ctrlKey) &&
                event.key === "Enter" &&
                !event.repeat &&
                !busy &&
                (step < lastStep || count > 0)
              ) {
                event.preventDefault();
                void move(Math.min(step + 1, lastStep), stepComplete(), step === lastStep);
              }
            }}
          >
            <aside className="ob-sidebar">
              <h2>{msg("Welcome to Soviff")}</h2>
              <p>{msg("A couple of minutes to get your agents ready.")}</p>
              <nav aria-label={msg("Setup progress")}>
                {steps.map((label, i) => (
                  <Tooltip key={label}>
                    <TooltipTrigger asChild>
                      <button type="button" aria-label={msg(label)} aria-current={i === step ? "step" : undefined}
                        disabled={busy} onClick={() => void move(i)}>
                        <span className="ob-number" data-done={state.completed.includes(i)}>
                          {state.completed.includes(i) && i !== step ? <Check size={14} /> : i + 1}
                        </span>
                        <span>{msg(label)}</span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{msg(label)}</TooltipContent>
                  </Tooltip>
                ))}
              </nav>
              <div className="ob-later">
                <button disabled={busy} onClick={() => setSkip(true)}>{msg("Set up later")}</button>
                <span>{msg("Your checklist stays in Settings → Onboarding.")}</span>
              </div>
            </aside>
            <div className="ob-main">
              <div className="ob-scroll scrollbar-sleek" key={step}>
                <header>
                  <DialogTitle asChild><h1>{msg(headings[step])}</h1></DialogTitle>
                  <p id="onboarding-description">{msg(descriptions[step])}</p>
                </header>
                {step === 0 ? (
                  <ThemeChoices />
                ) : step === 1 ? (
                  <Agents
                    login={(id) => {
                      if (!busy) void login(id);
                    }}
                  />
                ) : step === 2 ? (
                  <div className="ob-notifications">
                    <div className="ob-examples" aria-label={msg("Notification examples")}>
                      {[
                        ["Pagination · Codex", "Wants to run npm test -- search/pagination", "now"],
                        ["docs-refresh · Claude Code", "Finished: 6 files changed", "2 min"],
                      ].map(([title, detail, age]) => (
                        <div key={title}>
                          <img src="/soviff.png" alt="" />
                          <span><strong>{title}</strong><small>{msg(detail)}</small></span>
                          <small>{msg(age)}</small>
                        </div>
                      ))}
                    </div>
                    {notificationPermission.isError && !notificationPermission.data ? (
                      <p role="status" className="text-ui text-muted-foreground">{msg("Could not check notification permission.")}</p>
                    ) : (
                      <NotificationPermissionCard
                        permission={notificationPermission.data ?? "checking"}
                        busy={busy}
                        enableNotifications={notificationsEnabled ? undefined : () => void enableNotifications()}
                        openSettings={() => void openNotificationSettings()}
                      />
                    )}
                    <section className="ob-notification-controls">
                      <div><h3>{msg("Notification sound")}</h3><NotificationSoundPicker /></div>
                      <div><h3>{msg("Test")}</h3>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy || testingNotification}
                          onClick={() => void testNotification()}
                        >
                          <BellRing className="size-3.5" />{msg("Send test notification")}</Button>
                      </div>
                    </section>
                    {notificationTestMessage && <p role="status">{notificationTestMessage}</p>}
                  </div>
                ) : step === 3 ? (
                  <div className="@container ob-integrations">
                    {space && <SpaceServices space={space} compact />}
                  </div>
                ) : step === mcpStep ? (
                  <div className="ob-mcp">
                    <Suspense fallback={<p className="text-sm text-muted-foreground">{msg("Looking for servers…")}</p>}>
                      <FoundServers servers={mcpServers} onImported={() => notify("")} />
                    </Suspense>
                  </div>
                ) : (
                  <AdmissionOptions cards
                    choose={(m) =>
                      showAdmission(m, async (project) => {
                        if (await move(lastStep, true, true))
                          await activateProject(project);
                      })
                    }
                  />
                )}
                {message && <p role="status">{message}</p>}
              </div>
              <OnboardingFooter
                onSkipStep={step >= 2 && step < lastStep ? () => void move(step + 1) : undefined}
                stepIndex={step}
                stepCount={steps.length}
                onBack={() => void move(step - 1)}
                showPrimary={step < lastStep || count > 0}
                primaryBusy={busy}
                primaryLabel={step < lastStep ? msg("Continue") : msg("Finish setup")}
                shortcutModifierLabel={formatKeys(["mod"])}
                onPrimary={() =>
                  void move(Math.min(lastStep, step + 1), stepComplete(), step === lastStep)
                }
              />
            </div>
          </DialogContent>
        </Dialog>
      ) : (
        <WelcomeHome />
      )}
      {session && (
        <SetupTerminal session={session} close={() => { setSession(null); void queries.invalidateQueries({ queryKey: ["agent-health"] }); }} />
      )}
      <Dialog open={skip} onOpenChange={setSkip}>
        <DialogContent
          showCloseButton={false}
          overlayClassName="z-[120] bg-scrim/35"
          className="z-[130] sm:max-w-[360px]"
        >
          <DialogHeader>
            <DialogTitle>{msg("Skip onboarding?")}</DialogTitle>
            <DialogDescription>{msg("It won't take long!")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setSkip(false);
                void move(step, false, true);
              }}
            >
              {msg("Skip")}
            </Button>
            <Button onClick={() => setSkip(false)}>{msg("No, keep going")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
