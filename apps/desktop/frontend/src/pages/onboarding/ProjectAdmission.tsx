import { createChat } from "../../entities/session/model/create-chat";
import { activeSpaceId, projectSettings } from "../../entities/space/model/spaces";
import { portablePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import { Checkbox } from "@/components/ui/checkbox";
import { listWorkspaces } from "../../shared/api/workspaces";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type { Provider } from "../../entities/provider/model/types";
import type { Thread } from "../../entities/session/model/types";
import { apply, currentLayout, loadLayout, makeTab } from "../../entities/workspace-layout/model/tabs-store";
import { queryClient, queryKeys } from "../../shared/api/query-client";
import { openWorkspace } from "../../widgets/sidebar/ui/WorkspaceMenu";

import { useEffect, useRef, useState } from "react";
import { FolderOpen, Globe, FolderSearch, Plus } from "lucide-react";
import { api } from "../../shared/api/client";
import { addProject, listProjects } from "../../shared/api/workspaces";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import { formatKeys, nativeWindow } from "../../app/platform";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import { Input } from "../../shared/ui/input";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { showAdmission, useAdmission, type Method } from "./admission";
import { SetupTerminal, type SetupSession } from "./SetupTerminal";

type ScannedRepository = { path: string; relative: string };
const methods = [
  [
    "existing",
    "Existing project or folder",
    FolderOpen,
    "Open a local Git repository or folder",
  ],
  ["clone", "Clone from URL", Globe, "Clone a remote Git repository"],
  ["new", "New repo or folder", Plus, "Start from an empty folder"],
  [
    "import",
    "Import repositories from folder",
    FolderSearch,
    "Find Git repositories in subfolders",
  ],
] as const;
export function AdmissionOptions({
  choose,
  cards = false,
}: {
  choose: (method: Method) => void;
  cards?: boolean;
}) {
  function action([id, label, Icon, description]: (typeof methods)[number]) {
    const primary = id === "existing";
    return (
      <button
        type="button"
        key={id}
        aria-label={msg(label)}
        onClick={() => choose(id)}
        className={
          "flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-accent focus-visible:bg-accent " +
          (primary
            ? "min-h-[3.75rem] rounded-md border border-border bg-background"
            : "min-h-[3.25rem] border-b border-input last:border-0")
        }
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground">
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-5">{msg(label)}</span>
          <span className="block text-xs leading-4 text-muted-foreground">
            {msg(description)}
          </span>
        </span>
        {primary && (
          <kbd className="text-xs text-muted-foreground">
            {formatKeys(["mod", "O"])}
          </kbd>
        )}
      </button>
    );
  }
  if (cards) return <div className="ob-projects">{methods.map(action)}</div>;
  return (
    <div className="space-y-3 pt-2">
      {action(methods[0])}
      <div className="space-y-1.5">
        <p className="text-xs font-medium uppercase tracking-[0.05em] text-muted-foreground">{msg("Other options")}</p>
        <div className="overflow-hidden rounded-md border border-input bg-background">
          {methods.slice(1).map(action)}
        </div>
      </div>
    </div>
  );
}

export function ProjectAdmission() {
  const method = useAdmission((s) => s.method);
  const pickedPath = useAdmission((s) => s.pickedPath);
  return method ? <AdmissionForm key={method} method={method} pickedPath={pickedPath} /> : null;
}
function cloneFolderName(url: string) {
  return url.split(/[/:]/).filter(Boolean).pop()?.replace(/\.git$/, "") ?? "";
}
function AdmissionForm({ method, pickedPath }: { method: Method | "menu"; pickedPath?: string }) {
  const added = useAdmission((s) => s.added);
  const [path, setPath] = useState(pickedPath ?? ""),
    [url, setUrl] = useState(() => method === "clone" ? useAdmission.getState().cloneURL ?? "" : ""),
    [name, setName] = useState(() => cloneFolderName(url));
  const [plain, setPlain] = useState(false),
    [initialize, setInitialize] = useState(true);
  const [found, setFound] = useState<ScannedRepository[] | null>(null),
    [selected, select] = useState<string[]>([]),
    [group, setGroup] = useState("");
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [terminal, setTerminal] = useState<SetupSession | null>(null),
    [cloned, setCloned] = useState(false);
  const finishedClone = useRef("");
  const [openingPickedFolder, setOpeningPickedFolder] = useState(method === "existing" && nativeWindow);
  const scan = useRef<AbortController | null>(null);
  const close = () =>
    useAdmission.setState({ method: undefined, added: undefined, pickedPath: undefined, cloneURL: undefined });
  useEffect(() => () => scan.current?.abort(), []);
  async function perform(action: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await action();
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        fail(String(e));
    } finally {
      wait(false);
    }
  }
  async function pick() {
    const value = await api<string>("pick");
    if (value) {
      setPath(value);
      setPlain(false);
      setFound(null);
      if (method === "existing") await submit(value);
    }
  }
  async function finish(project: Project) {
    await (added ?? activateProject)(project);
    close();
  }
  async function finishClone() {
    const folder = await api<{ repo: string }>("project/open", { repo: path + "/" + name });
    const project = (await listProjects()).find((p) => p.path === folder.repo);
    await finish(project ?? await addProject(folder.repo, activeSpaceId()));
  }
  async function submit(selectedPath?: string) {
    if (method === "existing") {
      const folder = await api<{ repo: string; needsGit: boolean }>(
        "project/open",
        { repo: selectedPath ?? path },
      );
      const known = (await listProjects()).find(
        (project) => project.path === folder.repo,
      );
      if (known) return finish(known);
      if (folder.needsGit && !selectedPath) {
        setPath(folder.repo);
        setPlain(true);
        return;
      }
      return finish(await addProject(folder.repo, activeSpaceId()));
    }
    if (method === "new")
      return finish(
        await api<Project>("project/create", {
          dir: path,
          name,
          action: initialize ? "git" : "folder",
          spaceId: activeSpaceId(),
        }),
      );
    if (method === "clone") {
      if (cloned) return finishClone();
      setTerminal(
        await api<SetupSession>("project/clone", {
          dir: path,
          name,
          text: url,
        }),
      );
      return;
    }
    const controller = new AbortController();
    scan.current = controller;
    try {
      const paths = await api<ScannedRepository[]>(
        "project/scan",
        { dir: path },
        controller.signal,
      );
      const addedPaths = new Set((await listProjects()).map((p) => p.path));
      const available = paths.filter((p) => !addedPaths.has(p.path));
      setFound(available);
      select(available.map((p) => p.path));
      setGroup(portablePath(path).split("/").filter(Boolean).pop() || "Projects");
    } finally {
      scan.current = null;
    }
  }
  async function importSelected(grouped: boolean) {
    const projects = await api<Project[]>("project/import", {
      repos: selected,
      name: grouped ? group.trim() : "",
      spaceId: activeSpaceId(),
    });
    await finish(projects[0]);
  }
  const picked = useRef(false);
  useEffect(() => {
    if (method !== "existing" || !nativeWindow || picked.current) return;
    picked.current = true;
    void perform(pickedPath ? () => submit(pickedPath) : pick)
      .finally(() => setOpeningPickedFolder(false));
  }, [method, pickedPath]);
  if (openingPickedFolder) return null;
  const title = method === "new" ? msg("Create a new project") : methods.find(([id]) => id === method)?.[1] ?? msg("Add project");
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy && !terminal) close();
      }}
    >
      <DialogContent size="form" showCloseButton aria-describedby={undefined}>
        <DialogTitle>{msg(title)}</DialogTitle>
        {method === "menu" ? (
          <AdmissionOptions choose={(m) => showAdmission(m, added)} />
        ) : (
          <form
            className="ob-form"
            onSubmit={(e) => {
              e.preventDefault();
              void perform(submit);
            }}
          >
            <fieldset disabled={busy || !!terminal || cloned}>
              {method === "clone" && (
                <label>{msg("Git URL")}<Input
                    required
                    placeholder="https://github.com/user/repo.git"
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setName(cloneFolderName(e.target.value));
                    }}
                  />
                </label>
              )}
              <label>
                {method === "existing"
                  ? msg("Project folder path")
                  : method === "import"
                    ? msg("Folder to scan")
                    : msg("Parent folder")}
                <span className="ob-line">
                  <Input
                    required
                    value={path}
                    placeholder="/path/to/folder"
                    onChange={(e) => {
                      setPath(e.target.value);
                      setPlain(false);
                      setFound(null);
                    }}
                  />
                  {nativeWindow && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void perform(pick)}
                    >
                      {msg("Browse…")}
                    </Button>
                  )}
                </span>
              </label>
              {(method === "clone" || method === "new") && (
                <label>{msg("Folder name")}<Input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              )}
              {method === "new" && (
                <label className="ob-check">
                  <Checkbox
                    checked={initialize}
                    onCheckedChange={(checked) => setInitialize(checked === true)}
                  />{msg("Initialize Git")}</label>
              )}
            </fieldset>
            {plain ? (
              <>
                <p>{msg("This folder has no Git repository.")}</p>
                <DialogFooter>
                  <Button
                    disabled={busy}
                    type="button"
                    variant="ghost"
                    onClick={() => showAdmission("import", added, path)}
                  >
                    {msg("Scan for repositories")}
                  </Button>
                  <Button
                    disabled={busy}
                    type="button"
                    variant="outline"
                    onClick={() =>
                      void perform(async () => finish(await addProject(path, activeSpaceId())))
                    }
                  >
                    {msg("Add as folder")}
                  </Button>
                  <Button
                    disabled={busy}
                    type="button"
                    onClick={() =>
                      void perform(async () => {
                        await api("project/init", { repo: path });
                        await finish(await addProject(path, activeSpaceId()));
                      })
                    }
                  >
                    {msg("Initialize Git")}
                  </Button>
                </DialogFooter>
              </>
            ) : found ? (
              <>
                <div ref={setScroll} className="ob-found">
                  <VirtualizedList
                    rows={found}
                    getRowKey={(p) => p.path}
                    scrollElement={scroll}
                    renderRow={({ path: p, relative }) => (
                      <label className="ob-check">
                        <Checkbox
                          checked={selected.includes(p)}
                          onCheckedChange={(checked) =>
                            select(
                              checked === true
                                ? [...selected, p]
                                : selected.filter((x) => x !== p),
                            )
                          }
                        />
                        {relative}
                      </label>
                    )}
                  />
                </div>
                {found.length ? (
                  <>
                    <label>{msg("Group these repositories?")}<Input
                        aria-label={msg("Group name")}
                        value={group}
                        onChange={(e) => setGroup(e.target.value)}
                      />
                    </label>
                    <DialogFooter>
                      <Button
                        type="button"
                        disabled={busy || !selected.length}
                        variant="outline"
                        onClick={() =>
                          void perform(() => importSelected(false))
                        }
                      >
                        {msg("Import separately")}
                      </Button>
                      <Button
                        type="button"
                        disabled={busy || !group.trim() || !selected.length}
                        onClick={() => void perform(() => importSelected(true))}
                      >
                        {msg("Import as group")}
                      </Button>
                    </DialogFooter>
                  </>
                ) : (
                  <p>{msg("No new repositories found within three levels.")}</p>
                )}
              </>
            ) : (
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy || !!terminal} onClick={close}>
                  {msg("Cancel")}
                </Button>
                {method === "import" && busy ? (
                  <Button type="button" onClick={() => scan.current?.abort()}>{msg("Stop scanning")}</Button>
                ) : (
                  <Button
                    disabled={
                      busy ||
                      !path.trim() ||
                      ((method === "clone" || method === "new") && !name.trim())
                    }
                  >
                    {method === "existing"
                      ? msg("Open")
                      : method === "clone"
                        ? cloned
                          ? msg("Add cloned project")
                          : msg("Clone")
                        : method === "new"
                          ? msg("Create project")
                          : msg("Scan folder")}
                  </Button>
                )}
              </DialogFooter>
            )}
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {terminal && (
          <SetupTerminal
            session={terminal}
            onExit={(code) => {
              if (code !== 0) {
                fail(msg("Clone exited with code ") + code);
                return;
              }
              if (finishedClone.current === terminal.id) return;
              finishedClone.current = terminal.id;
              setCloned(true);
              void perform(async () => {
                await api("pty/close", { id: terminal.id });
                setTerminal(null);
                await finishClone();
              });
            }}
            close={() => setTerminal(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export async function activateProject(project: Project) {
  const workspaces = await listWorkspaces(project.id);
  const primary = workspaces.find((w) => w.isMain);
  if (!primary) throw new Error(msg("Project has no primary workspace"));
  if (project.kind === "folder") {
    const layout = useWorkspaceStore.getState();
    layout.setActiveRepo(primary.path);
    layout.setSourceBranch("");
  }
  let chatId: string | undefined;
  try {
    await loadLayout(primary.id);
    const layout = currentLayout(primary.id);
    if (layout && layout.tabs.length === 0) {
      const settings = projectSettings(project.id);
      const providers = await queryClient.ensureQueryData({
        queryKey: queryKeys.providers(),
        queryFn: () => api<Provider[]>("agent/providers"),
      });
      const disabled = new Set(settings.disabledAgents);
      const ready = providers.filter((p) => p.ready && !disabled.has(p.id));
      const preferred =
        ready.find((p) => p.id === settings.provider) ??
        ready.find((p) => p.kind === "codex" || p.id === "codex") ??
        ready[0];
      if (preferred) {
        const thread = await createChat({
          workspaceId: primary.id,
          title: "New chat",
          provider: preferred.id,
        });
        const current = currentLayout(primary.id) ?? layout;
        apply(primary.id, {
          type: "open",
          tab: {
            ...makeTab(
              primary.id,
              current.activeGroupId,
              "agent-session",
              thread.id,
              thread.title,
            ),
            agentSessionAgent: preferred.id,
          },
        });
        chatId = thread.id;
      }
    }
  } catch {}
  openWorkspace(primary.id, chatId);
}
