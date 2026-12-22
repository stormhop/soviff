import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  Info,
  LockKeyhole,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SquarePen,
  Star,
  Trash2,
  UsersRound,
} from "lucide-react";
import { effortLabel } from "../../../entities/harness/model/types";
import type { Team, TeamRole } from "../../../entities/session/model/generated";
import { useTeamSelectionStore } from "../../../entities/session/model/team-selection-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import {
  isAntigravity,
  type Provider,
} from "../../../entities/provider/model/types";
import {
  modelControls,
  useProvidersQuery,
  useProviderModelsQuery,
} from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { Input } from "../../../shared/ui/input";
import { Switch } from "../../../shared/ui/switch";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "../../../shared/ui/popover";
import { SelectField } from "../../../shared/ui/select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../../shared/ui/dropdown-menu";
import "./teams-settings.css";

function member(provider?: Provider): TeamRole {
  return { provider: provider?.id || "", model: provider?.model || "" };
}
const roleNames = {
  coordinator: "Coordinator",
  implementation: "Implementation",
  review: "Reviewer",
};

function RoleEditor({
  role,
  providers,
  value,
  onChange,
  adaptive,
  preferHigh,
  cwd,
}: {
  role: keyof typeof roleNames;
  providers: Provider[];
  value: TeamRole;
  onChange: (role: TeamRole, adaptive?: boolean) => void;
  adaptive: boolean;
  preferHigh: boolean;
  cwd: string;
}) {
  const provider = providers.find((p) => p.id === value.provider);
  const catalog = useProviderModelsQuery(
    provider ?? null,
    !!provider?.ready,
    cwd,
  );
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState(false);
  const entries = catalog.data?.cachedModels ? [] : catalog.data?.models || [];
  const label = (id: string) =>
    catalog.data?.modelOptions?.[id]?.displayName || id;
  const models = entries.filter((id) =>
    (label(id) + " " + id).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const controls = modelControls(
    provider,
    catalog.data,
    value.model,
    value.effort,
  );
  const [autoSelect, setAutoSelect] = useState(preferHigh && !value.effort);
  const supports = (name: string) =>
    controls.efforts.some((e) => e.reasoningEffort === name);
  const canAdapt =
    role === "implementation" && supports("high") && supports("max");
  useEffect(() => {
    if (
      !autoSelect ||
      !catalog.data ||
      !value.model ||
      role !== "implementation"
    )
      return;
    setAutoSelect(false);
    if (supports("high")) onChange({ ...value, effort: "high" }, canAdapt);
  }, [autoSelect, catalog.data, value, role, canAdapt, onChange]);
  const select = (model: string) => {
    setAutoSelect(true);
    onChange({ provider: value.provider, model });
    setOpen(false);
  };
  const header = msg(roleNames[role]);
  const notice = !provider?.ready
    ? msg("Provider is not ready. Sign in or check its settings.")
    : catalog.isError || catalog.data?.cachedModels
      ? msg("Could not load the model catalog.")
      : catalog.data?.signInRequired
        ? msg("Sign-in required")
        : catalog.data?.partialModels
          ? msg("The model list is incomplete. Refresh before starting.")
          : catalog.data && value.model && !entries.includes(value.model)
            ? msg("This model is unavailable for the current account.")
            : value.effort &&
                catalog.data &&
                !controls.efforts.some(
                  (e) => e.reasoningEffort === value.effort,
                )
              ? msg("Choose a supported reasoning effort.")
              : "";
  const list = providers.map((p) => ({
    value: p.id,
    label: (
      <>
        <AgentIcon agent={p.id} className="size-4" />
        {isAntigravity(p) ? "Antigravity" : p.name}
      </>
    ),
  }));
  if (!provider && value.provider)
    list.push({ value: value.provider, label: <>{value.provider}</> });
  return (
    <div className="team-role-editor" data-role={role}>
      <div className="team-settings-grid">
        <span className="team-role-label">{header}</span>
        <SelectField
          aria-label={header + " · " + msg("Provider")}
          options={list}
          value={value.provider}
          onValueChange={(next) => {
            setAutoSelect(true);
            onChange(member(providers.find((p) => p.id === next)));
          }}
        />
        <Popover
          open={open}
          onOpenChange={(v) => {
            setOpen(v);
            setFilter("");
          }}
        >
          <PopoverTrigger asChild>
            <Button
              aria-label={header + " · " + msg("Model")}
              variant="outline"
              className="min-w-0 justify-between text-ui font-normal"
              disabled={!provider?.ready}
            >
              <span className="truncate">
                {value.model ? label(value.model) : msg("Choose a model")}
              </span>
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" wheelScroll className="w-64 p-1">
            <div className="flex items-center gap-1 border-b border-border p-1">
              <Search className="size-4 text-muted-foreground" />
              <Input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && models.length) {
                    e.preventDefault();
                    select(models[0]);
                  }
                }}
                placeholder={msg("Search models")}
                aria-label={msg("Search models")}
                className="border-none bg-transparent shadow-none"
              />
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={catalog.isFetching}
                onClick={() => void catalog.refetch()}
                aria-label={msg("Refresh")}
              >
                <RefreshCw />
              </Button>
            </div>
            <div
              className="max-h-52 overflow-auto"
              role="listbox"
              aria-label={msg("Model")}
            >
              {models.map((id) => (
                <button
                  type="button"
                  className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-ui hover:bg-accent aria-selected:bg-accent aria-selected:text-accent-foreground"
                  role="option"
                  aria-selected={value.model === id}
                  key={id}
                  onClick={() => select(id)}
                >
                  <span className="min-w-0 flex-1 truncate">{label(id)}</span>
                  {value.model === id && <Check className="size-3.5" />}
                </button>
              ))}
              {!models.length && (
                <p className="p-2 text-xs text-muted-foreground">
                  {catalog.isFetching
                    ? msg("Loading models…")
                    : catalog.data?.cachedModels
                      ? msg("Could not load the model catalog.")
                      : msg("No matching models")}
                </p>
              )}
            </div>
          </PopoverContent>
        </Popover>
        <SelectField
          aria-label={header + " · " + msg("Reasoning effort")}
          value={adaptive ? "adaptive" : value.effort || ""}
          options={[
            { value: "", label: msg("Provider default") },
            ...(canAdapt || adaptive
              ? [
                  {
                    value: "adaptive",
                    label: msg("High · Max for complex tasks"),
                  },
                ]
              : []),
            ...controls.efforts.map((e) => ({
              value: e.reasoningEffort,
              label: effortLabel(e.reasoningEffort),
            })),
          ]}
          disabled={!value.model || !controls.efforts.length}
          onValueChange={(v) => {
            setAutoSelect(false);
            onChange(
              { ...value, effort: v === "adaptive" ? "high" : v || undefined },
              v === "adaptive",
            );
          }}
        />
      </div>
      {notice && (
        <div className="team-notice">
          <AlertCircle className="size-3.5" />
          {notice}
          <Button
            variant="link"
            size="xs"
            onClick={() =>
              provider?.ready && !catalog.data?.signInRequired
                ? void catalog.refetch()
                : useRouterStore
                    .getState()
                    .navigate({ screen: "settings", settingsSection: "agents" })
            }
          >
            {provider?.ready && !catalog.data?.signInRequired
              ? msg("Refresh")
              : msg("Providers")}
          </Button>
        </div>
      )}
    </div>
  );
}
type Editor = { draft: Team; original: Team; revision: number };
export function TeamsSettings() {
  const settings = useSettingsStore((s) => s.settings);
  const update = useSettingsStore((s) => s.updateSettings);
  const reload = useSettingsStore((s) => s.loadSettings);
  const repo = useWorkspaceStore((s) => s.activeRepo);
  const folder = useProjectsStore((s) =>
    Object.values(s.byId).some((p) => p.path === repo && p.kind !== "git"),
  );
  const { data: all = [] } = useProvidersQuery(true);
  const providers = all.filter((p) => !settings.disabledAgents.includes(p.id));
  const [editor, setEditor] = useState<Editor>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const { teams, teamsVersion, defaultTeamId, orchestrationEnabled } = settings;
  const draft = editor?.draft;
  const stale = editor && editor.revision !== teamsVersion && !saving;
  const preferred = (kind: string) =>
    providers.find((p) => p.ready && p.kind === kind) ||
    providers.find((p) => p.ready) ||
    providers.find((p) => p.kind === kind) ||
    providers[0];
  function edit(team?: Team, copy = false) {
    const initial: Team = team
      ? copy
        ? {
            ...team,
            id: crypto.randomUUID(),
            version: 0,
            name: team.name + " " + msg("copy"),
          }
        : team
      : {
          id: crypto.randomUUID(),
          name: "",
          version: 0,
          coordinator: member(
            providers.find((p) => isAntigravity(p) && p.ready) ||
              preferred("acp"),
          ),
          implementation: member(preferred("codex")),
          maxParallel: Math.max(
            1,
            Math.min(3, settings.maximumParallelWorkers),
          ),
          separateWorktrees: false,
        };
    setError("");
    setEditor({ draft: initial, original: initial, revision: teamsVersion });
  }
  function change(patch: Partial<Team>) {
    if (editor) {
      setEditor({ ...editor, draft: { ...editor.draft, ...patch } });
      setError("");
    }
  }
  async function cancel() {
    if (
      editor &&
      JSON.stringify(editor.original) !== JSON.stringify(editor.draft) &&
      !(await confirmAction({
        title: msg("Discard team changes?"),
        description: msg("Unsaved role and launch settings will be lost."),
        confirmLabel: msg("Discard changes"),
        destructive: true,
      }))
    )
      return;
    setEditor(undefined);
    setError("");
  }
  async function save(next: Team[], def = defaultTeamId) {
    if (saving || stale) return;
    setSaving(true);
    setError("");
    const ok = await update({
      teams: next,
      defaultTeamId: def,
      teamsVersion: editor?.revision ?? teamsVersion,
    });
    if (ok) setEditor((current) => (current?.draft.id === editor?.draft.id ? undefined : current));
    else {
      await reload();
      setError(msg("Could not save teams. Your changes are still here."));
    }
    setSaving(false);
  }
  function submit() {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) return setError(msg("Enter a team name."));
    if (
      teams.some(
        (t) =>
          t.id !== draft.id &&
          t.name.trim().toLowerCase() === name.toLowerCase(),
      )
    )
      return setError(msg("A team with this name already exists."));
    if (
      [draft.coordinator, draft.implementation, draft.review].some(
        (v) => v && (!v.model || !v.provider),
      )
    )
      return setError(msg("Select a provider and model for each role"));
    if (
      draft.readOnly &&
      [draft.implementation, draft.review].some(
        (v) =>
          v &&
          !providers.some((p) => p.id === v.provider && p.kind === "codex"),
      )
    )
      return setError(
        msg("Read-only research requires Codex for workers and reviewers"),
      );
    const value = { ...draft, name };
    void save(
      draft.version
        ? teams.map((t) => (t.id === draft.id ? value : t))
        : [...teams, value],
    );
  }
  async function remove(team: Team) {
    if (
      await confirmAction({
        title: msg("Delete team {{v0}}?", { v0: team.name }),
        description: msg(
          "This removes the team from future chats. Existing chats keep their saved team configuration.",
        ),
        confirmLabel: msg("Delete team"),
        destructive: true,
      })
    )
      await save(
        teams.filter((t) => t.id !== team.id),
        defaultTeamId === team.id ? "" : defaultTeamId,
      );
  }
  function start(team: Team) {
    useTeamSelectionStore.getState().setPendingTeamId(team.id);
    useRouterStore.getState().navigate({ screen: "welcome" });
  }
  const create = (
    <Button size="sm" onClick={() => edit()}>
      <Plus className="size-4" />
      {msg("Create team")}
    </Button>
  );
  const roles = (t: Team) => [
    t.coordinator,
    t.implementation,
    ...(t.review ? [t.review] : []),
  ];
  const editorRole = (key: keyof typeof roleNames) =>
    draft?.[key] && (
      <RoleEditor
        key={key}
        role={key}
        providers={providers}
        cwd={repo}
        value={draft[key]}
        adaptive={key === "implementation" && !!draft.adaptiveEffort}
        preferHigh={key === "implementation" && !draft.version}
        onChange={(v, adaptive) =>
          change(
            key === "implementation"
              ? { implementation: v, adaptiveEffort: !!adaptive }
              : { [key]: v },
          )
        }
      />
    );
  return (
    <div className="teams-settings">
      {!orchestrationEnabled && (
        <div className="team-warning">
          <LockKeyhole className="size-4" />
          <div className="min-w-0 flex-1">
            <strong>{msg("Orchestration is off")}</strong>
            <p>{msg("Enable orchestration to start team chats.")}</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void update({ orchestrationEnabled: true })}
          >
            {msg("Enable")}
          </Button>
        </div>
      )}
      {draft ? (
        <div className="team-editor">
          <label className="team-name-field">
            <span>{msg("Team name")}</span>
            <Input
              autoFocus
              value={draft.name}
              maxLength={80}
              onChange={(event) => change({ name: event.target.value })}
              placeholder={msg("For example, Development")}
            />
          </label>
          {stale && (
            <div className="team-warning">
              <AlertCircle className="size-4" />
              <span className="flex-1">
                {msg("The team list changed in another window.")}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => edit(teams.find((t) => t.id === draft.id))}
              >
                {msg("Reload")}
              </Button>
            </div>
          )}
          <div className="team-settings-grid team-columns">
            <span>{msg("Role")}</span>
            <span>{msg("Provider")}</span>
            <span>{msg("Model")}</span>
            <span>{msg("Reasoning effort")}</span>
          </div>
          {editorRole("coordinator")}
          {editorRole("implementation")}
          <div className="team-option-row">
            <div>
              <b>{msg("Require review")}</b>
              <p>{msg("Independent reviews use the reviewer’s quota.")}</p>
            </div>
            <Switch
              aria-label={msg("Require review")}
              checked={!!draft.review}
              onCheckedChange={(v) =>
                change({
                  finalReview:
                    v &&
                    !draft.readOnly &&
                    !draft.separateWorktrees &&
                    !draft.version,
                  review: v
                    ? editor?.original.review ||
                      member(preferred(draft.readOnly ? "codex" : "claude"))
                    : undefined,
                })
              }
            />
          </div>
          {editorRole("review")}
          {draft.review && !draft.separateWorktrees && !draft.readOnly && (
            <div className="team-option-row">
              <div>
                <b>{msg("Review timing")}</b>
                <p>
                  {draft.finalReview
                    ? msg(
                        "One integrated review after all stages. Fixes are reviewed again.",
                      )
                    : msg(
                        "Each implementation must pass review before dependent tasks start.",
                      )}
                </p>
              </div>
              <SelectField
                aria-label={msg("Review timing")}
                value={draft.finalReview ? "final" : "each"}
                options={[
                  { value: "each", label: msg("After each task") },
                  { value: "final", label: msg("At the end") },
                ]}
                onValueChange={(v) => change({ finalReview: v === "final" })}
              />
            </div>
          )}
          <h3>{msg("Execution")}</h3>
          <div className="team-option-row">
            <div>
              <b>{msg("Maximum parallel workers")}</b>
              <p>
                {msg(
                  "Per run. The app allows up to {{limit}} workers in total.",
                  { limit: settings.maximumParallelWorkers },
                )}
              </p>
            </div>
            <div className="team-stepper">
              <Button
                variant="ghost-muted"
                size="icon-xs"
                disabled={draft.maxParallel <= 1}
                onClick={() => change({ maxParallel: draft.maxParallel - 1 })}
                aria-label={msg("Decrease")}
              >
                <Minus />
              </Button>
              {draft.maxParallel}
              <Button
                variant="ghost-muted"
                size="icon-xs"
                disabled={draft.maxParallel >= settings.maximumParallelWorkers}
                onClick={() => change({ maxParallel: draft.maxParallel + 1 })}
                aria-label={msg("Increase")}
              >
                <Plus />
              </Button>
            </div>
          </div>
          <div className="team-option-row">
            <div>
              <b>{msg("Read-only research")}</b>
              <p>
                {msg(
                  "Codex workers and reviewers can read the same folder in parallel. Coordinator permissions stay unchanged.",
                )}
              </p>
            </div>
            <Switch
              aria-label={msg("Read-only research")}
              checked={!!draft.readOnly}
              onCheckedChange={(readOnly) =>
                change({
                  readOnly,
                  separateWorktrees: false,
                  finalReview: false,
                })
              }
            />
          </div>
          {!draft.readOnly && (
            <div className="team-option-row">
              <div>
                <b>{msg("Separate worktrees")}</b>
                <p>
                  {folder
                    ? msg("Separate worktrees require a Git project")
                    : draft.separateWorktrees
                      ? msg(
                          "New branches start from the base revision without local changes.",
                        )
                      : msg(
                          "One writer keeps the chat across tasks. With extra slots, Codex can research in parallel without editing files.",
                        )}
                </p>
              </div>
              <Switch
                aria-label={msg("Separate worktrees")}
                disabled={folder && !draft.separateWorktrees}
                checked={draft.separateWorktrees}
                onCheckedChange={(v) =>
                  change({ separateWorktrees: v, finalReview: false })
                }
              />
            </div>
          )}
          {error && (
            <p role="alert" className="mt-2 text-destructive">
              {error}
            </p>
          )}
          <div className="team-editor-actions">
            <Button
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void cancel()}
            >
              {msg("Cancel")}
            </Button>
            <Button size="sm" disabled={saving || !!stale} onClick={submit}>
              {msg(draft.version ? "Save changes" : "Create team")}
            </Button>
          </div>
        </div>
      ) : teams.length ? (
        <>
          <div className="team-list-head">
            <h3>
              {msg("My teams")} <span>{teams.length}</span>
            </h3>
            {create}
          </div>
          {teams.map((team) => {
            const available = roles(team).every((r) =>
              providers.some((p) => p.id === r.provider && p.ready),
            );
            const def = team.id === defaultTeamId;
            return (
              <article className="team-item" key={team.id}>
                <button
                  type="button"
                  className="team-item-content"
                  onClick={() => edit(team)}
                  disabled={saving}
                >
                  <span className="flex items-center gap-2">
                    <strong className="truncate">{team.name}</strong>
                    {def && (
                      <span className="team-default">
                        <Star className="size-3" fill="currentColor" />
                        {msg("Default")}
                      </span>
                    )}
                  </span>
                  <span className="team-chain">
                    {roles(team).map((r, i) => (
                      <span key={i}>
                        {i === 1 && <ArrowRight className="size-3" />}
                        {i === 2 && <ShieldCheck className="size-3.5" />}
                        <AgentIcon agent={r.provider} className="size-4" />
                        {r.model}
                      </span>
                    ))}
                  </span>
                </button>
                <div className="team-availability">
                  <span>
                    <i data-ok={available && orchestrationEnabled} />
                    {msg(
                      !orchestrationEnabled
                        ? "Disabled"
                        : available
                          ? "Ready"
                          : "Check providers",
                    )}
                  </span>
                  <small>
                    {team.readOnly
                      ? msg("Read-only research")
                      : team.separateWorktrees
                        ? "Worktree"
                        : msg("Current folder")}{" "}
                    · {team.maxParallel}
                  </small>
                </div>
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={msg("New chat with this team")}
                  disabled={!orchestrationEnabled || !available || saving}
                  onClick={() => start(team)}
                >
                  <SquarePen />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost-muted"
                      size="icon-sm"
                      aria-label={msg("Team actions")}
                      disabled={saving}
                    >
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => edit(team)}>
                      <Pencil />
                      {msg("Edit team")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => edit(team, true)}>
                      <Copy />
                      {msg("Duplicate team")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => void save(teams, def ? "" : team.id)}
                    >
                      <Star />
                      {msg(def ? "Unset default" : "Set as default")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive"
                      onSelect={() => void remove(team)}
                    >
                      <Trash2 />
                      {msg("Delete team")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </article>
            );
          })}
          <p className="team-default-hint">
            <Info className="size-4" />
            {msg(
              "The default team applies only in Teams mode. Regular chats keep their own agent.",
            )}
          </p>
        </>
      ) : (
        <div className="teams-empty">
          <UsersRound className="size-6" />
          <h3>{msg("No teams yet")}</h3>
          <p>
            {msg(
              "Create a team with a coordinator and an implementation agent, then choose it in a new chat.",
            )}
          </p>
          {create}
        </div>
      )}
      {!draft && error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
