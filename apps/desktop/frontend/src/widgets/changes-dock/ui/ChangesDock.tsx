import { useShallow } from "zustand/react/shallow";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { DiffStat, fileStatus } from "../../../shared/ui/DiffStat";
import { Disclosure } from "../../../shared/ui/Disclosure";
import { useState } from "react";
import type { Snapshot } from "../../../entities/diff/model/types";
import type { Provider } from "../../../entities/provider/model/types";
import type { MCPServer } from "../../../entities/settings/model/settings-store";
import type { Thread, CommandPayload, ReadPayload, SearchPayload, ErrorPayload, FileChangePayload } from "../../../entities/session/model/types";
import { projectNameFromPath } from "../../../entities/session/model/types";
import { Icon } from "../../../shared/ui/Icon";
import { Button, IconButton } from "../../../shared/ui/Primitives";
import type { ShellColumn } from "../../../shared/ui/AppShell";

type Props = {
  width: number;
  onResize: (width: number) => void;
  repo: string;
  branch: string;
  thread: Thread | null;

  provider?: Provider;
  servers: MCPServer[];
  snapshot?: Snapshot;
  error?: string;
  onOpenSettings: () => void;
  onOpenReview: (path?: string) => void;
  onRefresh: () => void;

};

export function useChangesDockColumn(props: Props): ShellColumn {
  const [tab, setTab] = useState<"session" | "terminal">("session");
  return {
    id: "changes-dock", kind: "dock", width: props.width, minWidth: 280, maxWidth: 640, onResize: props.onResize,
    toolbar: <>
      <div className="tabs">
        <button className={`tab nd ${tab === "session" ? "on" : ""}`} aria-pressed={tab === "session"} onClick={() => setTab("session")}>Session</button>
        <button className={`tab nd ${tab === "terminal" ? "on" : ""}`} aria-pressed={tab === "terminal"} onClick={() => setTab("terminal")}>Terminal</button>
      </div>
      <div className="tb-spacer" />
      {tab === "session" && <IconButton icon="refresh" tip="Refresh changes" onClick={props.onRefresh} />}
    </>,
    body: tab === "terminal"
      ? <div className="term scroll"><TerminalOutput threadId={props.thread?.id || ""} /></div>
      : <SessionDetails key={props.thread?.id || props.repo} {...props} />,
  };
}

