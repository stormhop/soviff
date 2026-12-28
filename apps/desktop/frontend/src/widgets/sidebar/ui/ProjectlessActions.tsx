import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Ellipsis, FolderInput, Pencil, Trash2 } from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { Thread } from "../../../entities/session/model/types";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { workspaceLabel } from "../../../entities/workspace/model/workspace-name";
import { projectSpaceName } from "../../../entities/space/model/spaces";
import { canStartChat } from "../../../pages/welcome/ui/HomeControls";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "../../../shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { SelectField } from "../../../shared/ui/select";
import { ChatRowDialog } from "./ChatRowDialog";

function ContinueInProject({ thread, close }: { thread: Thread; close: () => void }) {
  const projects = useProjectsStore((s) => s.byId);
  const workspaces = useWorkspacesStore((s) => s.byId);
  const targets = Object.values(workspaces).filter(
    (w) => !w.hiddenAt && !w.archivedCheckout && canStartChat(w, projects[w.projectId]),
  );
  const [workspaceId, setWorkspaceId] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const files = useQuery({
    queryKey: ["projectless-files", thread.id],
    queryFn: ({ signal }) => api<string[]>("chat/projectless-files", { id: thread.id }, signal),
    retry: false,
    gcTime: 0,
  });
  const selected = targets.find((w) => w.id === workspaceId);
  async function copy() {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      const copy = await api<Thread>("chat/continue-in-project", { id: thread.id, workspaceId, paths });
      close();
      useRouterStore.getState().navigate({ screen: "workspaces", workspaceId, tabId: "chat:" + copy.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent size="form" busy={busy} scrollable>
        <DialogTitle>{msg("Continue in project")}</DialogTitle>
        <DialogDescription>
          {msg("Copy “{{title}}” to a new chat. The original stays in “Without a project”.", {
            title: chatDisplayTitle(thread.title),
          })}
        </DialogDescription>
        <SelectField
          className="w-full"
          aria-label={msg("Project and workspace")}
          placeholder={msg("Project and workspace")}
          value={workspaceId}
          onValueChange={(id) => {
            setWorkspaceId(id);
            setError("");
          }}
          disabled={busy}
          options={targets.map((w) => ({
            value: w.id,
            label: [
              projectSpaceName(w.projectId),
              projects[w.projectId].displayName,
              workspaceLabel(w) !== projects[w.projectId].displayName ? workspaceLabel(w) : w.branch,
            ]
              .filter(Boolean)
              .join(" / "),
          }))}
        />
        {selected && <p className="break-all text-xs text-muted-foreground">{selected.path}</p>}
        {!targets.length && <p className="text-xs">{msg("No available workspaces")}</p>}
        {!!files.data?.length && (
          <fieldset className="grid min-w-0 gap-2" disabled={busy}>
            <legend className="mb-2 text-xs">{msg("Copy selected files to the workspace root")}</legend>
            {files.data.map((path) => (
              <label key={path} className="flex items-center gap-2 break-all text-ui">
                <Checkbox
                  checked={paths.includes(path)}
                  onCheckedChange={(checked) => {
                    setPaths((prior) => (checked ? [...prior, path] : prior.filter((p) => p !== path)));
                    setError("");
                  }}
                />
                {path}
              </label>
            ))}
          </fieldset>
        )}
        {(error || files.error) && (
          <p className="text-xs text-destructive" role="alert">
            {error || files.error?.message}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {msg("Cancel")}
          </Button>
          <Button disabled={!selected || !files.isSuccess || busy} onClick={() => void copy()}>
            {msg("Continue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectlessActions({ thread }: { thread: Thread }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"rename" | "delete" | "copy">();
  const close = () => setDialog(undefined);
  const hasProjects = useProjectsStore((s) => !!s.ids.length);
  const active = ["starting", "running", "waiting_approval", "paused"].includes(thread.status);
  async function save(title: string) {
    if (dialog === "rename") {
      const updated = await api<Thread>("thread/rename", { id: thread.id, title });
      useThreadsStore.setState((s) => ({ threadsById: { ...s.threadsById, [thread.id]: updated } }));
      return;
    }
    await api("thread/delete", { id: thread.id });
    useThreadsStore.getState().clearDraft("", thread.id);
    const router = useRouterStore.getState();
    if (router.route.screen === "projectless" && router.route.threadId === thread.id) {
      router.navigate({ screen: "projectless" }, { replace: true });
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} className="projectless-actions" variant="ghost-muted" size="icon-xs" aria-label={msg("Chat actions")}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement === document.body) {
            trigger.current?.parentElement?.querySelector("button")?.focus({ preventScroll: true });
          }
        }}>
          <DropdownMenuItem onSelect={() => setDialog("rename")}>
            <Pencil />
            {msg("Rename chat")}
          </DropdownMenuItem>
          {hasProjects && (
            <DropdownMenuItem disabled={active} onSelect={() => setDialog("copy")}>
              <FolderInput />
              {msg("Continue in project…")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={active} onSelect={() => setDialog("delete")}>
            <Trash2 />
            {msg("Delete chat")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "copy" ? (
        <ContinueInProject thread={thread} close={close} />
      ) : (
        dialog && (
          <ChatRowDialog dialog={dialog} title={chatDisplayTitle(thread.title)} save={save} close={close} projectless />
        )
      )}
    </>
  );
}
