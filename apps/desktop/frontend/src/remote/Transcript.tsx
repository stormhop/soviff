import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowDown,
  ChevronRight,
  FilePenLine,
  FileText,
  Globe,
  Search,
  SquareTerminal,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import { Controls } from "./Controls";
import type { Commands } from "./commands";
import type { Project } from "./model";
import { subscribeChat } from "/stream.js";
import { msg } from "../shared/i18n/use-translate";
import { prepareChatMarkdown } from "../widgets/native-chat/transcript/lib/chat-markdown";
import { splitMarkdown } from "../widgets/native-chat/transcript/lib/markdown-chunks";
import type { ThreadStatus } from "../entities/session/model/generated";
import { read, type Chat, type Entry, type Page, type Snapshot } from "./model";

const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      skipHtml
      disallowedElements={["a", "img", "input"]}
      unwrapDisallowed
    >
      {text}
    </ReactMarkdown>
  );
});

function Tool({
  project,
  thread,
  item,
}: {
  project: string;
  thread: string;
  item: Entry;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let timer: number;
    async function load() {
      try {
        const content = await read<string>(
          "chat/output",
          { project, thread, item: item.id },
          controller.signal,
        );
        if (!controller.signal.aborted) setText(content || msg("No output"));
      } catch {
        if (!controller.signal.aborted) setText(msg("Output unavailable"));
      }
      if (!controller.signal.aborted && item.status === "in_progress")
        timer = window.setTimeout(load, 1500);
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, project, thread, item.id, item.status]);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <Action item={item} />
        <ChevronRight className="turn" size={15} />
      </summary>
      {open && <pre>{text ?? msg("Loading…")}</pre>}
    </details>
  );
}

const icons: Record<string, typeof Wrench> = {
  command: SquareTerminal,
  read: FileText,
  search: Search,
  web: Globe,
  file_change: FilePenLine,
};

function fileName(path: string) {
  return path.split(/[\\/]/).at(-1) || path;
}

function Action({ item }: { item: Entry }) {
  const names: Record<string, string> = {
    command: msg("Command"),
    read: msg("Read"),
    search: msg("Search"),
    web: msg("Web"),
    file_change: msg("Edited"),
  };
  const Icon = icons[item.kind] || Wrench;
  const files = item.files ?? [];
  return (
    <span className="action" data-state={item.status}>
      <Icon size={15} />
      <span className="clip-line">
        {names[item.kind] || msg("Tool")}{" "}
        <b>
          {files.length
            ? files.map((file) => fileName(file.path)).join(", ")
            : item.kind === "read"
              ? fileName(item.detail || "")
              : item.detail}
        </b>
      </span>
      {files.length > 0 && (
        <span className="delta">
          <i>+{files.reduce((sum, file) => sum + file.added, 0)}</i>{" "}
          <s>−{files.reduce((sum, file) => sum + file.deleted, 0)}</s>
        </span>
      )}
    </span>
  );
}

function Step({
  item,
  project,
  thread,
}: {
  item: Entry;
  project: string;
  thread: string;
}) {
  return item.kind === "file_change" ? (
    <div className="step">
      <Action item={item} />
    </div>
  ) : (
    <Tool project={project} thread={thread} item={item} />
  );
}

const Steps = memo(
  function Steps({
    items,
    project,
    thread,
  }: {
    items: Entry[];
    project: string;
    thread: string;
  }) {
    const [open, setOpen] = useState(false);
    if (items.length < 3)
      return items.map((item) => (
        <Step key={item.id} item={item} project={project} thread={thread} />
      ));
    return (
      <details
        className="steps"
        onToggle={(e) => {
          if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
        }}
      >
        <summary>
          <Action item={items.at(-1)!} />
          <small>{msg("Actions: {{count}}", { count: items.length })}</small>
          <ChevronRight className="turn" size={15} />
        </summary>
        {open &&
          items.map((item) => (
            <Step key={item.id} item={item} project={project} thread={thread} />
          ))}
      </details>
    );
  },
  (a, b) =>
    a.items.length === b.items.length &&
    a.items.every(
      (item, i) =>
        item.id === b.items[i].id && item.status === b.items[i].status,
    ),
);

type Block = { id: string; items: Entry[]; steps: boolean };

function blocks(items: Entry[]) {
  const result: Block[] = [];
  for (const item of items) {
    const steps = !["user_message", "assistant_message", "error"].includes(
      item.kind,
    );
    const last = result.at(-1);
    if (steps && last?.steps) last.items.push(item);
    else result.push({ id: item.id, items: [item], steps });
  }
  return result;
}

const Message = memo(
  function Message({ item }: { item: Entry }) {
    if (item.kind === "user_message")
      return <article className="question">{item.text}</article>;
    if (item.kind === "error")
      return (
        <article className="failure">
          <TriangleAlert size={17} />
          <span>{item.text || msg("The agent stopped with an error.")}</span>
        </article>
      );
    const chunks = splitMarkdown(
      prepareChatMarkdown(item.text, item.status === "in_progress"),
    );
    return (
      <article className="answer">
        {chunks.map((text, i) => (
          <Markdown key={i} text={text} />
        ))}
      </article>
    );
  },
  (a, b) =>
    a.item.id === b.item.id &&
    a.item.status === b.item.status &&
    a.item.kind === b.item.kind &&
    a.item.text === b.item.text,
);

