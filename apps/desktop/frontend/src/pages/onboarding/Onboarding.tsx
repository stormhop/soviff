import { msg } from "../../shared/i18n/use-translate";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Check,
  ChevronRight,
  Monitor,
  Moon,
  Settings,
  Sun,
  TriangleAlert,
} from "lucide-react";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useProjectIds } from "../../entities/project/model/projects-store";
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
import {
  GitHubIntegrationCard,
  GitLabIntegrationCard,
  JiraIntegrationCard,
} from "../settings/ui/integrations/IntegrationsPane";
import { activateProject, AdmissionOptions } from "./ProjectAdmission";
import { showAdmission } from "./admission";
import { SetupTerminal, type SetupSession } from "./SetupTerminal";
import { ThemeLookCardPreview, palettes } from "./ThemeLookPreview";
import { OnboardingFooter } from "./OnboardingFooter";
import { SettingsSegmentedControl } from "../settings/ui/SettingsSegmentedControl";
import { WelcomeHome } from "../welcome/ui/WelcomeHome";
import { isAntigravity, type Provider } from "../../entities/provider/model/types";
import { AgentIcon } from "../../shared/ui/agent-icon";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../shared/ui/tooltip";
import { formatKeys, nativeWindow } from "../../app/platform";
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

const steps = [
  "Theme",
  "Agents",
  "Notifications",
  "Integrations",
  "First project",
];
const headings = [
  "Make it feel like home",
  "Pick your default agent",
  "Set up notifications",
  "Connect your tools",
  "Add your first project",
];
const descriptions = [
  "Change any time in Settings.",
  "Select a default agent and the permissions it gets in a new chat.",
  "Get a desktop notification when a chat needs your input or finishes.",
  "Connect a task source to work with issues and pull requests.",
  "Open a repository or folder to start working locally.",
];
const initial = { step: 0, done: false, completed: [] as number[] };

export function countCompletedOnboardingSteps(
  progress: { completed: number[] } | undefined,
  hasProject: boolean,
): number {
  return (
    (progress?.completed.filter((step) => step >= 0 && step < 4).length ?? 0) +
    Number(hasProject)
  );
}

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
      <Button variant="outline" onClick={() => void openOnboardingWizard(0, true)}>{msg("Reset onboarding")}</Button>
    );
  return (
    <div className="ob-options">
      {steps.map((label, i) => {
        const done = i === 4 ? hasProject : progress.completed.includes(i);
        return (
          <button key={msg(label)} onClick={() => void openOnboardingWizard(i)}>
            <span>{msg(label)}</span>
            <small>{done ? msg("Complete") : msg("To do")}</small>
            {done ? <Check size={16} /> : <ChevronRight size={16} />}
          </button>
        );
      })}
    </div>
  );
}

