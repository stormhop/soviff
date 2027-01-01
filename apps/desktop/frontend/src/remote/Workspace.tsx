import { remoteFetch, deadline } from "/secure.js";
import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Folder,
  GitBranch,
  RefreshCw,
} from "lucide-react";
import type { File, Line } from "../entities/session/model/generated";
import { msg } from "../shared/i18n/use-translate";
import { label, workspaceName, type Command, type Commands } from "./commands";
import { Picker, Sheet } from "./ui";
import { read, title, type Project, type Snapshot } from "./model";

type Changes = {
  version: string;
  branch: string;
  head: string;
  staged: File[];
  unstaged: File[];
  remotes: string[];
  conflicted: boolean;
  hidden: number;
};
type Note = {
  id: string;
  start: number;
  side: string;
  body: string;
  text: string;
};
type Entry = { path: string; mode: "staged" | "unstaged" | "file" };
type Detail = {
  hash: string;
  next: number;
  editable?: boolean;
  binary?: boolean;
  size?: number;
  text?: string;
  lines?: Line[];
  comments?: Note[];
  metadata?: string[];
};
type Props = {
  initial?: string;
  project: Project;
  commands: Commands;
  offline: boolean;
  openChat: (id: string) => void;
};
type View = {
  kind: string;
  workspace: string;
  path?: string;
  mode?: string;
  version?: string;
  offset?: number;
  hash?: string;
};

async function load<T>(view: View, signal: AbortSignal) {
  const response = await remoteFetch("/v1/workspace", {
    method: "POST",
    headers: { "X-Soviff-Remote": "1", "Content-Type": "application/json" },
    body: JSON.stringify(view),
    redirect: "error",
    cache: "no-store",
    signal: deadline(30000, signal),
  });
  if (!response.ok) throw Error();
  const data = await response.json();
  if (data.stale) throw Error("stale");
  return data as T;
}

function ChangeRows({
  name,
  files,
  open,
}: {
  name: string;
  files: File[];
  open: (path: string) => void;
}) {
  if (!files.length) return null;
  return (
    <section>
      <h2>
        {name} · {files.length}
      </h2>
      {files.map((file) => (
        <button
          className="file-row"
          key={file.path}
          disabled={file.submodule}
          onClick={() => open(file.path)}
        >
          <span className="file-kind">{file.status}</span>
          <span>{file.path}</span>
          {file.binary ? (
            <small>{msg("Binary")}</small>
          ) : (
            <small>
              <b>+{file.added || 0}</b> <i>−{file.deleted || 0}</i>
            </small>
          )}
          <ChevronRight size={16} />
        </button>
      ))}
    </section>
  );
}

