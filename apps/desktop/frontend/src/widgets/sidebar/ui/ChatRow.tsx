import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { memo, useState } from "react";
import type { Thread } from "../../../entities/session/model/types";
import { api } from "../../../shared/api/client";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { AgentStateDot } from "../../../shared/ui/agent-state-dot";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "../../../shared/ui/dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "../../../shared/ui/context-menu";
import { openWorkspace, reportError } from "./WorkspaceMenu";

function shortModel(model: string) {
  if (!model || model.startsWith("fake-")) return "";
  const name = model.split("/").at(-1) || model;
  return (
    name.match(/(?:^|-)(opus|sonnet|haiku)(?:-|$)/i)?.[1].toLowerCase() ??
    name.replace(/-\d{4}-\d{2}-\d{2}$/, "")
  );
}

export const ChatRow = memo(function ChatRow({
  thread,
  provider,
  agentName,
  age,
  cacheMinutes,
  current,
  worker,
}: {
  thread: Thread;
  provider: string;
  agentName?: string;
  age: string;
  cacheMinutes: number;
  current: boolean;
  worker: boolean;
}) {
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!dialog || busy) return;
    setBusy(true);
    try {
      await api("thread/" + dialog, {
        id: thread.id,
        ...(dialog === "rename" && { title: title.trim() }),
      });
      setDialog(null);
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            className={
              "ws-chat flex h-6 w-full min-w-0 items-center gap-1 rounded-md px-1 text-[11px] leading-none text-muted-foreground hover:bg-worktree-sidebar-accent/55" +
              (current ? " bg-worktree-sidebar-accent" : "")
            }
            aria-current={current || undefined}
            onClick={() => openWorkspace(thread.workspaceId!, thread.id)}
          >
            <AgentStateDot status={thread.status} />
            <AgentIcon agent={provider} className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-left">
              {chatDisplayTitle(thread.title, agentName, provider)}
            </span>
            {worker && <small>worker</small>}
            <span className="max-w-1/3 truncate font-mono text-2xs">
              {shortModel(thread.model)}
            </span>
            {cacheMinutes>0 && <span className="shrink-0 text-2xs tabular-nums" aria-label={cacheMinutes+" minutes of prompt cache remaining"}>{cacheMinutes}m cache</span>}
            <time className="shrink-0 text-2xs" dateTime={thread.updatedAt}>{age}</time>
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem
            onSelect={() => {
              setTitle(thread.title);
              setDialog("rename");
            }}
          >
            Rename chat
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() =>
              void api("thread/archive", { id: thread.id }).catch(reportError)
            }
          >
            Archive chat
          </ContextMenuItem>
          {!thread.worktree && (
            <ContextMenuItem
              variant="destructive"
              onSelect={() => setDialog("delete")}
            >
              Delete chat…
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>
      {dialog && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setDialog(null);
          }}
        >
          <DialogContent size="form" aria-describedby={undefined}>
            <DialogTitle>
              {dialog === "rename" ? "Rename chat" : "Delete chat?"}
            </DialogTitle>
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {dialog === "rename" ? (
                <Input
                  aria-label="Chat name"
                  autoFocus
                  maxLength={200}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              ) : (
                <p className="text-sm">
                  Permanently delete “{thread.title}” and its history?
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setDialog(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={dialog === "delete" ? "destructive" : "default"}
                  disabled={busy || (dialog === "rename" && !title.trim())}
                >
                  {dialog === "rename" ? "Save" : "Delete chat"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
});