export function Transcript({
  record,
  commands,
  offline,
  chat,
  disconnected,
  update,
  live,
}: {
  record: Project;
  commands: Commands;
  offline: boolean;
  chat: Chat;
  disconnected: (down: boolean) => void;
  update: () => void;
  live: (state: ThreadStatus) => void;
}) {
  const project = record.id;
  const [data, setData] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [away, setAway] = useState(false);
  const [outgoing, setOutgoing] = useState<{
    text: string;
    known: Set<string>;
  }>();
  const height = useRef(0);
  const view = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const anchor = useRef<{ node: Element; top: number } | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const unsubscribe = subscribeChat(
      project,
      chat.id,
      (next) => {
        update();
        setData((prev) => {
          if (!prev || !next.more || !next.items.length) return next;
          const overlap = prev.items.findIndex(
            (m) => m.id === next.items[0].id,
          );
          if (overlap < 0) return next;
          return {
            ...next,
            items: [...prev.items.slice(0, overlap), ...next.items],
            more: prev.more,
          };
        });
      },
      (status) => {
        disconnected(status === "reconnecting");
        if (status === "denied") {
          pending.current?.abort();
          setData(undefined);
          setFailed(true);
        }
      },
    );
    return () => {
      unsubscribe();
      pending.current?.abort();
      disconnected(false);
    };
  }, [project, chat.id, update, disconnected]);

  useLayoutEffect(() => {
    const node = view.current!;
    height.current = node.clientHeight;
    const observer = new ResizeObserver(() => {
      const shrunk = height.current - node.clientHeight;
      height.current = node.clientHeight;
      if (follow.current) node.scrollTop = node.scrollHeight;
      else if (shrunk) node.scrollTop += shrunk;
    });
    observer.observe(node);
    observer.observe(body.current!);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const node = view.current!;
    const saved = anchor.current;
    if (saved && saved.node.isConnected)
      node.scrollTop += saved.node.getBoundingClientRect().top - saved.top;
    else if (follow.current) node.scrollTop = node.scrollHeight;
    anchor.current = null;
  }, [data, outgoing]);

  async function earlier() {
    if (!data?.items.length || busy) return;
    setBusy(true);
    setFailed(false);
    const controller = new AbortController();
    pending.current = controller;
    try {
      const before = data.items[0].id;
      const page = await read<Page>(
        "chat/history",
        { project, thread: chat.id, before },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const node = body.current?.querySelector("[data-entry]");
      if (node)
        anchor.current = { node, top: node.getBoundingClientRect().top };
      follow.current = false;
      setData((prev) =>
        prev?.items[0]?.id === before
          ? { ...prev, items: [...page.items, ...prev.items], more: page.more }
          : prev,
      );
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const state = data?.approvals.length
    ? "waiting_approval"
    : data?.status || chat.status;
  useEffect(() => live(state), [state, live]);
  const send = (text: string) => {
    if (text) {
      follow.current = true;
      setAway(false);
    }
    setOutgoing(
      text
        ? { text, known: new Set(data?.items.map((item) => item.id)) }
        : undefined,
    );
  };
  useEffect(() => {
    if (!outgoing) return;
    if (
      data?.items.some(
        (item) =>
          item.kind === "user_message" &&
          !outgoing.known.has(item.id) &&
          item.text.trim() === outgoing.text,
      )
    ) {
      setOutgoing(undefined);
      return;
    }
    const timer = window.setTimeout(() => setOutgoing(undefined), 15000);
    return () => clearTimeout(timer);
  }, [data, outgoing]);
  return (
    <>
      <div className="transcript-area">
        <div
          className="transcript scroll"
          ref={view}
          onScroll={(e) => {
            const node = e.currentTarget;
            if (node.clientHeight !== height.current) return;
            follow.current =
              node.scrollHeight - node.clientHeight - node.scrollTop < 44;
            setAway(!follow.current);
          }}
        >
          <div ref={body}>
            {data?.more && (
              <button className="earlier" disabled={busy} onClick={earlier}>
                {busy ? msg("Loading…") : msg("Load earlier messages")}
              </button>
            )}
            {failed && <p role="alert">{msg("Chat history unavailable")}</p>}
            {!data && !failed && <p className="empty">{msg("Loading…")}</p>}
            {data && !data.items.length && (
              <p className="empty">{msg("No messages yet")}</p>
            )}
            {blocks(data?.items ?? []).map((block) => (
              <div key={block.id} data-entry={block.id}>
                {block.steps ? (
                  <Steps
                    items={block.items}
                    project={project}
                    thread={chat.id}
                  />
                ) : (
                  <Message item={block.items[0]} />
                )}
              </div>
            ))}
            {outgoing && (
              <article className="question" data-pending>
                {outgoing.text}
              </article>
            )}
            {(outgoing || ["starting", "running"].includes(state)) && (
              <p className="working" role="status">
                <span />
                <span />
                <span />
                {msg("The agent is working")}
              </p>
            )}
          </div>
        </div>
        {away && (
          <button
            className="latest"
            aria-label={msg("Go to latest message")}
            onClick={() => {
              follow.current = true;
              view.current!.scrollTop = view.current!.scrollHeight;
              setAway(false);
            }}
          >
            <ArrowDown size={20} />
          </button>
        )}
      </div>
      {data &&
        (record.control || (record.approve && data.approvals.length > 0)) && (
          <Controls
            chat={chat}
            project={record}
            data={data}
            commands={commands}
            offline={offline}
            sending={send}
          />
        )}
    </>
  );
}
