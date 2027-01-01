import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Paperclip, SlidersHorizontal, Square, X } from "lucide-react";
import { msg } from "../shared/i18n/use-translate";
import { drafts, read, type Chat, type Project, type Snapshot } from "./model";
import {
  ModelFields,
  choiceName,
  modelName,
  useCatalog,
  type Choice,
} from "./model-settings";
import {
  label,
  workspaceName,
  type Command,
  type Commands,
} from "./commands";
import {
  maxFiles,
  useAttachments,
  type Attached,
  type Attachments,
} from "./attachments";
import { DictationButton, DictationStatus, useDictation } from "./Dictation";
import { Growing, Picker, Sheet, keepFocus } from "./ui";

type Props = { project: Project; commands: Commands; offline: boolean };
type Approval = {
  id: string;
  turn: string;
  summary: string;
  decision?: string;
  command: string;
  paths?: string[];
  tool: string;
  description: string;
  allow: boolean;
  deny: boolean;
  status: string;
};

function AttachButton({
  state,
  disabled,
}: {
  state: Attachments;
  disabled: boolean;
}) {
  return (
    <label className="attach">
      <Paperclip size={20} />
      <input
        type="file"
        multiple
        aria-label={msg("Attach files")}
        disabled={disabled || state.reading}
        onChange={(event) => {
          void state.attach([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
    </label>
  );
}

function AttachedFiles({ state }: { state: Attachments }) {
  return (
    <>
      {(state.files.length > 0 || state.reading) && (
        <div className="attachments">
          {state.files.map((file) => (
            <button
              key={file.id}
              type="button"
              className={file.preview ? "attached photo" : "attached"}
              aria-label={msg("Remove {{name}}", { name: file.name })}
              onClick={() => state.remove(file.id)}
            >
              {file.preview ? (
                <img src={file.preview} alt="" />
              ) : (
                <span>{file.name}</span>
              )}
              <X size={15} aria-hidden="true" />
            </button>
          ))}
          {state.reading && (
            <p className="field-note" role="status">
              {msg("Preparing files…")}
            </p>
          )}
        </div>
      )}
      {state.problem && (
        <p className="field-note" role="alert">
          {state.problem === "count"
            ? msg("You can attach up to {{count}} files.", { count: maxFiles })
            : state.problem === "size"
              ? msg("Choose a non-empty file up to 1 MiB.")
              : state.problem === "total"
                ? msg("All files together must be up to 3 MiB.")
                : msg("Could not read this file.")}
        </p>
      )}
    </>
  );
}

const lastChoice = "soviff.new-chat";

function remembered(): { workspace?: string; agent?: string } {
  try {
    return JSON.parse(localStorage.getItem(lastChoice) || "{}");
  } catch {
    return {};
  }
}

export function NewChatPage({ project, commands, offline }: Props) {
  const { options } = commands;
  const saved = useRef(remembered());
  const [workspace, setWorkspace] = useState("");
  const [provider, setProvider] = useState("");
  const [choice, setChoice] = useState<Choice>();
  const [settings, setSettings] = useState(false);
  const [text, setText] = useState(() => drafts.get("new") || "");
  const files = useAttachments();
  const voice = useDictation(text, setText);
  useEffect(() => drafts.set("new", text), [text]);
  const workspaces = options?.workspaces ?? [];
  const agents = options?.agents ?? [];
  const target =
    workspaces.find((w) => w.id === workspace) ??
    workspaces.find((w) => w.id === saved.current.workspace) ??
    workspaces[0];
  const agent =
    agents.find((p) => p.id === provider) ??
    agents.find((p) => p.id === saved.current.agent) ??
    agents[0];
  const state = useCatalog(agent?.id);
  const value = choice ?? {
    model: state.catalog?.model || "",
    effort: state.catalog?.effort || "",
    mode: "ask",
  };
  const prompt = text.trim();
  const slash = prompt.startsWith("/");
  const names = new Map(project.projects?.map((p) => [p.id, p.name]));
  if (!options) return <p className="empty">{msg("Loading…")}</p>;
  if (!target || !agent)
    return (
      <p className="empty">
        {msg("No available workspace or agent. Check Soviff on your computer.")}
      </p>
    );
  const blocked =
    offline ||
    commands.busy ||
    commands.uncertain ||
    slash ||
    files.reading ||
    voice.active;
  return (
    <div className="new-chat-page">
      <div className="fields">
        <Picker
          name="workspace"
          label={msg("Workspace")}
          value={target.id}
          options={workspaces.map((w) => ({
            id: w.id,
            name:
              (project.id === "@app" && w.owner && names.get(w.owner)) ||
              workspaceName(w),
            detail:
              project.id === "@app" && w.owner && names.has(w.owner)
                ? workspaceName(w)
                : undefined,
          }))}
          change={setWorkspace}
        />
        <Picker
          name="agent"
          label={msg("Agent")}
          value={agent.id}
          options={agents.map((a) => ({ id: a.id, name: a.name || a.id }))}
          change={(id) => {
            setProvider(id);
            setChoice(undefined);
          }}
        />
        <button
          type="button"
          className="field"
          data-field="model"
          aria-haspopup="dialog"
          onClick={() => setSettings(true)}
        >
          <span className="field-label">{msg("Model")}</span>
          <span className="field-value">
            {state.catalog || state.failed
              ? choiceName(state.catalog, value, agent)
              : msg("Loading models…")}
          </span>
          <SlidersHorizontal size={17} />
        </button>
      </div>
      <textarea
        className="prompt"
        maxLength={64000}
        value={text}
        aria-label={msg("Message")}
        placeholder={msg("What should the agent do?")}
        readOnly={voice.active}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="start">
        {slash && (
          <p className="field-note">
            {msg("Slash commands are unavailable on mobile.")}
          </p>
        )}
        <AttachedFiles state={files} />
        <DictationStatus state={voice} />
        <div className="tools">
          {project.attachments && (
            <AttachButton state={files} disabled={commands.busy} />
          )}
          <DictationButton state={voice} disabled={commands.busy} />
          <button
            className="primary"
            disabled={blocked || (!prompt && !!files.uploads)}
            onClick={async () => {
              try {
                localStorage.setItem(
                  lastChoice,
                  JSON.stringify({ workspace: target.id, agent: agent.id }),
                );
              } catch {}
              const ok = await commands.run({
                action: "create",
                workspace: target.id,
                provider: agent.id,
                branch: target.name,
                text: prompt || undefined,
                uploads: files.uploads,
                model: choice?.model || undefined,
                effort: choice?.model ? choice.effort || undefined : undefined,
                nextMode: value.mode === "ask" ? undefined : value.mode,
              });
              if (ok) drafts.set("new", "");
            }}
          >
            {prompt ? msg("Start chat") : label("create")}
          </button>
        </div>
      </div>
      {settings && (
        <Sheet title={msg("Model")} close={() => setSettings(false)}>
          <ModelFields
            value={value}
            change={setChoice}
            state={state}
            agent={agent}
          />
        </Sheet>
      )}
    </div>
  );
}

function Details({ approval }: { approval: Approval }) {
  return (
    <div className="parameters">
      <strong>{approval.tool || msg("Permission request")}</strong>
      {approval.summary &&
        !(approval.command && approval.summary.includes(approval.command)) && (
          <p>{approval.summary}</p>
        )}
      {approval.description && <p>{approval.description}</p>}
      {approval.command && <pre>{approval.command}</pre>}
      {approval.paths?.map((path, i) => (
        <pre key={i}>{path}</pre>
      ))}
    </div>
  );
}

export function Request({
  id,
  chat,
  mode,
  commands,
  disabled,
  children,
}: {
  id: string;
  chat: Chat;
  mode: string;
  commands: Commands;
  disabled: boolean;
  children?: ReactNode;
}) {
  const [item, setItem] = useState<Approval>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    read<Approval>("approval", { id, thread: chat.id }, abort.signal)
      .then(setItem)
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [id, chat.id, attempt]);
  const decide = (action: "allow" | "deny") =>
    void commands.run({
      action,
      approval: id,
      turn: item!.turn,
      mode,
      workspace: chat.workspace,
      branch: chat.branch,
      thread: chat.id,
      provider: chat.provider,
    });
  return (
    <section className="request">
      {children}
      {!item || item.status !== "pending" ? (
        <p>
          {failed ? (
            <>
              {msg("Request unavailable")}{" "}
              <button
                className="text-button"
                onClick={() => retry((n) => n + 1)}
              >
                {msg("Retry")}
              </button>
            </>
          ) : (
            msg("Checking the request…")
          )}
        </p>
      ) : (
        <>
          <Details approval={item} />
          {item.allow || item.deny ? (
            <div className="decision">
              {item.deny && (
                <button
                  className="secondary"
                  disabled={disabled}
                  onClick={() => decide("deny")}
                >
                  {label("deny")}
                </button>
              )}
              {item.allow && (
                <button
                  className="primary"
                  disabled={disabled}
                  onClick={() => decide("allow")}
                >
                  {label("allow")}
                </button>
              )}
            </div>
          ) : (
            <p>{msg("Answer this request on your computer.")}</p>
          )}
        </>
      )}
    </section>
  );
}

export function Controls({
  project,
  chat,
  commands,
  data,
  offline,
  sending,
}: Props & {
  chat: Chat;
  data: Snapshot;
  sending: (text: string) => void;
}) {
  const [text, setText] = useState(() => drafts.get(chat.id) || "");
  const [settings, setSettings] = useState(false);
  const [choice, setChoice] = useState<Choice>();
  const files = useAttachments();
  const voice = useDictation(text, setText);
  const agent = commands.options?.agents.find((a) => a.id === chat.provider);
  const state = useCatalog(chat.provider, project.control && !!agent);
  const active = ["starting", "running", "waiting_approval"].includes(
    data.status,
  );
  const blocked = offline || commands.busy || commands.uncertain;
  const prompt = text.trim();
  const slash = prompt.startsWith("/");
  const pending = data.approvals.filter((a) => a.kind !== "question");
  const questions = data.approvals.length - pending.length;
  const current: Choice = {
    model: data.model || state.catalog?.model || "",
    effort: data.effort || "",
    mode: data.mode,
  };
  const value = choice ?? current;
  useEffect(() => drafts.set(chat.id, text), [chat.id, text]);
  const target = {
    workspace: chat.workspace,
    branch: chat.branch,
    thread: chat.id,
    provider: chat.provider,
    turn: data.turn,
    mode: data.mode,
  };
  async function submit(action: "send" | "queue" | "steer") {
    const attached: Attached[] = files.files;
    const cmd: Command = {
      ...target,
      action,
      uploads: files.uploads,
      text: prompt,
    };
    if (action !== "steer" && choice) {
      if (
        choice.model &&
        (choice.model !== current.model || choice.effort !== current.effort)
      ) {
        cmd.model = choice.model;
        cmd.effort = choice.effort || undefined;
      }
      if (choice.mode !== current.mode) cmd.nextMode = choice.mode;
    }
    setText("");
    files.replace([]);
    if (action !== "queue") sending(prompt);
    if (await commands.run(cmd)) {
      if (action !== "steer") setChoice(undefined);
      return;
    }
    sending("");
    setText((value) => value || prompt);
    files.replace(attached);
  }
  const unavailable = blocked || files.reading || voice.active || !prompt || slash;
  const main = active ? "queue" : "send";
  return (
    <div className="composer">
      {project.approve &&
        pending.map((a) => (
          <Request
            key={a.id}
            id={a.id}
            chat={chat}
            mode={data.mode}
            commands={commands}
            disabled={blocked}
          />
        ))}
      {questions > 0 && (
        <p className="field-note">
          {msg("The agent asked a question. Answer it on your computer.")}
        </p>
      )}
      {project.control && (
        <>
          {data.queued > 0 && (
            <p className="field-note">
              {msg("Queued: {{count}}", { count: data.queued })}
            </p>
          )}
          <AttachedFiles state={files} />
          <DictationStatus state={voice} />
          {slash && (
            <p className="field-note">
              {msg("Slash commands are unavailable on mobile.")}
            </p>
          )}
          <div className="input-box">
            <Growing
              maxLength={64000}
              value={text}
              placeholder={msg("Message the agent")}
              aria-label={msg("Message the agent")}
              readOnly={voice.active}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="tools">
              {project.attachments && (
                <AttachButton state={files} disabled={commands.busy} />
              )}
              <button
                className="model-button"
                disabled={!agent}
                aria-label={msg("Chat settings")}
                onClick={() => setSettings(true)}
              >
                <SlidersHorizontal size={15} />
                <span>{choiceName(state.catalog, value, agent)}</span>
              </button>
              <DictationButton state={voice} disabled={!agent} />
              {active &&
                agent?.steer &&
                data.status === "running" &&
                prompt && (
                  <button
                    className="text-button"
                    disabled={unavailable}
                    onMouseDown={keepFocus}
                    onClick={() => void submit("steer")}
                  >
                    {label("steer")}
                  </button>
                )}
              {active && agent?.interrupt && !prompt && !voice.active ? (
                <button
                  className="round stop"
                  aria-label={label("stop")}
                  disabled={blocked || !data.turn}
                  onMouseDown={keepFocus}
                  onClick={() =>
                    void commands.run({ ...target, action: "stop" })
                  }
                >
                  <Square size={15} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="round primary"
                  aria-label={label(main)}
                  disabled={unavailable || !agent}
                  onMouseDown={keepFocus}
                  onClick={() => void submit(main)}
                >
                  <ArrowUp size={20} />
                </button>
              )}
            </div>
          </div>
        </>
      )}
      {settings && (
        <Sheet title={msg("Chat settings")} close={() => setSettings(false)}>
          <p className="field-note">
            {msg("Changes apply to the next message.")} {msg("Now")}:{" "}
            {modelName(state.catalog, current.model)}.
          </p>
          <ModelFields
            value={value}
            change={setChoice}
            state={state}
            agent={agent}
          />
        </Sheet>
      )}
    </div>
  );
}