function SessionDetails({ repo, branch, thread, provider, servers, snapshot, error, onOpenSettings, onOpenReview }: Props) {
  const items = useThreadsStore(useShallow(s => (s.itemIdsByThread[thread?.id || ""] || []).map(id => s.itemsById[id]).filter(it => it.kind === "file_change")));
  const usage = thread?.usage;
  const contextWindow = usage?.contextWindow || 0;
  const used = usage?.contextTokens;
  const files = snapshot?.files || [];
  const changedPaths = new Set(files.map((file) => file.path));
  const added = files.reduce((total, file) => total + (file.added || 0), 0);
  const deleted = files.reduce((total, file) => total + (file.deleted || 0), 0);
  const outputs = [...new Set(items.flatMap((item) => item.kind === "file_change"
    ? ((item.payload as FileChangePayload | null)?.changes || []).map((change) => change.path).filter(Boolean) : []))];
  return <aside className="session-details scroll" aria-label="Session details">
    <section>
      <h2>Environment</h2>
      <div className="session-row"><Icon name="terminal" /><span>This computer</span></div>
      {repo && <div className="session-row"><Icon name={thread?.worktree ? "layers" : "folder"} /><div>{projectNameFromPath(repo)}<small>{repo}</small></div></div>}
      {branch && <div className="session-row"><Icon name="branch" /><span>{branch}</span></div>}
      {provider && <div className="session-row"><Icon name="plug" /><span>{provider.name}<small>{thread?.model || provider.model}</small></span></div>}
    </section>
    {thread && <section>
      <Disclosure label={<>Context{contextWindow > 0 && used != null && <span>{Math.round(used * 100 / contextWindow)}%</span>}</>}>
        {contextWindow > 0 && used != null
          ? <><progress aria-label="Context usage" value={used} max={contextWindow} /><small>{used.toLocaleString()} of {contextWindow.toLocaleString()} tokens</small></>
          : <small>Context window usage is unavailable for this session.</small>}
        {usage?.inputTokens != null && <small>{usage.inputTokens.toLocaleString()} input tokens</small>}
        {usage?.outputTokens != null && <small>{usage.outputTokens.toLocaleString()} output tokens</small>}
      </Disclosure>
    </section>}
    <section><Disclosure label={<>MCP servers<span>{servers.filter((server) => server.enabled).length} enabled</span></>}>
      {servers.map((server) => <div key={server.name} className="session-row"><Icon name="server" /><span>{server.name}<small>{server.enabled ? "Enabled" : "Disabled"}</small></span></div>)}
      <Button size="sm" onClick={onOpenSettings}>Configure servers</Button>
    </Disclosure></section>
    {outputs.length > 0 && <section><Disclosure open label={<>Session files<span>{outputs.length}</span></>}>
      {outputs.map((path) => changedPaths.has(path)
        ? <button className="session-file" key={path} onClick={() => onOpenReview(path)}><Icon name="doc" /><span>{path}</span><Icon name="chevRight" size={12} /></button>
        : <div className="session-row" key={path}><Icon name="doc" /><span>{path}</span></div>)}
    </Disclosure></section>}
    <section>
      <h2>Working tree changes</h2>
      {error ? <div role="alert">{error}</div> : !snapshot ? <small>{repo ? "Loading changes…" : "Open a project to see changes."}</small> : <>
        <div className="session-row"><Icon name="diff" /><span>{files.length} changed {files.length === 1 ? "file" : "files"}</span>
          <DiffStat added={added} deleted={deleted} /></div>
        {files.map((file) => <button key={file.path} className="session-file" onClick={() => onOpenReview(file.path)}>
          <span className={`status-letter ${fileStatus(file.status)}`}>{fileStatus(file.status)}</span><span>{file.path}</span><DiffStat {...file} /><Icon name="chevRight" size={12} />
        </button>)}
        <Button size="sm" onClick={() => onOpenReview()}><Icon name="expand" size={12} />Open full review</Button>
      </>}
    </section>
  </aside>;
}

function TerminalOutput({ threadId }: {threadId:string}) {
  const threadItems = useThreadsStore(useShallow(s => (s.itemIdsByThread[threadId] || []).map(id => s.itemsById[id])));
  const toolItems = threadItems.filter(
    (it) => it.kind !== "user_message" && it.kind !== "assistant_message",
  );
  if (toolItems.length === 0) {
    return <span className="faint">No tool output in this thread yet.</span>;
  }
  return toolItems.map((it) => {
    let label = it.kind;
    let body = "";
    if (it.kind === "command") {
      const p = (it.payload || {}) as CommandPayload;
      label = "$ " + (p.command || "");
      body = p.output || "";
    } else if (it.kind === "file_change") {
      const p = (it.payload || {}) as FileChangePayload;
      label = "file_change";
      body = (p.changes || []).map((c) => `${c.kind} ${c.path}`).join("\n");
    } else if (it.kind === "read") {
      const p = (it.payload || {}) as ReadPayload;
      label = "read";
      body = p.path || "";
    } else if (it.kind === "search") {
      const p = (it.payload || {}) as SearchPayload;
      label = "search";
      body = [p.query, p.path, p.output].filter(Boolean).join("\n");
    } else if (it.kind === "error") {
      const p = (it.payload || {}) as ErrorPayload;
      label = "error";
      body = p.message || "";
    }
    return (
      <div key={it.id} className="terminal-entry">
        <span className="p">{label}</span>{" "}
        <span className="c">{body}</span>
      </div>
    );
  });
}
