import { useEffect, useRef, useState } from "react";
import { api } from "../../../shared/api/client";
import { useRouterStore } from "../../../shared/router/hash-router";
import { Icon } from "../../../shared/ui/Icon";
import { Popover } from "../../../shared/ui/Popover";
import { WorkspaceDialog } from "../../../shared/ui/WorkspaceDialog";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { Thread, ThreadListResponse } from "../../../entities/session/model/types";
import { startNewThread } from "../../../entities/workspace/model/workspace-actions";
import { useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";

type Props = {
  thread: Thread;
  anchor: HTMLElement | null;
  point?: { x: number; y: number };
  onClose: () => void;
};

function report(error: unknown) {
  useWorkspaceStore.getState().setToast(error instanceof Error ? error.message : String(error));
}

export async function renameThread(thread: Thread, title: string) {
  const update = (value:string) => useThreadsStore.setState(s => {
    const current=s.threadsById[thread.id];
    return current ? {threadsById:{...s.threadsById,[thread.id]:{...current,title:value}}} : s;
  });
  update(title);
  try {
    return await api<Thread>("thread/rename",{id:thread.id,title});
  } catch (e) {
    if (useThreadsStore.getState().threadsById[thread.id]?.title === title) update(thread.title);
    throw e;
  }
}

export function ThreadActions({ thread, anchor, point, onClose }: Props) {
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [title, setTitle] = useState(thread.title);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const status = useThreadsStore((state) => state.threadsById[thread.id]?.status ?? thread.status);
  const running = ["running", "starting", "waiting_approval"].includes(status);
  const deleteLabel = thread.worktree ? "Delete thread and worktree" : "Delete thread";
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
    return () => { if (anchor?.isConnected) anchor.focus({ preventScroll: true }); };
  }, [anchor]);

  async function submit(action: "rename" | "delete" | "archive") {
    setBusy(true);
    try {
      const updated = action === "rename" ? await renameThread(thread,title.trim()) : await api<Thread>(`thread/${action}`, {
        id: thread.id, title: title.trim(), confirmWorktreeDelete: action === "delete" && Boolean(thread.worktree),
      });
      const threads = useThreadsStore.getState();
      if (action === "delete") {
        threads.applyEvent({ type: "thread.deleted", threadId: thread.id, seq: 0, time: "" });
      } else {
        threads.applyEvent({ type: "thread.updated", threadId: thread.id, seq: 0, time: updated.updatedAt, data: updated });
      }
      const { route } = useRouterStore.getState();
      if (action !== "rename" && route.screen === "agent" && (route.threadId === thread.id || threads.activeThreadId === thread.id)) {
        startNewThread(thread.repo);
      }
      useWorkspaceStore.getState().setToast({ rename: "Thread renamed", archive: "Thread archived", delete: "Thread deleted" }[action]);
      onClose();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Popover anchor={anchor} point={point} open={!dialog} onClose={onClose}>
      <div className="thread-actions" onKeyDown={(event) => {
        if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }}>
        <button ref={first} type="button" className="opt" disabled={busy} onClick={() => setDialog("rename")}><Icon name="pencil" size={14} />Rename thread</button>
        <button type="button" className="opt" disabled={running || busy} onClick={() => void submit("archive")}><Icon name="archive" size={14} />Archive thread</button>
        <div className="pop-sep" />
        <button type="button" className="opt danger" disabled={running || busy} onClick={() => setDialog("delete")}><Icon name="trash" size={14} />Delete thread</button>
      </div>
    </Popover>
    {dialog && <WorkspaceDialog role={dialog === "delete" ? "alertdialog" : undefined} label={dialog === "delete" ? deleteLabel + "?" : "Rename thread"} className="modal-dialog" onDismiss={() => { if (!busy) onClose(); }}>
      <form onSubmit={(event) => { event.preventDefault(); if (!busy) void submit(dialog); }}>
        <div className="modal-head"><h2>{dialog === "delete" ? deleteLabel + "?" : "Rename thread"}</h2></div>
        <div className="modal-body">{dialog === "rename"
          ? <input className="text-input" aria-label="Thread title" required maxLength={200} value={title} onFocus={(event) => event.target.select()} onChange={(event) => setTitle(event.target.value)} />
          : <>Permanently delete “{thread.title}” and its history? {thread.worktree && <>This also removes the worktree and its uncommitted changes in <code>{thread.worktree}</code>.</>}</>}</div>
        <div className="modal-foot">
          <button type="button" className="btn" data-dialog-focus={dialog === "delete" ? true : undefined} disabled={busy} onClick={onClose}>Cancel</button>
          <button className={dialog === "delete" ? "btn danger" : "btn primary"} disabled={busy || (dialog === "rename" && !title.trim())}>{dialog === "delete" ? deleteLabel : "Save"}</button>
        </div>
      </form>
    </WorkspaceDialog>}
  </>;
}

export function ArchivedThreads({ onClose }: { onClose: () => void }) {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<ThreadListResponse>("threads/list", { includeArchived: true }, controller.signal)
      .then((result) => setThreads(result.threads.filter((thread) => thread.archived)))
      .catch((cause) => { if (!controller.signal.aborted) setError(String(cause)); });
    return () => controller.abort();
  }, []);
  async function restore(id: string) {
    setBusy(id);
    setError("");
    try {
      const thread = await api<Thread>("thread/restore", { id });
      useThreadsStore.getState().applyEvent({ type: "thread.updated", threadId: id, data: thread, seq: 0, time: thread.updatedAt });
      setThreads((prev) => prev?.filter((item) => item.id !== id) || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy("");
    }
  }
  return <WorkspaceDialog label="Archived threads" className="modal-dialog" onDismiss={onClose}>
    <div className="modal-head"><h2>Archived threads</h2></div>
    <div className="modal-body archive-list">
      {error && <div role="alert">{error}</div>}
      {!error && !threads && "Loading…"}
      {threads?.length === 0 && "No archived threads"}
      {threads?.map((t) => <div key={t.id} className="archive-row"><div><strong>{t.title}</strong><small>{t.repo}</small></div>
        <button type="button" className="btn sm" disabled={Boolean(busy)} onClick={() => void restore(t.id)}>Restore</button>
      </div>)}
    </div>
    <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Close</button></div>
  </WorkspaceDialog>;
}
