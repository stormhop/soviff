import { Checkbox } from "@/components/ui/checkbox";
import { listWorkspaces } from "../../shared/api/workspaces";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { openWorkspace } from "../../widgets/sidebar/ui/WorkspaceMenu";

import { useEffect, useRef, useState } from "react";
import { FolderOpen, Globe, FolderSearch, Plus } from "lucide-react";
import { api } from "../../shared/api/client";
import { addProject, listProjects } from "../../shared/api/workspaces";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import { formatKeys, nativeWindow } from "../../app/platform";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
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
}: {
  choose: (method: Method) => void;
}) {
  function action([id, label, Icon, description]: (typeof methods)[number]) {
    const primary = id === "existing";
    return (
      <button
        type="button"
        key={id}
        aria-label={label}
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
          <span className="block text-sm font-medium leading-5">{label}</span>
          <span className="block text-xs leading-4 text-muted-foreground">
            {description}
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
  return (
    <div className="space-y-3 pt-2">
      {action(methods[0])}
      <div className="space-y-1.5">
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Other options
        </p>
        <div className="overflow-hidden rounded-md border border-input bg-background">
          {methods.slice(1).map(action)}
        </div>
      </div>
    </div>
  );
}

export function ProjectAdmission() {
  const method = useAdmission((s) => s.method);
  return method ? <AdmissionForm key={method} method={method} /> : null;
}
function AdmissionForm({ method }: { method: Method | "menu" }) {
  const added = useAdmission((s) => s.added);
  const [path, setPath] = useState(""),
    [url, setUrl] = useState(""),
    [name, setName] = useState("");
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
  const scan = useRef<AbortController | null>(null);
  const close = () =>
    useAdmission.setState({ method: undefined, added: undefined });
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
    }
  }
  const picked = useRef(false);
  useEffect(() => {
    if (method === "existing" && nativeWindow && !picked.current) {
      picked.current = true;
      void perform(pick);
    }
  }, [method]);
  async function finish(project: Project) {
    await (added ?? activateProject)(project);
    close();
  }
  async function submit() {
    if (method === "existing") {
      const folder = await api<{ repo: string; needsGit: boolean }>(
        "project/open",
        { repo: path },
      );
      const known = (await listProjects()).find(
        (project) => project.path === folder.repo,
      );
      if (known) return finish(known);
      if (folder.needsGit) {
        setPath(folder.repo);
        setPlain(true);
        return;
      }
      return finish(await addProject(folder.repo));
    }
    if (method === "new")
      return finish(
        await api<Project>("project/create", {
          dir: path,
          name,
          action: initialize ? "git" : "folder",
        }),
      );
    if (method === "clone") {
      if (cloned) return finish(await addProject(path + "/" + name));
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
      setGroup(path.split("/").filter(Boolean).pop() || "Projects");
    } finally {
      scan.current = null;
    }
  }
  async function importSelected(grouped: boolean) {
    const projects = await api<Project[]>("project/import", {
      repos: selected,
      name: grouped ? group.trim() : "",
    });
    await finish(projects[0]);
  }
  const title = methods.find(([id]) => id === method)?.[1] ?? "Add project";
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy && !terminal) close();
      }}
    >
      <DialogContent size="form" showCloseButton aria-describedby={undefined}>
        <DialogTitle>{title}</DialogTitle>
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
                <label>
                  Repository URL
                  <Input
                    required
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setName(
                        e.target.value
                          .split(/[/:]/)
                          .filter(Boolean)
                          .pop()
                          ?.replace(/\.git$/, "") || "",
                      );
                    }}
                  />
                </label>
              )}
              <label>
                {method === "existing"
                  ? "Project folder path"
                  : method === "import"
                    ? "Folder to scan"
                    : "Parent directory"}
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
                      Browse…
                    </Button>
                  )}
                </span>
              </label>
              {(method === "clone" || method === "new") && (
                <label>
                  Folder name
                  <Input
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
                  />
                  Initialize Git
                </label>
              )}
            </fieldset>
            {plain ? (
              <>
                <p>This folder has no Git repository.</p>
                <div className="ob-line">
                  <Button
                    disabled={busy}
                    type="button"
                    variant="outline"
                    onClick={() =>
                      void perform(async () => finish(await addProject(path)))
                    }
                  >
                    Add as folder
                  </Button>
                  <Button
                    disabled={busy}
                    type="button"
                    onClick={() =>
                      void perform(async () => {
                        await api("project/init", { repo: path });
                        await finish(await addProject(path));
                      })
                    }
                  >
                    Initialize Git
                  </Button>
                </div>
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
                    <label>
                      Group these repositories?
                      <Input
                        aria-label="Group name"
                        value={group}
                        onChange={(e) => setGroup(e.target.value)}
                      />
                    </label>
                    <div className="ob-line">
                      <Button
                        type="button"
                        disabled={busy || !selected.length}
                        variant="outline"
                        onClick={() =>
                          void perform(() => importSelected(false))
                        }
                      >
                        Import separately
                      </Button>
                      <Button
                        type="button"
                        disabled={busy || !group.trim() || !selected.length}
                        onClick={() => void perform(() => importSelected(true))}
                      >
                        Import as group
                      </Button>
                    </div>
                  </>
                ) : (
                  <p>No new repositories found within three levels.</p>
                )}
              </>
            ) : (
              <div className="ob-line">
                {method === "import" && busy ? (
                  <Button type="button" onClick={() => scan.current?.abort()}>
                    Stop scanning
                  </Button>
                ) : (
                  <Button
                    disabled={
                      busy ||
                      !path.trim() ||
                      ((method === "clone" || method === "new") && !name.trim())
                    }
                  >
                    {method === "existing"
                      ? "Open"
                      : method === "clone"
                        ? cloned
                          ? "Add cloned project"
                          : "Clone"
                        : method === "new"
                          ? "Create project"
                          : "Scan folder"}
                  </Button>
                )}
              </div>
            )}
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {terminal && (
          <SetupTerminal
            session={terminal}
            onExit={(code) => {
              if (code === 0) setCloned(true);
              else fail("Clone exited with code " + code);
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
  if (!primary) throw new Error("Project has no primary workspace");
  if (project.kind === "folder") {
    const layout = useWorkspaceStore.getState();
    layout.setActiveRepo(primary.path);
    layout.setSourceBranch("");
  }
  openWorkspace(primary.id);
}