function ThemeChoices() {
  const theme = useSettingsStore((s) => s.settings.themeMode);
  const light = useSettingsStore((s) => s.systemLight);
  const modes = [
    { value: "system", label: msg("System"), icon: Monitor, hint: msg("Match OS") },
    { value: "dark", label: msg("Dark"), icon: Moon, hint: msg("Easy on the eyes") },
    { value: "light", label: msg("Light"), icon: Sun, hint: msg("Bright & crisp") },
  ] as const;
  const save = (themeMode: (typeof modes)[number]["value"]) =>
    void useSettingsStore.getState().updateSettings({ themeMode });
  const base = theme === "system" ? (light ? "light" : "dark") : theme;
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <SettingsSegmentedControl
          size="icon"
          ariaLabel={msg("Color mode")}
          value={theme}
          onChange={save}
          options={modes.map(({ value, label, icon: Icon, hint }) => ({
            value,
            label: <Icon className="size-4" />,
            ariaLabel: label,
            tooltip: label + " · " + hint,
          }))}
        />
        <span className="text-sm text-muted-foreground">
          {modes.find((item) => item.value === theme)?.label}
        </span>
      </div>
      <section className="space-y-2.5">
        <h3 className="text-sm font-medium text-foreground">{msg("Theme")}</h3>
        <div className="flex gap-2 overflow-x-auto p-1">
          {(["dark", "light"] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={mode === base}
              onClick={() => save(mode)}
              className="w-40 shrink-0 rounded-lg border border-border p-1.5 text-left hover:bg-accent/60 aria-pressed:border-foreground/60 aria-pressed:bg-accent"
            >
              <div className="relative h-[4.5rem] overflow-hidden rounded-md border border-border">
                <ThemeLookCardPreview palette={palettes[mode]} />
                {mode === base && (
                  <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-foreground text-background">
                    <Check className="size-2.5" strokeWidth={3} />
                  </span>
                )}
              </div>
              <div className="px-0.5 pt-1.5 text-xs font-medium">
                {mode === "dark" ? msg("Hunklo Dark") : msg("Hunklo Light")}
              </div>
              <div className="px-0.5 text-2xs text-muted-foreground">{msg("Built-in")}</div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function AgentSignIn({ agent, login }: { agent: Provider; login: (id: string) => void }) {
  const health = useAgentHealth(agent, true);
  if (health.data?.ok)
    return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Check className="size-3" />{msg(" Signed in")}</span>;
  if (health.data?.signInRequired)
    return <Button variant="outline" onClick={() => login(agent.id)}>{msg("Sign in")}</Button>;
  return <Button variant="ghost" size="xs" disabled={health.isFetching} onClick={() => void health.refetch()}>
    {health.isFetching ? msg("Checking…") : msg("Check connection")}
  </Button>;
}

function Agents({ login }: { login: (id: string) => void }) {
  const providers = useProvidersQuery(true);
  const versions = useQuery({
    queryKey: ["settings-agent-versions"],
    queryFn: () => api<Record<string, string>>("settings/agents"),
  });
  const provider = useSettingsStore((s) => s.settings.provider),
    mode = useSettingsStore((s) => s.settings.agentPermissionDefault),
    save = useSettingsStore((s) => s.updateSettings);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(["codex", "claude", "antigravity"] as const).map((kind) => {
          const agent = providers.data?.find((p) => kind === "antigravity" ? isAntigravity(p) : p.kind === kind);
          const label = kind === "antigravity" ? msg("Antigravity") : kind === "claude" ? msg("Claude") : msg("Codex");
          const loginId = kind === "antigravity" ? agent?.id : kind;
          const version = loginId && versions.data?.[loginId];
          return (
            <div
              className="ob-agent flex min-h-[54px] items-center gap-2.5 rounded-lg border border-border px-3 py-2.5 has-checked:border-foreground/60 has-checked:bg-accent"
              key={kind}
            >
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                <input
                  className="sr-only peer"
                  type="radio"
                  name="default-agent"
                  checked={provider === agent?.id}
                  disabled={!agent}
                  onChange={() =>
                    agent &&
                    void save({
                      provider: agent.id,
                      newWorkspaceAgent: agent.id,
                    })
                  }
                />
                <span className="grid size-7 place-items-center rounded-md bg-muted peer-focus-visible:ring-2">
                  <AgentIcon agent={kind} className="size-4" />
                </span>
                <span>
                  <span className="block text-sm font-medium">{msg(label)}</span>
                  <small className="block text-[11px] text-muted-foreground">
                    {versions.isLoading
                      ? msg("Checking installation…")
                      : version || msg("Not installed")}
                  </small>
                </span>
              </label>
              {version && agent ? (
                <AgentSignIn agent={agent} login={login} />
              ) : (
                <a
                  className="text-xs underline"
                  href={
                    kind === "codex"
                      ? "https://developers.openai.com/codex/cli/"
                      : kind === "antigravity" ? "https://antigravity.google/docs/getting-started?tab=cli" : "https://code.claude.com/docs/en/setup"
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  {msg("Install")}
                </a>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-6 border-t border-border pt-4">
        <label htmlFor="default-permissions" className="text-sm font-medium">{msg("Default permissions")}</label>
        <Select
          value={mode}
          onValueChange={(value) =>
            void save({ agentPermissionDefault: value })
          }
        >
          <SelectTrigger id="default-permissions" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[
              ["ask", "Ask for approval"],
              ["accept-edits", "Accept edits"],
              ["auto", "Approve for me"],
              ["full-access", "Full access"],
            ].map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {msg(label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
      <SelectContent
        position="popper"
        align="start"
        className="max-h-[min(18rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width)"
      >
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
      <section role="status" className="rounded-lg border border-border px-4 py-3.5 text-[13px] text-muted-foreground">{msg("Checking notification permission…")}</section>
    );
  }
  if (permission === "enabled") {
    return (
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border px-4 py-3.5">
        <div role="status" className="flex min-w-0 items-start gap-3">
          <Check className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-medium">
              {enableNotifications ? msg("Notifications are off in Hunklo") : msg("Notifications are enabled")}
            </h3>
            <p className="text-[13px] leading-relaxed text-muted-foreground">{msg("macOS allows Hunklo to send desktop notifications.")}</p>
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
              {blocked ? msg("macOS is not delivering Hunklo notifications") : msg("Allow notifications for Hunklo")}
            </h3>
            <p className="max-w-[58ch] text-[13px] leading-relaxed text-muted-foreground">
              {blocked
                ? msg("Turn on Allow notifications for Hunklo in System Settings.")
                : msg("Click Allow in the macOS dialog.")}
            </p>
          </div>
        </div>
        <Button size="sm" variant={blocked ? "default" : "outline"} disabled={busy} onClick={openSettings}>
          <Settings className="size-3.5" />{msg("Open System Settings")}</Button>
      </div>
    </section>
  );
}

export function OnboardingPage() {
  const progress = useSettingsStore((s) => s.settings.onboarding);
  const queries = useQueryClient();
  const loaded = useSettingsStore((s) => s.loaded);
  const notificationsEnabled = useSettingsStore((s) => s.settings.notificationsEnabled);
  const count = useProjectIds().length;
  const [skip, setSkip] = useState(false),
    [session, setSession] = useState<SetupSession | null>(null),
    [message, notify] = useState(""),
    [busy, wait] = useState(false);
  const [testingNotification, setTestingNotification] = useState(false);
  const [notificationTestMessage, setNotificationTestMessage] = useState("");
  const state = progress ?? initial;
  const step = Math.max(0, Math.min(4, state.step));
  const wizard = !state.done && (!!progress || !count);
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
    if (step === 3)
      return (
        ["GitHub", "GitLab"].some((name) =>
          /^(Authenticated|Connected)/.test(
            queries.getQueryData<string>(["hosted-login", name]) ?? "",
          ),
        ) || Boolean(queries.getQueryData(["hosted-source", "Jira"]))
      );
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
      notify(msg("Could not open System Settings."));
    } finally {
      wait(false);
    }
  }
  async function enableNotifications() {
    notify("");
    wait(true);
    try {
      if (!(await useSettingsStore.getState().updateSettings({ notificationsEnabled: true }))) {
        notify(msg("Could not enable Hunklo notifications."));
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
            overlayClassName="bg-black/50"
            className="flex h-[calc(100dvh-2rem)] max-h-[960px] min-h-0 w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden rounded-xl border-border bg-card px-6 pb-6 pt-8 text-card-foreground shadow-[0_10px_24px_rgba(0,0,0,0.18)] sm:max-w-[1100px] sm:px-8 sm:pb-8 sm:pt-9"
            onKeyDown={(event) => {
              if (
                (event.metaKey || event.ctrlKey) &&
                event.key === "Enter" &&
                !busy &&
                (step < 4 || count > 0)
              ) {
                event.preventDefault();
                void move(Math.min(step + 1, 4), stepComplete(), step === 4);
              }
            }}
          >
            <div className="flex items-center gap-3 text-base font-semibold tracking-tight">
              <img src="/hunklo.png" alt="" className="size-7" />{msg("Hunklo")}</div>
            <nav
              className="mt-10 flex items-center gap-2"
              aria-label={msg("Setup progress")}
            >
              {steps.map((label, i) => (
                <Tooltip key={msg(label)}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={msg(label)}
                      aria-current={i === step ? "step" : undefined}
                      disabled={busy}
                      className={
                        "relative h-1 rounded-full before:absolute before:-inset-x-1 before:-inset-y-2 " +
                        (i === step
                          ? "w-10 bg-foreground"
                          : i < step
                            ? "w-6 bg-muted-foreground/70"
                            : "w-6 bg-muted-foreground/25 hover:bg-muted-foreground/45")
                      }
                      onClick={() => void move(i)}
                    />
                  </TooltipTrigger>
                  <TooltipContent sideOffset={8}>{msg(label)}</TooltipContent>
                </Tooltip>
              ))}
              <span className="ml-3 text-xs font-medium text-muted-foreground">
                {step + 1}{msg(" of ")}{steps.length}
              </span>
            </nav>
            <header className="mt-8 shrink-0">
              {step === 0 && (
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">{msg("Welcome to Hunklo")}</div>
              )}
              <DialogTitle
                className="text-[34px] font-semibold leading-[1.15] tracking-tight"
                asChild
              >
                <h1>{msg(headings[step])}</h1>
              </DialogTitle>
              <p
                id="onboarding-description"
                className="mt-3 text-[15px] leading-relaxed text-muted-foreground"
              >
                {msg(descriptions[step])}
              </p>
            </header>
            <div
              key={step}
              className="scrollbar-sleek mt-10 min-h-0 flex-1 overflow-y-auto pr-1"
            >
              {step === 0 ? (
                <ThemeChoices />
              ) : step === 1 ? (
                <Agents
                  login={(id) => {
                    if (!busy) void login(id);
                  }}
                />
              ) : step === 2 ? (
                <div className="space-y-4">
                  {notificationPermission.isError && !notificationPermission.data ? (
                    <p role="status" className="text-[13px] text-muted-foreground">{msg("Could not check notification permission.")}</p>
                  ) : (
                    <NotificationPermissionCard
                      permission={notificationPermission.data ?? "checking"}
                      busy={busy}
                      enableNotifications={notificationsEnabled ? undefined : () => void enableNotifications()}
                      openSettings={() => void openNotificationSettings()}
                    />
                  )}
                  <section className="space-y-3 rounded-lg border border-border px-4 py-3.5">
                    <h3 className="text-sm font-medium">{msg("Notification sound")}</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <NotificationSoundPicker />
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
                <div className="space-y-3">
                  <GitHubIntegrationCard onLogin={() => void login("GitHub")} />
                  <GitLabIntegrationCard onLogin={() => void login("GitLab")} />
                  <JiraIntegrationCard />
                </div>
              ) : (
                <AdmissionOptions
                  choose={(m) =>
                    showAdmission(m, async (project) => {
                      if (await move(4, true, true))
                        await activateProject(project);
                    })
                  }
                />
              )}
              {message && <p role="status">{message}</p>}
            </div>
            <OnboardingFooter
              shouldShowSetUpLater
              busyLabel={busy ? "Working" : null}
              onSetUpLater={() => setSkip(true)}
              stepIndex={step}
              onBack={() => void move(step - 1)}
              showPrimary={step < 4 || count > 0}
              primaryBusy={busy}
              primaryLabel={step < 4 ? msg("Continue") : msg("Finish setup")}
              shortcutModifierLabel={formatKeys(["mod"])}
              onPrimary={() =>
                void move(Math.min(4, step + 1), stepComplete(), step === 4)
              }
            />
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
          overlayClassName="z-[120] bg-black/35"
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
