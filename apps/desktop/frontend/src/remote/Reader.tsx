import { forget, remember, remoteSocket } from "/secure.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  Bell,
  Download,
  FileDiff,
  Plus,
  ChevronRight,
  FolderGit2,
  GitBranch,
  ShieldCheck,
  WifiOff,
  Search,
  Layers,
  Activity,
  TerminalSquare,
  SlidersHorizontal,
} from "lucide-react";
import { useLanguage } from "../shared/i18n/language";
import { msg as translate } from "../shared/i18n/use-translate";
import * as english from "../shared/i18n/english";
import {
  describe,
  read,
  title,
  type Chat,
  type Project,
  type Saved,
} from "./model";
import {
  disableNotifications,
  enableNotifications,
  postponeNotifications,
  syncNotifications,
  useNotifications,
  type NotificationResult,
} from "./notifications";
import { useCommands, type Commands } from "./commands";
import { NewChatPage, Request } from "./Controls";
import { Sheet } from "./ui";
import { useViewport } from "./viewport";
import { AgentBoard, ServiceTasks, type Service } from "./Extensions";
import { TerminalPane } from "./TerminalPane";
import { Workspace } from "./Workspace";
import { Transcript } from "./Transcript";
import "../app/styles/tokens.css";
import "./reader.css";

type Tab = "now" | "projects" | "tasks";

type Route = {
  tab?: Tab;
  filter?: string;
  agents?: boolean;
  service?: Service;
  terminal?: boolean;
  terminalKey?: string;
  owner?: string;
  list?: boolean;
  id?: string;
  files?: boolean;
  workspace?: string;
  compose?: boolean;
};

function when(value: string) {
  const date = new Date(value);
  return date.toLocaleString(
    undefined,
    date.toDateString() === new Date().toDateString()
      ? { timeStyle: "short" }
      : { day: "numeric", month: "short" },
  );
}