function Prompt({
  note,
  project,
  workspace,
  commands,
  close,
  openChat,
  offline,
}: { note: Note; workspace: string; close: () => void } & Props) {
  const chats = project.chats.filter((c) => c.workspace === workspace);
  const [id, choose] = useState(chats[0]?.id || "");
  const [data, setData] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const chat = chats.find((c) => c.id === id);
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    setData(undefined);
    setFailed(false);
    read<{ snapshot: Snapshot }>(
      "chat/snapshot",
      { project: project.id, thread: id },
      abort.signal,
    )
      .then((result) => {
        if (!abort.signal.aborted) setData(result.snapshot);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [id, project.id]);
  const action = ["running", "starting", "waiting_approval"].includes(
    data?.status || "",
  )
    ? "queue"
    : "send";
  return (
    <Sheet title={msg("Send to agent")} close={close}>
      {chat ? (
        <>
          <strong>
            {[project.name, chat.repository, chat.branch || workspace]
              .filter(Boolean)
              .join(" · ")}
          </strong>
          <Picker
            name="chat"
            label={msg("Chat")}
            value={id}
            options={chats.map((item) => ({ id: item.id, name: title(item) }))}
            change={choose}
          />
          <pre>{note.body}</pre>
          {failed && <p>{msg("Chat history unavailable")}</p>}
          <button
            className="primary"
            disabled={!data || offline || commands.busy || commands.uncertain}
            onClick={async () => {
              if (!data) return;
              close();
              if (
                await commands.run({
                  action,
                  workspace,
                  thread: id,
                  provider: chat.provider,
                  branch: chat.branch,
                  mode: data.mode,
                  turn: data.turn,
                  text: note.body,
                })
              )
                openChat(id);
            }}
          >
            {label(action)}
          </button>
        </>
      ) : (
        <p>{msg("Create a chat in this workspace first.")}</p>
      )}
    </Sheet>
  );
}

export function Workspace(props: Props) {
  const { project, commands, offline } = props;
  const roots = commands.options?.workspaces.filter((w) => !w.shared);
  const [root, selectRoot] = useState(props.initial || "");
  const workspace = root || roots?.[0]?.id || "";
  const [tab, setTab] = useState<"changes" | "files">("changes");
  const [state, setState] = useState<Changes>();
  const [folder, setFolder] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [entry, setEntry] = useState<Entry>();
  const [detail, setDetail] = useState<Detail>();
  const [draft, setDraft] = useState<string>();
  const [conflict, setConflict] = useState<{
    current: Changes;
    file?: Detail;
  }>();
  const [confirm, setConfirm] = useState<Command>();
  const [note, setNote] = useState<Note>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, refresh] = useState(0);
  const request = useRef<AbortController | null>(null);
  const blocked = offline || loading || commands.busy || commands.uncertain;
  const reload = () => {
    setConflict(undefined);
    setDraft(undefined);
    setEntry(undefined);
    refresh((n) => n + 1);
  };
  useEffect(() => {
    if (!workspace) return;
    const abort = new AbortController();
    request.current?.abort();
    request.current = abort;
    setError("");
    setLoading(true);
    setState(undefined);
    setPaths([]);
    load<Changes>({ kind: "changes", workspace }, abort.signal)
      .then(async (next) => {
        if (abort.signal.aborted) return;
        setState(next);
        if (tab === "files") {
          const value = await load<{ files: string[] }>(
            { kind: "files", workspace, path: folder, version: next.version },
            abort.signal,
          );
          if (!abort.signal.aborted) setPaths(value.files);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError(msg("Cannot read this workspace. Refresh and try again."));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => {
      abort.abort();
      request.current?.abort();
    };
  }, [workspace, revision, tab, folder]);

  async function show(item: Entry, previous?: Detail) {
    if (!state) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setLoading(true);
    setEntry(item);
    if (!previous) {
      setDetail(undefined);
      setDraft(undefined);
    }
    try {
      const next = await load<Detail>(
        {
          kind: item.mode === "file" ? "file" : "diff",
          ...item,
          workspace,
          version: state.version,
          offset: previous?.next,
          hash: previous?.hash,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (previous) {
        if (item.mode === "file")
          next.text = (previous.text || "") + (next.text || "");
        else next.lines = [...(previous.lines || []), ...(next.lines || [])];
      }
      setDetail(next);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof Error && e.message === "stale"
            ? msg(
                "Files or branch changed. Refresh and review before continuing.",
              )
            : msg("File unavailable or outside this workspace."),
        );
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  if (!roots) return <p className="empty">{msg("Loading…")}</p>;
  if (!workspace)
    return <p className="empty">{msg("No available workspace")}</p>;
  const target = {
    workspace,
    branch: state?.branch || "",
    version: state?.version,
  };
  const change = entry && entry.mode !== "file";
  const siblings =
    entry && state && entry.mode !== "file" ? state[entry.mode] : [];
  const index = siblings.findIndex((f) => f.path === entry?.path);
  const comments = detail?.comments ?? [];
  const canPublish =
    state && !state.conflicted && !!state.branch && project.git;
  function ask(action: Command["action"], extra: Partial<Command> = {}) {
    setConfirm({
      ...target,
      action,
      path: entry?.path,
      mode: entry?.mode,
      hash: detail?.hash,
      ...extra,
    });
  }
  const close = () => setConfirm(undefined);
  async function apply(cmd: Command) {
    close();
    if (await commands.run(cmd)) {
      if (cmd.action === "note" && entry) await show(entry);
      else reload();
    } else if (!offline) {
      if (cmd.action !== "save" || !cmd.path) {
        reload();
        return;
      }
      const abort = new AbortController();
      request.current = abort;
      setLoading(true);
      try {
        const current = await load<Changes>(
          { kind: "changes", workspace },
          abort.signal,
        );
        const file = await load<Detail>(
          { kind: "file", workspace, path: cmd.path, version: current.version },
          abort.signal,
        );
        if (
          !abort.signal.aborted &&
          (current.version !== cmd.version || file.hash !== cmd.hash)
        )
          setConflict({ current, file });
      } catch {
        if (!abort.signal.aborted)
          setError(msg("Review the current changes before trying again."));
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }
  }
  const dirty = draft !== undefined && draft !== detail?.text;
  return (
    <div className="workspace scroll" key={entry?.path || folder || "root"}>
      <div className="workspace-bar">
        {entry ? (
          <button
            className="secondary"
            disabled={dirty}
            onClick={() => {
              setEntry(undefined);
              setDraft(undefined);
              setError("");
            }}
          >
            <ChevronLeft size={16} />
            {tab === "files" ? msg("Files") : msg("Changes")}
          </button>
        ) : (
          <Picker
            name="workspace"
            label={msg("Workspace")}
            value={workspace}
            options={roots.map((r) => ({ id: r.id, name: workspaceName(r) }))}
            change={(id) => {
              selectRoot(id);
              setFolder("");
            }}
          />
        )}
        <button
          className="reload"
          disabled={loading || offline}
          aria-label={msg("Refresh")}
          onClick={() => {
            if (
              !dirty ||
              window.confirm(
                msg("Discard the mobile draft and reload from disk?"),
              )
            )
              reload();
          }}
        >
          <RefreshCw size={18} />
        </button>
      </div>
      {state && (
        <div className="revision">
          <GitBranch size={15} />
          {state.branch || msg("Detached HEAD")} ·{" "}
          {state.head.slice(0, 10) || msg("No commits")}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">{msg("Loading…")}</p>}
      {state && !entry && (
        <>
          <div className="tabs">
            <button
              aria-pressed={tab === "changes"}
              onClick={() => setTab("changes")}
            >
              {msg("Changes")} · {state.staged.length + state.unstaged.length}
            </button>
            <button
              aria-pressed={tab === "files"}
              onClick={() => setTab("files")}
            >
              {msg("Files")}
            </button>
          </div>
          {tab === "changes" ? (
            <>
              {state.conflicted && (
                <p>{msg("Resolve conflicts on your computer first.")}</p>
              )}
              {state.hidden > 0 && (
                <p>{msg("Some untracked files are hidden.")}</p>
              )}
              {canPublish && (
                <div className="actions">
                  <button
                    className="secondary"
                    disabled={blocked || !state.staged.length}
                    onClick={() => ask("commit")}
                  >
                    {label("commit")}
                  </button>
                  <button
                    className="primary"
                    disabled={blocked || !state.head || !state.remotes.length}
                    onClick={() => ask("push", { remote: state.remotes[0] })}
                  >
                    {label("push")}
                  </button>
                </div>
              )}
              <ChangeRows
                name={msg("Staged")}
                files={state.staged}
                open={(path) => show({ path, mode: "staged" })}
              />
              <ChangeRows
                name={msg("Unstaged")}
                files={state.unstaged}
                open={(path) => show({ path, mode: "unstaged" })}
              />
              {!state.staged.length && !state.unstaged.length && (
                <p className="empty">{msg("No changes")}</p>
              )}
            </>
          ) : (
            <>
              {folder && (
                <button
                  className="file-row"
                  onClick={() =>
                    setFolder(folder.split("/").slice(0, -1).join("/"))
                  }
                >
                  <ChevronLeft size={16} />
                  {folder}
                </button>
              )}
              {paths.map((path) => (
                <button
                  className="file-row"
                  key={path}
                  onClick={() =>
                    path.endsWith("/")
                      ? setFolder(path.slice(0, -1))
                      : show({ path, mode: "file" })
                  }
                >
                  {path.endsWith("/") ? (
                    <Folder size={17} />
                  ) : (
                    <FileText size={17} />
                  )}
                  <span>{path.slice(folder ? folder.length + 1 : 0)}</span>
                </button>
              ))}
            </>
          )}
        </>
      )}
      {entry && <h2>{entry.path}</h2>}
      {entry && detail && (
        <>
          <div className="actions">
            {change && (
              <>
                {[-1, 1].map((step) => (
                  <button
                    key={step}
                    className="secondary"
                    aria-label={
                      step === 1 ? msg("Next file") : msg("Previous file")
                    }
                    disabled={blocked || !siblings[index + step]}
                    onClick={() =>
                      show({ ...entry, path: siblings[index + step].path })
                    }
                  >
                    {step === 1 ? (
                      <ChevronRight size={16} />
                    ) : (
                      <ChevronLeft size={16} />
                    )}
                  </button>
                ))}
                {project.git &&
                  !state?.conflicted &&
                  !detail.binary &&
                  detail.hash && (
                    <button
                      className="primary"
                      disabled={blocked}
                      onClick={() =>
                        ask(entry.mode === "staged" ? "unstage" : "stage")
                      }
                    >
                      {label(entry.mode === "staged" ? "unstage" : "stage")}
                    </button>
                  )}
                <button
                  className="secondary"
                  disabled={blocked}
                  onClick={() => show({ ...entry, mode: "file" })}
                >
                  {msg("Open file")}
                </button>
              </>
            )}
            {detail.editable &&
              project.edit &&
              (draft === undefined ? (
                <button
                  className="primary"
                  onClick={() => setDraft(detail.text || "")}
                >
                  {msg("Edit")}
                </button>
              ) : (
                <>
                  <button
                    className="secondary"
                    onClick={() => setDraft(undefined)}
                  >
                    {msg("Cancel")}
                  </button>
                  <button
                    className="primary"
                    disabled={blocked || !dirty}
                    onClick={() => ask("save", { text: draft })}
                  >
                    {label("save")}
                  </button>
                </>
              ))}
          </div>
          {detail.binary ? (
            <p>{msg("Binary file. Preview unavailable.")}</p>
          ) : change ? (
            <>
              <p className="hint">{msg("Tap a line to comment.")}</p>
              <div className="patch">
                {detail.lines?.map((row, i) => (
                  <button
                    key={i}
                    data-kind={row.kind}
                    disabled={
                      blocked ||
                      !(row.new || row.old) ||
                      row.kind === "hunk" ||
                      row.kind === "meta"
                    }
                    onClick={() => ask("note", { line: i })}
                  >
                    <span>{row.new || row.old || ""}</span>
                    <code>
                      {row.kind === "add"
                        ? "+"
                        : row.kind === "delete"
                          ? "−"
                          : " "}
                      {row.text}
                    </code>
                  </button>
                ))}
              </div>
              {detail.metadata?.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
              {comments.map((c) => (
                <article className="note" key={c.id}>
                  <strong>
                    {entry.path}:{c.start}
                  </strong>
                  <p>{c.body}</p>
                  {project.control && (
                    <button
                      className="secondary"
                      disabled={blocked}
                      onClick={() =>
                        setNote({
                          ...c,
                          body: [
                            msg("Review comment"),
                            entry.path + ":" + c.start,
                            c.text,
                            c.body,
                          ].join("\n"),
                        })
                      }
                    >
                      {msg("Send to agent")}
                    </button>
                  )}
                </article>
              ))}
            </>
          ) : draft !== undefined ? (
            <textarea
              className="editor"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              aria-label={msg("File contents")}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          ) : (
            <pre className="source">{detail.text}</pre>
          )}
          {!!detail.next && (
            <button
              className="earlier"
              disabled={blocked}
              onClick={() => show(entry, detail)}
            >
              {msg("Load more")}
            </button>
          )}
        </>
      )}
      {conflict && (
        <Sheet
          title={msg("File changed on the computer")}
          close={() => setConflict(undefined)}
        >
          <strong>
            {entry?.path} · {conflict.current.branch}
          </strong>
          <p>{msg("Current version")}</p>
          <pre className="disk-version">
            {conflict.file?.text ??
              msg("File unavailable or outside this workspace.")}
          </pre>
          <p>{msg("Mobile draft")}</p>
          <pre className="disk-version">{draft}</pre>
          {conflict.file?.editable && (
            <>
              <button
                className="primary"
                onClick={() => {
                  setState(conflict.current);
                  setDetail(conflict.file);
                  setDraft(undefined);
                  setConflict(undefined);
                  commands.dismiss();
                }}
              >
                {msg("Use computer version")}
              </button>
              {state?.branch === conflict.current.branch &&
                state?.head === conflict.current.head && (
                  <button
                    className="secondary"
                    onClick={() => {
                      setState(conflict.current);
                      setDetail(conflict.file);
                      setConflict(undefined);
                      commands.dismiss();
                    }}
                  >
                    {msg("Keep editing my draft")}
                  </button>
                )}
            </>
          )}
        </Sheet>
      )}
      {confirm && state && (
        <Sheet title={label(confirm.action)} close={close}>
          <strong>
            {[
              project.name,
              roots?.find((w) => w.id === workspace)?.repository,
              state.branch,
              state.head.slice(0, 10),
            ]
              .filter(Boolean)
              .join(" · ")}
          </strong>
          {confirm.path && <p>{confirm.path}</p>}
          {confirm.action === "commit" && (
            <>
              {state.staged.map((f) => (
                <div key={f.path}>{f.path}</div>
              ))}
              <textarea
                aria-label={msg("Commit message")}
                placeholder={msg("Commit message")}
                value={confirm.text || ""}
                onChange={(e) =>
                  setConfirm({ ...confirm, text: e.target.value })
                }
              />
            </>
          )}
          {confirm.action === "push" && (
            <>
              <Picker
                name="remote"
                label={msg("Remote")}
                value={confirm.remote || ""}
                options={state.remotes.map((name) => ({ id: name, name }))}
                disabled={state.remotes.length < 2}
                change={(remote) => setConfirm({ ...confirm, remote })}
              />
              <p className="field-note">
                {confirm.remote}/{state.branch}
              </p>
            </>
          )}
          {confirm.action === "note" && (
            <>
              <pre>{detail?.lines?.[confirm.line!]?.text}</pre>
              <textarea
                maxLength={8192}
                aria-label={msg("Comment")}
                placeholder={msg("Comment")}
                value={confirm.text || ""}
                onChange={(e) =>
                  setConfirm({ ...confirm, text: e.target.value })
                }
              />
            </>
          )}
          {["stage", "unstage", "commit", "push"].includes(confirm.action) && (
            <p>{msg("Git may run local hooks and external tools.")}</p>
          )}
          <button
            className="primary"
            disabled={
              blocked ||
              (["note", "commit"].includes(confirm.action) &&
                !confirm.text?.trim())
            }
            onClick={() => apply(confirm)}
          >
            {msg("Confirm")}
          </button>
        </Sheet>
      )}
      {note && (
        <Prompt
          {...props}
          workspace={workspace}
          note={note}
          close={() => setNote(undefined)}
        />
      )}
    </div>
  );
}
