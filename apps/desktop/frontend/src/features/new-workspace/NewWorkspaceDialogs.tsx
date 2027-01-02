import { useProjectSettings } from "../../entities/space/model/spaces";
import { osPlatform } from "../../app/platform";
import { msg } from "../../shared/i18n/use-translate";
import { Switch } from "@/components/ui/switch";
import { SelectField } from "@/components/ui/select";
import { useQueries, useQuery } from "@tanstack/react-query";
import { t } from "../../shared/i18n/use-translate";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { WorkspaceSourceTabs } from "./WorkspaceSourceTabs";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { agentKind } from "../../entities/provider/model/types";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from "../../shared/ui/select";
import { ProjectPicker } from "./ProjectPicker";
import { linkedSource } from "./linked-source";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Monitor, Terminal } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import type {
  Project,
  Workspace,
} from "../../entities/workspace/model/generated-workspace";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../shared/router/hash-router";
import {
  useNewWorkspaceDialog,
  type MergeWorkspaceSource,
} from "../../shared/commands/new-workspace";
import { MergeWorktreeSource, MissingReviewProject } from "./MergeWorktree";
import { openReviewChanges, reviewNavigationError } from "./review-changes";
import { useProvidersQuery } from "../../shared/api/query-client";
import { api } from "../../shared/api/client";
import {
  createWorkspace,
  projectBranches,
  projectHooks,
  trustSetup,
  type WorkspaceHooks,
} from "../../shared/api/workspaces";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../../shared/ui/dialog";
import { SwitchIndicator } from "../../shared/ui/switch";
import { ButtonKeyHint } from "../../shared/ui/ButtonKeyHint";
import { formatKeys } from "../../app/platform";
import { Button } from "../../shared/ui/button";
import { Input } from "../../shared/ui/input";
import { Textarea } from "../../shared/ui/input";
import "./new-workspace.css";

import {
  availableModes,
  approvalModeInfo,
  normalizeMode,
} from "../../entities/harness/model/types";

function commands(config?: WorkspaceHooks, agent = false) {
  return [
    config?.hooks.setup,
    config?.hooks.issueCommand,
    ...(config?.hooks.defaultTabs ?? [])
      .slice(agent ? 1 : 0)
      .map((t) => t.command),
  ]
    .filter(Boolean)
    .join("\n");
}