function Chats({
  chats,
  open,
  agents,
}: {
  chats: Chat[];
  open: (id: string) => void;
  agents?: Map<string, string>;
}) {
  return chats.map((chat) => (
    <button
      type="button"
      className="chat-row"
      key={chat.id}
      onClick={() => open(chat.id)}
    >
      <span
        className="dot"
        role="img"
        data-state={chat.status}
        aria-label={describe(chat.status)}
      />
      <span className="clip">
        <strong>{title(chat)}</strong>
        <span className="metadata">
          {[chat.location, agents?.get(chat.provider) || chat.provider]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      <time>{when(chat.updated)}</time>
    </button>
  ));
}

const waiting = ["waiting_approval", "paused"];
const working = ["running", "starting"];

function AppHome({
  tab,
  filter,
  change,
  project,
  open,
  navigate,
  commands,
  offline,
  agents,
}: {
  agents: Map<string, string>;
  tab: Tab;
  filter: string;
  change: (tab: Tab, filter: string) => void;
  project: Project;
  open: (id: string) => void;
  navigate: (r: Route) => void;
  commands: Commands;
  offline: boolean;
}) {
  const [all, showAll] = useState(false);
  const q = filter.trim().toLocaleLowerCase();
  const matches = (value: string) =>
    !q || value.toLocaleLowerCase().includes(q);
  const byFolder = new Map<string, Chat[]>();
  for (const chat of project.chats) {
    if (!chat.owner) continue;
    const entries = byFolder.get(chat.owner) || [];
    entries.push(chat);
    byFolder.set(chat.owner, entries);
  }
  const weight = (id: string) => {
    const states = byFolder.get(id)?.map((c) => c.status) ?? [];
    return states.some((s) => waiting.includes(s))
      ? 2
      : states.some((s) => working.includes(s))
        ? 1
        : 0;
  };
  const folders = [
    ...(project.projects ?? []),
    { id: "@scratch", name: translate("Without a project"), task: false },
  ]
    .filter((f) => f.task === (tab === "tasks") && matches(f.name))
    .sort((a, b) => weight(b.id) - weight(a.id));
  const chats = project.chats.filter((c) =>
    matches([c.title, c.provider, c.location, c.branch].join(" ")),
  );
  const needs = chats.filter((c) => waiting.includes(c.status));
  const running = chats.filter((c) => working.includes(c.status));
  const other = chats.filter(
    (c) => !waiting.includes(c.status) && !working.includes(c.status),
  );
  const recent = all || q ? other : other.slice(0, 10);
  const manage = project.control && project.chats.length > 1;
  const terms =
    project.terminals ?? (project.terminal ? [project.terminal] : []);
  return (
    <>
      <div className="directory index scroll" key={tab}>
        <label className="finder">
          <Search size={17} />
          <input
            type="search"
            autoComplete="off"
            placeholder={
              tab === "now"
                ? translate("Search chats")
                : translate("Search projects")
            }
            value={filter}
            onChange={(e) => change(tab, e.target.value)}
          />
        </label>
        {tab === "now" ? (
          <>
            {!q && !offline && <NotificationOffer />}
            {needs.length > 0 && <h2>{translate("Waiting for you")}</h2>}
            {needs.map((chat) =>
              project.approve && chat.approval ? (
                <Request
                  key={chat.approval}
                  id={chat.approval}
                  chat={chat}
                  mode={chat.mode}
                  commands={commands}
                  disabled={offline || commands.busy || commands.uncertain}
                >
                  <Chats chats={[chat]} open={open} agents={agents} />
                </Request>
              ) : (
                <Chats
                  key={chat.id}
                  chats={[chat]}
                  open={open}
                  agents={agents}
                />
              ),
            )}
            {running.length > 0 && (
              <>
                <h2>{translate("Running")}</h2>
                <Chats chats={running} open={open} agents={agents} />
              </>
            )}
            {recent.length > 0 && (
              <>
                <h2>{translate("Recent chats")}</h2>
                <Chats chats={recent} open={open} agents={agents} />
              </>
            )}
            {recent.length < other.length && (
              <button className="earlier" onClick={() => showAll(true)}>
                {translate("Show all")}
              </button>
            )}
            {!chats.length && (
              <p className="empty">
                {q ? translate("No chats found") : translate("No chats yet")}
              </p>
            )}
            {!q && <InstallApp />}
            {!q && (manage || terms.length > 0) && (
              <div className="shortcuts">
                {manage && (
                  <button onClick={() => navigate({ agents: true })}>
                    <SlidersHorizontal size={18} />
                    {translate("Manage agents")}
                    <ChevronRight size={16} />
                  </button>
                )}
                {terms.map((t) => (
                  <button
                    key={t.key}
                    onClick={() =>
                      navigate({
                        terminal: true,
                        terminalKey: project.terminal ? undefined : t.key,
                      })
                    }
                  >
                    <TerminalSquare size={18} />
                    {t.title || translate("Terminal")}
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            {folders.map((f) => {
              const level = weight(f.id);
              const count = byFolder.get(f.id)?.length ?? 0;
              return (
                <button
                  key={f.id}
                  className="chat-row"
                  onClick={() => navigate({ owner: f.id, list: true })}
                >
                  {f.task ? <Layers size={19} /> : <FolderGit2 size={19} />}
                  <span className="clip">
                    <strong>{f.name || f.id}</strong>
                    <span
                      className="metadata"
                      data-state={
                        level === 2
                          ? "waiting_approval"
                          : level === 1
                            ? "running"
                            : undefined
                      }
                    >
                      {level === 2
                        ? translate("Needs attention")
                        : level === 1
                          ? translate("Running")
                          : count
                            ? translate("Chats: {{count}}", { count })
                            : translate("No chats yet")}
                    </span>
                  </span>
                  <ChevronRight size={16} />
                </button>
              );
            })}
            {!folders.length && (
              <p className="empty">{translate("No results")}</p>
            )}
          </>
        )}
      </div>
      <nav className="dock">
        {(
          [
            ["now", translate("Now"), Activity],
            ["projects", translate("Projects"), FolderGit2],
            ["tasks", translate("Tasks"), Layers],
          ] as const
        ).map(([id, name, Icon]) => (
          <button
            key={id}
            aria-current={tab === id ? "page" : undefined}
            onClick={() => change(id, "")}
          >
            <Icon size={21} />
            {name}
            {id === "now" && needs.length > 0 && !q && (
              <span className="count">{needs.length}</span>
            )}
          </button>
        ))}
      </nav>
    </>
  );
}

function notificationProblem(result: NotificationResult) {
  switch (result) {
    case "blocked":
      return translate(
        "Notifications are blocked. Allow them for Soviff in the phone settings.",
      );
    case "unreachable":
      return translate(
        "Notifications are on, but the computer could not reach the notification service. Check its connection.",
      );
    case "failed":
      return translate("Could not turn on notifications. Try again.");
    default:
      return "";
  }
}

function NotificationOffer() {
  const state = useNotifications();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (state !== "new" && !problem) return null;
  return (
    <div className="offer">
      <Bell size={20} />
      <div>
        <p>
          {problem ||
            translate("Get notified when an agent needs you or finishes.")}
        </p>
        {state === "new" && (
          <div>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void enableNotifications().then((result) => {
                  setBusy(false);
                  setProblem(notificationProblem(result));
                });
              }}
            >
              {translate("Turn on")}
            </button>
            <button
              className="text-button quiet"
              disabled={busy}
              onClick={() => {
                setProblem("");
                postponeNotifications();
              }}
            >
              {translate("Not now")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function NotificationSetting({ offline }: { offline: boolean }) {
  const state = useNotifications();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (state === "unsupported") return null;
  const on = state === "on";
  const toggle = async () => {
    setBusy(true);
    setProblem("");
    try {
      if (on) await disableNotifications();
      else setProblem(notificationProblem(await enableNotifications()));
    } catch {
      setProblem(translate("Could not turn off notifications. Try again."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h3>{translate("Notifications")}</h3>
      {state === "blocked" ? (
        <p>{notificationProblem("blocked")}</p>
      ) : (
        <button
          className="toggle"
          role="switch"
          aria-checked={on}
          disabled={busy || offline}
          onClick={() => void toggle()}
        >
          <span>{translate("When an agent needs you or finishes")}</span>
          <i aria-hidden="true" />
        </button>
      )}
      {state !== "blocked" && problem && (
        <p className="field-note" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

function ConnectionSheet({
  project,
  disconnected,
  close,
}: {
  project: Project;
  disconnected: boolean;
  close: () => void;
}) {
  const [confirm, ask] = useState(false);
  const rights = [
    project.control ? translate("Control agents") : translate("Read chats"),
    project.approve && translate("Decide permission requests"),
    project.files && translate("Files, diffs and comments"),
    project.edit && translate("Edit files"),
    project.git && translate("Stage, commit and push"),
    (project.terminal || project.terminals?.length) && translate("Terminal"),
  ].filter(Boolean);
  return (
    <Sheet title={translate("Connection")} close={close}>
      <p data-state={disconnected ? "paused" : "completed"}>
        {disconnected ? translate("Disconnected") : translate("Connected")}
      </p>
      <h3>{translate("Encrypted")}</h3>
      <p>
        {translate(
          "Messages and files are encrypted between this phone and your computer.",
        )}
      </p>
      <h3>{translate("Access")}</h3>
      <p>{rights.join(", ")}</p>
      <p className="field-note">
        {translate("Change access in Soviff on your computer.")}
      </p>
      <NotificationSetting offline={disconnected} />
      {confirm ? (
        <>
          <p>
            {translate(
              "You will need a new QR code to connect again. Also revoke this device on the computer.",
            )}
          </p>
          <button
            className="primary"
            onClick={() => void forget().then(() => location.reload())}
          >
            {translate("Forget this computer")}
          </button>
        </>
      ) : (
        <button className="text-button" onClick={() => ask(true)}>
          {translate("Forget this computer")}
        </button>
      )}
    </Sheet>
  );
}

type InstallPrompt = Event & { prompt(): Promise<unknown> };

function InstallApp() {
  const pending = () =>
    (window as unknown as { soviffInstall?: InstallPrompt }).soviffInstall;
  const [prompt, setPrompt] = useState(pending);
  useEffect(() => {
    const ready = () => setPrompt(pending());
    window.addEventListener("soviff-install", ready);
    return () => window.removeEventListener("soviff-install", ready);
  }, []);
  if (!prompt) return null;
  return (
    <div className="shortcuts">
      <button
        onClick={() => {
          setPrompt(undefined);
          void prompt.prompt();
        }}
      >
        <Download size={18} />
        {translate("Install Soviff on this phone")}
      </button>
    </div>
  );
}

const savedFor = 60_000;

function Reader({
  deny,
  saved,
  target,
}: {
  deny: (reason: string) => void;
  saved?: Saved;
  target: string;
}) {
  useLanguage();
  useViewport();
  const [connection, showConnection] = useState(false);
  const [live, setLive] = useState("");
  const [catalog, setProject] = useState(saved?.project);
  const [fresh, setFresh] = useState(false);
  const [route, setRoute] = useState<Route>(() =>
    target ? { list: true, id: target } : {},
  );
  const [opening, setOpening] = useState("");
  const msg =
    route.service && route.service !== "Jira" ? english.msg : translate;
  const [offline, setOffline] = useState(false);
  const lastDirectory = useRef(saved?.time ?? 0);
  const lastStream = useRef(0);
  const [streamDown, setStreamDown] = useState(false);
  const update = useCallback(() => {
    lastStream.current = Date.now();
  }, []);
  useEffect(() => {
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const theme = () =>
      document.documentElement.classList.toggle("dark", scheme.matches);
    if (target) {
      history.replaceState({}, "", "/");
      history.pushState({ list: true, id: target }, "", "/");
    }
    const open = ({ data }: MessageEvent<{ chat?: string }>) => {
      if (!data?.chat) return;
      const next = { list: true, id: data.chat };
      if ((history.state as Route | null)?.id !== data.chat)
        history.pushState(next, "", "/");
      setRoute(next);
      window.dispatchEvent(new Event("remote-refresh"));
    };
    const pop = () => {
      setRoute(history.state || {});
      window.dispatchEvent(new Event("remote-refresh"));
    };
    theme();
    scheme.addEventListener("change", theme);
    window.addEventListener("popstate", pop);
    navigator.serviceWorker?.addEventListener("message", open);
    return () => {
      navigator.serviceWorker?.removeEventListener("message", open);
      scheme.removeEventListener("change", theme);
      window.removeEventListener("popstate", pop);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let socket: ReturnType<typeof remoteSocket> | undefined;
    let timer: number;
    let loading = false;
    const refresh = async () => {
      if (controller.signal.aborted || document.hidden || loading) return;
      loading = true;
      clearTimeout(timer);
      try {
        const data = await read<Project>("chats", {}, controller.signal);
        if (controller.signal.aborted) return;
        setProject((previous) =>
          JSON.stringify(previous) === JSON.stringify(data) ? previous : data,
        );
        setOpening((id) => (data.chats.some((c) => c.id === id) ? "" : id));
        setOffline(false);
        setFresh(true);
        lastDirectory.current = Date.now();
        if (!socket) {
          socket = remoteSocket("/v1/session");
          socket.onclose = () => {
            socket = undefined;
            if (controller.signal.aborted) return;
            setOffline(true);
            clearTimeout(timer);
            timer = window.setTimeout(refresh, 400);
          };
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof Error && ["401", "403"].includes(error.message)) {
          deny("denied");
          return;
        }
        if (error instanceof Error && error.message === "version") {
          deny("version");
          return;
        }
        setOffline(true);
      } finally {
        loading = false;
        if (!controller.signal.aborted)
          timer = window.setTimeout(refresh, 3000);
      }
    };
    const lost = () => setOffline(true);
    void refresh();
    window.addEventListener("offline", lost);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("remote-refresh", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      socket?.close();
      window.removeEventListener("offline", lost);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("remote-refresh", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [deny]);
  const navigate = (next: Route) => {
    if (route.tab) history.replaceState(route, "", "/");
    history.pushState(next, "", "/");
    setRoute(next);
  };
  const grants = useCommands(fresh ? catalog : undefined, (id) => {
    setOpening(id);
    const next = { list: true, id };
    if ((history.state as Route | null)?.compose)
      history.replaceState(next, "", "/");
    else history.pushState(next, "", "/");
    setRoute(next);
    window.dispatchEvent(new Event("remote-refresh"));
  });
  useEffect(() => {
    if (!opening) return;
    const timeout = window.setTimeout(() => setOpening(""), 10000);
    return () => window.clearTimeout(timeout);
  }, [opening]);
  const app = catalog?.id === "@app";
  const chat = catalog?.chats.find((c) => c.id === route.id);
  const owner = app ? chat?.owner || route.owner : undefined;
  const selected = catalog?.projects?.find((p) => p.id === owner);
  const names = new Map(catalog?.projects?.map((p) => [p.id, p.name]));
  const label = (id?: string) =>
    id === "@scratch"
      ? msg("Without a project")
      : id
        ? names.get(id)
        : undefined;
  const project =
    catalog && app
      ? {
          ...catalog,
          name: label(owner) || "Soviff",
          chats: catalog.chats
            .filter((c) => !owner || c.owner === owner)
            .map((c) => ({
              ...c,
              location: [!owner ? label(c.owner) : undefined, c.repository]
                .filter(Boolean)
                .join(" · "),
            })),
        }
      : catalog;
  const commands =
    app && grants.options
      ? {
          ...grants,
          options: {
            ...grants.options,
            workspaces: grants.options.workspaces.filter(
              (w) => !owner || w.owner === owner,
            ),
          },
        }
      : grants;
  const agentNames = grants.options?.agents ?? saved?.agents;
  const agents = new Map(agentNames?.map((a) => [a.id, a.name]));
  const stored = useRef({ text: "", time: 0 });
  useEffect(() => {
    if (!fresh || !catalog) return;
    const keep = () => {
      const project = { ...catalog, session: "" };
      const names = (agentNames ?? []).map(({ id, name }) => ({ id, name }));
      const text = JSON.stringify([project, names]);
      const time = lastDirectory.current;
      if (text === stored.current.text && time - stored.current.time < savedFor)
        return;
      stored.current = { text, time };
      void remember({ project, agents: names, time } satisfies Saved);
    };
    keep();
    const timer = window.setInterval(keep, savedFor);
    document.addEventListener("visibilitychange", keep);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", keep);
    };
  }, [fresh, catalog, agentNames]);
  useEffect(() => {
    if (fresh) void syncNotifications().catch(() => undefined);
  }, [fresh]);
  const terminal = route.terminalKey
    ? project?.terminals?.find((t) => t.key === route.terminalKey)
    : project?.terminal;
  const inside = (next: Route) => navigate({ ...next, owner });
  const home =
    app &&
    !owner &&
    !route.id &&
    !route.agents &&
    !route.terminal &&
    !route.compose;
  const validFolder = !app || selected || owner === "@scratch";
  const open = (id: string) => navigate({ list: true, id });
  const groups = new Map<string, Chat[]>();
  for (const entry of project?.chats ?? []) {
    const entries = groups.get(entry.workspace) ?? [];
    entries.push(entry);
    groups.set(entry.workspace, entries);
  }
  const down = offline || streamDown;
  const disconnected = down || !fresh;
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!down) {
      setLasting(false);
      return;
    }
    const timer = window.setTimeout(() => setLasting(true), 1500);
    return () => window.clearTimeout(timer);
  }, [down]);
  const last =
    chat && lastStream.current ? lastStream.current : lastDirectory.current;
  return (
    <div className="shell">
      <header>
        {route.list ||
        route.id ||
        route.owner ||
        route.files ||
        route.terminal ||
        route.agents ||
        route.compose ||
        route.service ? (
          <button
            className="back"
            onClick={() => history.back()}
            aria-label={msg("Back")}
          >
            <ArrowLeft size={20} />
          </button>
        ) : (
          <span className="mark">S</span>
        )}
        <div className="clip">
          <strong>
            {route.compose
              ? msg("New chat")
              : route.service
                ? route.service
                : chat
                  ? title(chat)
                  : route.list || route.files
                    ? project?.name
                    : "Soviff"}
          </strong>
          <span className="metadata">
            {commands.quiet ? (
              <span role="status">{commands.notice}</span>
            ) : route.service && route.service !== "Jira" ? (
              english.msg("Project tasks")
            ) : chat ? (
              <>
                <span className="state" data-state={live || chat.status}>
                  {describe((live || chat.status) as Chat["status"])}
                </span>
                {[app ? project?.name : undefined, chat.repository, chat.branch]
                  .filter(Boolean)
                  .map((part) => " · " + part)}
              </>
            ) : down ? (
              msg("Disconnected")
            ) : project && fresh ? (
              route.terminal ? (
                msg("Terminal")
              ) : route.files ? (
                msg("Files and changes")
              ) : (
                msg("Connected")
              )
            ) : (
              msg("Connecting…")
            )}
          </span>
        </div>
        {chat &&
          project?.files &&
          chat.owner !== "@scratch" &&
          chat.workspace !== "@scratch" && (
            <button
              className="icon"
              aria-label={msg("Files and changes")}
              onClick={() => inside({ files: true, workspace: chat.workspace })}
            >
              <FileDiff size={20} />
            </button>
          )}
        {project?.control &&
          !chat &&
          !route.files &&
          !route.terminal &&
          !route.agents &&
          !route.compose &&
          !route.service && (
            <button
              className="new-chat"
              aria-label={msg("New chat")}
              onClick={() => inside({ compose: true })}
            >
              <Plus size={22} />
            </button>
          )}
        <button
          className="shield"
          data-state={down ? "paused" : fresh ? "completed" : undefined}
          aria-label={msg("Connection")}
          disabled={!project}
          onClick={() => showConnection(true)}
        >
          <ShieldCheck size={21} />
        </button>
      </header>
      {lasting && (
        <div className="offline" role="status">
          <WifiOff size={16} />
          {msg("Disconnected. Reconnecting…")}{" "}
          {last > 0 &&
            msg("Last update {{time}}", {
              time: when(new Date(last).toISOString()),
            })}
        </div>
      )}
      {commands.notice && !commands.quiet && (
        <div role="status" className="notice">
          {commands.notice}
          {commands.uncertain ? (
            <div className="actions">
              <button
                disabled={commands.busy || disconnected}
                onClick={commands.check}
              >
                {msg("Check result")}
              </button>
              {commands.canDismiss && (
                <button
                  disabled={commands.busy || disconnected}
                  onClick={commands.clear}
                >
                  {msg("I checked the chat")}
                </button>
              )}
            </div>
          ) : (
            !commands.busy && (
              <button aria-label={msg("Close")} onClick={commands.dismiss}>
                ×
              </button>
            )
          )}
        </div>
      )}
      {!project ? (
        <p className="empty">{msg("Connecting…")}</p>
      ) : home ? (
        <AppHome
          project={project}
          open={open}
          navigate={navigate}
          commands={commands}
          offline={disconnected}
          agents={agents}
          tab={route.tab ?? "now"}
          filter={route.filter ?? ""}
          change={(tab, filter) => {
            const next = { tab, filter };
            setRoute(next);
          }}
        />
      ) : route.compose ? (
        <NewChatPage
          project={project}
          commands={commands}
          offline={disconnected}
        />
      ) : route.id && !chat ? (
        <p className="empty">
          {opening === route.id || !fresh
            ? msg("Loading…")
            : msg("Chat unavailable")}
        </p>
      ) : owner && !validFolder ? (
        <p className="empty">{msg("This project is no longer available.")}</p>
      ) : route.service ? (
        <ServiceTasks
          key={route.service}
          service={route.service}
          project={owner}
        />
      ) : route.agents ? (
        <AgentBoard
          project={project}
          open={open}
          commands={commands}
          offline={disconnected}
        />
      ) : route.terminal ? (
        terminal ? (
          <TerminalPane
            key={terminal.key}
            terminal={terminal}
            input={!!project.input}
          />
        ) : (
          <p className="empty">{msg("Terminal exited")}</p>
        )
      ) : route.files && project.files ? (
        <Workspace
          project={project}
          commands={commands}
          offline={disconnected}
          openChat={open}
          initial={route.workspace}
          key={route.workspace}
        />
      ) : chat ? (
        <Transcript
          key={chat.id}
          record={project}
          commands={commands}
          offline={disconnected}
          chat={chat}
          update={update}
          live={setLive}
          disconnected={setStreamDown}
        />
      ) : (
        <div key={owner || String(route.list)} className="index scroll">
          <div className="links">
            {project.control && project.chats.length > 1 && (
              <button
                className="workspace-link"
                onClick={() => inside({ agents: true })}
              >
                {msg("Manage agents")}
                <ChevronRight size={17} />
              </button>
            )}
            {(["GitHub", "GitLab", "Jira"] as const).map(
              (name) =>
                owner !== "@scratch" &&
                !(selected && selected.task) &&
                project[name.toLowerCase() as "github" | "gitlab" | "jira"] && (
                  <button
                    key={name}
                    className="workspace-link"
                    onClick={() => inside({ service: name })}
                  >
                    {name}
                    <ChevronRight size={17} />
                  </button>
                ),
            )}
            {project.terminal && (
              <button
                className="workspace-link"
                onClick={() => navigate({ terminal: true })}
              >
                {msg("Terminal")} · {project.terminal.title || msg("Session")}
                <ChevronRight size={17} />
              </button>
            )}
            {owner !== "@scratch" && project.files && (
              <button
                className="workspace-link"
                onClick={() => inside({ files: true })}
              >
                {msg("Files and changes")}
                <ChevronRight size={17} />
              </button>
            )}
          </div>
          {!route.list ? (
            <>
              <h1>{msg("Projects")}</h1>
              <button
                className="project"
                onClick={() => navigate({ list: true })}
              >
                <FolderGit2 size={26} />
                <span className="clip">
                  <strong>{project.name || msg("Project")}</strong>
                  <span className="metadata">
                    {msg("Chats")} · {project.chats.length}
                  </span>
                </span>
                <ChevronRight size={18} />
              </button>
              {project.chats.length > 0 && (
                <>
                  <h2>{msg("Recent chats")}</h2>
                  <Chats
                    chats={project.chats.slice(0, 6)}
                    open={open}
                    agents={agents}
                  />
                </>
              )}
            </>
          ) : (
            <>
              <h1>
                {owner === "@scratch" ? msg("Chats") : msg("Tasks and chats")}
              </h1>
              {[...groups].map(([key, entries]) => (
                <section key={key}>
                  <h2>
                    <GitBranch size={16} />
                    {owner === "@scratch"
                      ? msg("Without a project")
                      : selected?.task && !entries[0].repository
                        ? msg("Shared chats")
                        : [
                            entries[0].repository,
                            entries[0].branch || msg("Main workspace"),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                  </h2>
                  <Chats chats={entries} open={open} agents={agents} />
                </section>
              ))}
            </>
          )}
          {!project.chats.length && (
            <p className="empty">{msg("No chats in this project yet.")}</p>
          )}
        </div>
      )}
      {connection && project && (
        <ConnectionSheet
          project={project}
          disconnected={disconnected}
          close={() => showConnection(false)}
        />
      )}
    </div>
  );
}

export function mount(
  reset: (reason: string) => void,
  saved?: Saved,
  chat = "",
) {
  const target = document.getElementById("reader")!;
  const pair = document.querySelector("main")!;
  const root = createRoot(target);
  pair.hidden = true;
  root.render(
    <Reader
      saved={saved}
      target={chat}
      deny={(reason) => {
        root.unmount();
        pair.hidden = false;
        reset(reason);
      }}
    />,
  );
}