function TrustDialog({ workspace }: { workspace: Workspace }) {
  const project = useProjectsStore((s) => s.byId[workspace.projectId]);
  const [config, setConfig] = useState<WorkspaceHooks>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    projectHooks(workspace.projectId, workspace.id)
      .then((result) => {
        if (current) setConfig(result);
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [workspace.id, workspace.projectId, workspace.setupHash]);
  async function decide(decision: string, always = false) {
    if (!config || busy) return;
    setBusy(true);
    try {
      await trustSetup(
        workspace.projectId,
        workspace.id,
        config.hooks.hash || workspace.setupHash || "",
        always,
        decision,
      );
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }
  return (
    <Dialog open>
      <DialogContent size="form" showCloseButton={false}>
        <DialogTitle>
          {t("newWorkspace.reviewSetup", "Run setup for {{name}}?", {
            name: (workspace.taskId && project?.displayName) || workspace.displayName,
          })}
        </DialogTitle>
        <DialogDescription>
          {msg("Review the commands from ")}
          {config?.hooks.file || msg("the worktree")}
          {msg(" before running them.")}
        </DialogDescription>
        <pre className="max-h-45 overflow-auto overscroll-none rounded-md bg-muted p-2.5 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{commands(config, Boolean(workspace.createdWithAgent))}</pre>
        {(error || config?.error) && (
          <p role="alert" className="text-xs text-destructive">{error || config?.error}</p>
        )}
        <DialogFooter>
          <Button
            variant="ghost"
            disabled={!config || busy}
            onClick={() => decide("skip")}
          >
            {t("newWorkspace.skipForNow", "Skip for now")}
          </Button>
          <Button
            variant="outline"
            disabled={!config || busy || !!config.error}
            onClick={() => decide("run", true)}
          >
            {t("newWorkspace.trustProject", "Always run for this project")}
          </Button>
          <Button
            disabled={!config || busy || !!config.error}
            onClick={() => decide("run")}
          >
            {t("newWorkspace.runSetupNow", "Run setup now")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Composer({
  projects,
  initial,
  review,
  created,
}: {
  projects: Project[];
  initial: string;
  review?: MergeWorkspaceSource;
  created: (workspace: Workspace) => void;
}) {
  const close = () => useNewWorkspaceDialog.setState({ open: false });
  const [projectId, setProject] = useState(initial || projects[0]?.id || "");
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const [source, setSource] = useState("Smart");
  const [value, setValue] = useState(
    useNewWorkspaceDialog.getState().initialValue,
  );
  const [note, setNote] = useState(
    useNewWorkspaceDialog.getState().initialNote,
  );
  const [advanced, setAdvanced] = useState(false);
  const [branch, setBranch] = useState(
    useNewWorkspaceDialog.getState().initialBranch,
  );
  const [base, setBase] = useState("");
  const [parent, setParent] = useState("");
  const [preset, setPreset] = useState("");
  const [more, setMore] = useState(false);
  const [run, setRun] = useState<boolean>();
  const [config, setConfig] = useState<WorkspaceHooks>();
  const [branches, setBranches] = useState<string[]>([]);
  const { data: agents = [] } = useProvidersQuery();
  const appSettings = useSettingsStore((s) => s.settings);
  const defaults = useProjectSettings(project?.id);
  const [chosenProvider, setProvider] = useState<string | undefined>(
    review ? "" : undefined,
  );
  const provider = chosenProvider ?? defaults.newWorkspaceAgent ?? "";
  const [chosenPermission, setPermission] = useState<string>();
  const permission =
    chosenPermission ||
    defaults.newWorkspaceMode ||
    defaults.agentPermissionOverrides[provider] ||
    defaults.agentPermissionDefault;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = useWorkspacesStore((s) => s.byId);
  const connections = useQueries({
    queries: (review ? [] : [project?.id, "Jira"])
      .filter((id): id is string => Boolean(id))
      .map((id) => ({
        queryKey: ["hosted-source", id],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          api<string>("hosted/source", { projectId: id }, signal),
        staleTime: 60000,
      })),
  });
  const integrations = connections.flatMap((connection) =>
    connection.data ? [connection.data] : [],
  );
  const sources = ["Smart", ...integrations, "Branch", "Name"];
  const activeSource = sources.includes(source) ? source : "Smart";
  const external = integrations.includes(activeSource);
  const sourceKind = review ? "gitlab-mr" : activeSource.toLowerCase();
  const linked = (activeSource === "Smart" || external) && linkedSource(value);
  const [search, setSearch] = useState(review ? value : "");
  const [previewBranch, setPreviewBranch] = useState(branch);
  const [previewBase, setPreviewBase] = useState(base);
  const presetNames = Object.entries(project?.sparsePresets ?? {})
    .filter(
      ([name, paths]) =>
        name.trim() && paths?.length && paths.every((path) => path.trim()),
    )
    .map(([name]) => name);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(value);
      setPreviewBranch(branch);
      setPreviewBase(base);
    }, 200);
    return () => clearTimeout(timer);
  }, [value, branch, base]);
  const previewReady =
    Boolean(project) &&
    (!external || Boolean(linked)) &&
    search === value &&
    previewBranch === branch &&
    previewBase === base;
  const destination = useQuery({
    queryKey: [
      "workspace-destination",
      project?.id,
      sourceKind,
      review?.headSha,
      search,
      previewBranch,
      previewBase,
    ],
    queryFn: ({ signal }) =>
      api<{
        name: string;
        branch: string;
        path: string;
        existing: boolean;
        workspaceId?: string;
        localRevision?: string;
        needsFetch?: boolean;
        baseRef: string;
      }>(
        "workspace/create/preview",
        {
          projectId: project?.id,
          source: { kind: sourceKind, value: search },
          expectedSha: review?.headSha,
          branchName: previewBranch,
          baseRef: previewBase,
        },
        signal,
      ),
    enabled: previewReady && (activeSource !== "Branch" || Boolean(value)),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    placeholderData: (previous, previousQuery) =>
      !review &&
      previousQuery?.queryKey[1] === project?.id &&
      previousQuery?.queryKey[2] === sourceKind
        ? previous
        : undefined,
  });
  const preview =
    previewReady && !destination.isPlaceholderData
      ? destination.data
      : undefined;
  const shownDestination =
    (destination.isEnabled || !previewReady) && (!external || linked)
      ? destination.data
      : undefined;
  const fixedBase =
    preview?.existing ||
    (activeSource === "Branch" && branches.includes(value));
  const previewError =
    previewReady && destination.error ? msg(destination.error.message) : "";
  const sourceId = activeSource === "Jira" ? activeSource : project?.id;
  const items = useQuery({
    queryKey: ["workspace-source-items", sourceId, search],
    queryFn: ({ signal }) =>
      api<{ url: string; title: string; id: string }[]>(
        "hosted/tasks",
        { projectId: sourceId, query: search.trim(), offset: 1 },
        signal,
      ),
    enabled: external && !linked && Boolean(sourceId),
    staleTime: 30000,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === sourceId ? previous : undefined,
  });
  const agent = agents.find((a) => a.id === provider);
  const nameInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    let active = true;
    setConfig(undefined);
    setSource("Smart");
    setBranches([]);
    setRun(undefined);
    const request = useNewWorkspaceDialog.getState();
    setParent(request.projectId === project?.id ? request.parentId : "");
    setPreset("");
    setBase("");
    setBranch(useNewWorkspaceDialog.getState().initialBranch);
    if (project)
      Promise.all([
        projectHooks(project.id),
        review ? [] : projectBranches(project.id),
      ])
        .then(([hooks, refs]) => {
          if (active) {
            setConfig(hooks);
            setBranches(refs);
          }
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
    };
  }, [project?.id, review]);
  async function submit() {
    if (!project || busy || (external && !linked) || (review && !preview))
      return;
    setBusy(true);
    setError("");
    try {
      if (review && preview?.workspaceId) {
        await openReviewChanges(preview.workspaceId, review.targetBranch);
        close();
        return;
      }
      const workspace = await createWorkspace({
        projectId: project.id,
        name: value.trim() ? value : preview?.name || value,
        source: { kind: sourceKind, value },
        expectedSha: review?.headSha,
        note,
        baseRef: base,
        branchName: branch,
        parentId: parent,
        sparsePresetId: preset,
        agent: agent && {
          provider: agent.id,
          model: agent.model,
          permissionMode: normalizeMode(permission, agent),
        },
        runSetup: run === undefined ? "default" : run ? "run" : "skip",
      });
      if (!more) {
        created(workspace);
        close();
      } else {
        if (!value && !branch) void destination.refetch();
        setValue("");
        setNote("");
        setBranch("");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        busy={busy}
        onOpenAutoFocus={(e) => {
          if (nameInput.current) {
            e.preventDefault();
            nameInput.current.focus();
          }
        }}
        overlayClassName="nw-scrim"
        className="nw-dialog flex flex-col overflow-hidden data-[state=open]:[--tw-enter-scale:1]! data-[state=closed]:[--tw-exit-scale:1]!"
      >
        <header className="nw-header">
          <DialogTitle className="text-base font-semibold">
            {review
              ? msg("Workspace for {{id}}", { id: "!" + review.number })
              : t("newWorkspace.title", "New worktree")}
          </DialogTitle>
          {review ? (
            <span className="truncate text-ui text-muted-foreground">
              {project.displayName}
            </span>
          ) : (
            <ProjectPicker
              projects={projects}
              selected={project}
              choose={setProject}
              onError={setError}
            />
          )}
        </header>
        <form
          data-workspace-composer-root="true"
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 rounded-md"
          ref={form}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              form.current?.requestSubmit();
            }
          }}
        >
          <div className="nw-body scrollbar-sleek">
            <div className="nw-group">
              {review ? (
                <MergeWorktreeSource
                  review={review}
                  branch={branch}
                  existing={preview?.existing}
                  localRevision={preview?.localRevision}
                  needsFetch={preview?.needsFetch}
                />
              ) : (
                <>
                  <div className="nw-source-heading">
                    <span>{msg("Name, branch or task link")}</span>
                    <WorkspaceSourceTabs
                      active={activeSource}
                      sources={sources}
                      change={(s) => {
                        setSource(s);
                        if (external || integrations.includes(s)) setValue("");
                      }}
                    />
                  </div>
                  {linked ? (
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={msg("Clear ") + linked}
                      onClick={() => setValue("")}
                    >
                      {linked} ×
                    </Button>
                  ) : (
                    <Input
                      ref={nameInput}
                      aria-label={msg("Workspace source")}
                      list={source === "Branch" ? "nw-branches" : undefined}
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      placeholder={
                        source === "Branch"
                          ? msg("Search branches")
                          : external
                            ? msg("Search ") +
                              activeSource +
                              msg(" or paste a URL")
                            : activeSource === "Smart"
                              ? msg("Type a name or Jira URL")
                              : msg("Type a workspace name")
                      }
                    />
                  )}
                </>
              )}
              {shownDestination ? (
                <p
                  className="nw-destination"
                  aria-live="polite"
                  data-stale={!preview || undefined}
                >
                  {shownDestination.workspaceId
                    ? msg("Open existing branch")
                    : shownDestination.existing
                      ? msg("Use existing branch")
                      : msg("Create branch")}{" "}
                  <code>{shownDestination.branch}</code> {msg("in folder")}{" "}
                  <code>
                    {shownDestination.path.replace(/^\/Users\/[^/]+/, "~")}
                  </code>
                </p>
              ) : null}
              {external && !linked && (
                <div className="max-h-40 overflow-auto">
                  {items.isFetching && (
                    <small className="loading-cue">{msg("Searching…")}</small>
                  )}
                  {items.error && <p role="alert">{items.error.message}</p>}
                  {items.data?.map((item) => (
                    <button
                      type="button"
                      className="block w-full truncate rounded px-2 py-1 text-left text-xs hover:bg-accent"
                      key={item.url}
                      onClick={() => setValue(item.url)}
                    >
                      {item.id} · {item.title}
                    </button>
                  ))}
                </div>
              )}
              {source === "Branch" && value && !branches.includes(value) && (
                <small>
                  {msg("Create new branch ")}
                  {value}
                </small>
              )}
            </div>
            {!preview?.workspaceId && (
              <>
                <datalist id="nw-branches">
                  {branches
                    .filter((b) =>
                      b
                        .toLowerCase()
                        .includes(
                          (source === "Branch" ? value : base).toLowerCase(),
                        ),
                    )
                    .slice(0, 50)
                    .map((b) => (
                      <option key={b} value={b} />
                    ))}
                </datalist>
                {(!review || advanced) && (
                  <div className={review ? "nw-group" : "nw-grid"}>
                    {!review && (
                      <label>
                        {t("newWorkspace.startFrom", "Start from")}
                        <Input
                          list="nw-branches"
                          placeholder={
                            preview?.baseRef ||
                            project?.worktreeBaseRef ||
                            msg("Automatic")
                          }
                          disabled={fixedBase}
                          value={fixedBase ? preview?.baseRef || value : base}
                          onChange={(e) => setBase(e.target.value)}
                        />
                      </label>
                    )}
                    <label>
                      {t("newWorkspace.parent", "Parent workspace")}
                      <SelectField
                        value={parent}
                        onValueChange={setParent}
                        aria-label={t(
                          "newWorkspace.parent",
                          "Parent workspace",
                        )}
                        className="w-full min-w-0"
                        options={[
                          { value: "", label: msg("None") },
                          ...Object.values(rows)
                            .filter(
                              (w) =>
                                w.projectId === project?.id && !w.isArchived,
                            )
                            .map((w) => ({
                              value: w.id,
                              label: w.displayName,
                            })),
                        ]}
                      />
                    </label>
                  </div>
                )}
                <div className={agent ? "nw-grid" : "nw-group"}>
                  <div className="nw-group">
                    <span>
                      {msg("Agent")} <small>{msg("(optional)")}</small>
                    </span>
                    <Select
                      value={agent?.id || "none"}
                      onValueChange={(value) =>
                        setProvider(value === "none" ? "" : value)
                      }
                    >
                      <SelectTrigger
                        aria-label={msg("Agent")}
                        className="w-full text-foreground"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          <Terminal className="size-3.5" />
                          {msg("No agent")}
                        </SelectItem>
                        {agents.map((a) => (
                          <SelectItem value={a.id} key={a.id}>
                            <AgentIcon
                              agent={agentKind(a)}
                              className="size-3.5"
                            />
                            {a.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {agent && (
                    <label>
                      {t("newWorkspace.permissions", "Permissions")}
                      <SelectField
                        value={normalizeMode(permission, agent)}
                        onValueChange={setPermission}
                        aria-label={t(
                          "newWorkspace.permissions",
                          "Permissions",
                        )}
                        className="w-full min-w-0"
                        options={availableModes(agent).map((v) => ({
                          value: v,
                          label: approvalModeInfo(v, agent).name,
                        }))}
                      />
                    </label>
                  )}
                </div>
                {!review &&
                  defaults === appSettings &&
                  (provider !== (defaults.newWorkspaceAgent || "") ||
                    (agent &&
                      permission !==
                        (defaults.newWorkspaceMode ||
                          defaults.agentPermissionOverrides[provider] ||
                          defaults.agentPermissionDefault))) && (
                    <button
                      className="nw-default"
                      type="button"
                      onClick={() => {
                        void useSettingsStore.getState().updateSettings({
                          newWorkspaceAgent: provider,
                          newWorkspaceMode: normalizeMode(permission, agent),
                        });
                      }}
                    >
                      {t("newWorkspace.setDefault", "Set as default")}
                    </button>
                  )}
                {(!review || advanced || agent) && (
                  <label>
                    <span>
                      {agent
                        ? t(
                            "newWorkspace.firstMessage",
                            "First message to the agent",
                          )
                        : msg("Note")}{" "}
                      <small>{msg("(optional)")}</small>
                    </span>
                    <Textarea
                      placeholder={msg("Write a note")}
                      value={note}
                      onChange={(e) => {
                        if (
                          new TextEncoder().encode(e.target.value).length >
                          65536
                        )
                          setError(
                            msg("Paste is too large for the note field"),
                          );
                        else {
                          setNote(e.target.value);
                          setError("");
                        }
                      }}
                    />
                  </label>
                )}
                <Button
                  type="button"
                  variant="disclosure"
                  size="sm"
                  className="-ml-2"
                  aria-expanded={advanced}
                  onClick={() => setAdvanced(!advanced)}
                >
                  {msg("Advanced")} <ChevronDown size={13} />
                </Button>
                {advanced && (
                  <div className="nw-grid">
                    <label>
                      {msg("Run on")}
                      <span className="nw-host">
                        <Monitor size={14} />{" "}
                        {osPlatform === "win"
                          ? msg("This PC")
                          : t("newWorkspace.thisMac", "This Mac")}
                      </span>
                    </label>
                  </div>
                )}
                {(advanced || config?.hooks.file || config?.error) && (
                  <label className="nw-check">
                    <Switch
                      checked={run ?? config?.policy !== "skip-by-default"}
                      onCheckedChange={(checked) => setRun(checked)}
                    />
                    {t(
                      "newWorkspace.runSetupCommands",
                      "Run setup and default tab commands",
                    )}
                  </label>
                )}
                {config?.hooks.file && <small>{config.hooks.file}</small>}
                {commands(config, Boolean(agent)) && (
                  <pre>{commands(config, Boolean(agent))}</pre>
                )}
                {advanced && (
                  <div className="nw-properties">
                    {!review && (
                      <label>
                        {msg("Branch name")}
                        <Input
                          placeholder={msg("feature/my-branch")}
                          value={branch}
                          onChange={(e) => setBranch(e.target.value)}
                        />
                      </label>
                    )}
                    {presetNames.length > 0 && (
                      <label>
                        {msg("Sparse checkout")}
                        <SelectField
                          value={preset}
                          onValueChange={setPreset}
                          aria-label={msg("Sparse checkout")}
                          className="w-full min-w-0"
                          options={[
                            { value: "", label: msg("Full checkout") },
                            ...presetNames.map((key) => ({
                              value: key,
                              label: key,
                            })),
                          ]}
                        />
                      </label>
                    )}
                  </div>
                )}
              </>
            )}
            {(error ||
              previewError ||
              config?.error ||
              config?.hooks.warning) && (
              <p role="alert">
                {error ||
                  previewError ||
                  config?.error ||
                  config?.hooks.warning}
              </p>
            )}
          </div>
          <div className="nw-actions">
            {!review && (
              <button
                type="button"
                role="switch"
                aria-checked={more}
                onClick={() => setMore(!more)}
                className="group mr-auto flex w-fit cursor-pointer items-center gap-2 rounded-md text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-composer-ring"
              >
                <SwitchIndicator checked={more} />
                <span className="text-muted-foreground group-hover:text-foreground">
                  {msg("Create more")}
                </span>
              </button>
            )}

            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={busy}
            >
              {msg("Cancel")}
            </Button>
            <Button
              aria-label={
                preview?.workspaceId
                  ? msg("Open workspace")
                  : msg("Create workspace")
              }
              disabled={
                busy ||
                !project ||
                (external && !linked) ||
                !!previewError ||
                (!!review && !preview)
              }
            >
              {preview?.workspaceId
                ? msg("Open workspace")
                : review && preview?.needsFetch
                  ? msg("Fetch and create")
                  : msg("Create")}{" "}
              <ButtonKeyHint modifierLabel={formatKeys(["mod"])} />
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function NewWorkspaceDialogs() {
  const { open, projectId, mergeRequest } = useNewWorkspaceDialog();
  const projects = useProjectsStore((s) => s.byId);
  const repo = useWorkspaceStore((s) => s.activeRepo);
  const pending = useWorkspacesStore((s) =>
    Object.values(s.byId).find(
      (w) => w.setupState === "needs-trust" && !w.isArchived,
    ),
  );
  const [created, setCreated] = useState("");
  const [reviewTarget, setReviewTarget] = useState<{
    id: string;
    target?: string;
  }>();
  const ready = useWorkspacesStore(
    (s) => reviewTarget && s.byId[reviewTarget.id]?.setupState,
  );
  useEffect(() => {
    if (!reviewTarget || (ready !== "ready" && ready !== "failed")) return;
    setReviewTarget(undefined);
    const { route } = useRouterStore.getState();
    if (
      ready === "ready" &&
      route.screen === "workspaces" &&
      route.workspaceId === reviewTarget.id
    )
      void openReviewChanges(reviewTarget.id, reviewTarget.target, true).catch(
        reviewNavigationError,
      );
  }, [reviewTarget, ready]);
  const thread = useWorkspacesStore((s) => s.byId[created]?.startupThreadId);
  useEffect(() => {
    if (thread) {
      useRouterStore.getState().navigate({
        screen: "workspaces",
        workspaceId: created,
        threadId: thread,
        tabId: "chat:" + thread,
      });
      setCreated("");
    }
  }, [created, thread]);
  const gitProjects = Object.values(projects).filter((p) => p.kind === "git");
  const repository = gitProjects.find(
    (p) => p.id === projectId && !p.hiddenAt && !p.pathUnavailable,
  );
  return (
    <>
      {open && mergeRequest && !repository && (
        <MissingReviewProject review={mergeRequest} />
      )}
      {open && (!mergeRequest || repository) && (
        <Composer
          review={mergeRequest}
          projects={mergeRequest && repository ? [repository] : gitProjects}
          initial={
            projectId || gitProjects.find((p) => p.path === repo)?.id || ""
          }
          created={(w) => {
            const openChanges = mergeRequest && !w.createdWithAgent;
            setCreated(openChanges ? "" : w.id);
            setReviewTarget(
              openChanges
                ? { id: w.id, target: mergeRequest.targetBranch }
                : undefined,
            );
            useRouterStore
              .getState()
              .navigate({ screen: "workspaces", workspaceId: w.id });
          }}
        />
      )}
      {pending && (
        <TrustDialog key={pending.id + pending.setupHash} workspace={pending} />
      )}
    </>
  );
}
