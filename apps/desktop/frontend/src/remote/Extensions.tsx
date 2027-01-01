import { deadline } from "/secure.js";
import { useEffect, useState } from "react";
import { EnglishUI, useTranslate, msg } from "../shared/i18n/use-translate";
import { NativeCheckbox } from "../shared/ui/native-controls";
import { Sheet } from "./ui";
import { read, describe, title, type Project, type Snapshot } from "./model";
import { label, type Command, type Commands } from "./commands";

export type Service = "GitHub" | "GitLab" | "Jira";
type Task = {
  id: string;
  kind: string;
  title: string;
  state: string;
  checks?: string;
  branch?: string;
};

export function ServiceTasks({
  service,
  project,
}: {
  service: Service;
  project?: string;
}) {
  return service === "Jira" ? (
    <TaskList service={service} project={project} />
  ) : (
    <EnglishUI.Provider value={true}>
      <TaskList service={service} project={project} />
    </EnglishUI.Provider>
  );
}

function TaskList({
  service,
  project,
}: {
  service: Service;
  project?: string;
}) {
  const { msg } = useTranslate();
  const [rows, setRows] = useState<Task[]>();
  const [failed, setFailed] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    setRows(undefined);
    read<Task[]>(
      "tasks",
      project ? { service, project } : { service },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) setRows(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [service, project, revision]);
  return (
    <section
      className="scroll index"
      lang={service === "Jira" ? undefined : "en"}
    >
      <button className="primary" onClick={() => reload((v) => v + 1)}>
        {msg("Refresh")}
      </button>
      <h1>{service}</h1>
      {failed ? (
        <p role="alert">
          {msg("Check the project connection on your computer.")}
        </p>
      ) : !rows ? (
        <p>{msg("Loading…")}</p>
      ) : !rows.length ? (
        <p>{msg("No linked tasks")}</p>
      ) : (
        rows.map((task) => (
          <article className="note" key={task.kind + task.id}>
            <strong>
              {task.id} · {task.title}
            </strong>
            <p>
              {[task.kind, task.state, task.checks, task.branch]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </article>
        ))
      )}
    </section>
  );
}

export function AgentBoard({
  project,
  commands,
  open,
  offline,
}: {
  project: Project;
  commands: Commands;
  open: (id: string) => void;
  offline: boolean;
}) {
  const [selected, select] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [plan, preview] = useState<Command[]>([]);
  const [busy, working] = useState(false);
  const [progress, report] = useState("");
  const disabled = busy || offline || commands.busy || commands.uncertain;
  async function prepare(stop: boolean) {
    working(true);
    report("");
    try {
      const next: Command[] = [];
      for (const id of selected) {
        const chat = project.chats.find((row) => row.id === id);
        if (!chat) throw Error();
        const { snapshot } = await read<{ snapshot: Snapshot }>(
          "chat/snapshot",
          { thread: id, project: project.id },
          deadline(10000),
        );
        const active = ["starting", "running", "waiting_approval"].includes(
          snapshot.status,
        );
        if (stop && !active) throw Error();
        next.push({
          action: stop ? "stop" : active ? "queue" : "send",
          provider: chat.provider,
          branch: chat.branch,
          thread: id,
          workspace: chat.workspace,
          turn: snapshot.turn,
          mode: snapshot.mode,
          text: stop ? undefined : text.trim(),
        });
      }
      preview(next);
    } catch {
      report(msg("The chat changed. Review its current state."));
    } finally {
      working(false);
    }
  }
  async function run() {
    working(true);
    preview([]);
    let sent = 0;
    try {
      for (const cmd of plan) {
        if (!navigator.onLine || document.hidden || !(await commands.run(cmd)))
          break;
        sent++;
        select((ids) => ids.filter((id) => id !== cmd.thread));
      }
      if (sent === plan.length) setText("");
      report(
        msg("Confirmed {{done}} of {{total}}", {
          done: sent,
          total: plan.length,
        }),
      );
    } finally {
      working(false);
    }
  }
  return (
    <section className="index scroll">
      <h1>{msg("Manage agents")}</h1>
      {project.chats.map((chat) => (
        <div className="agent-choice" key={chat.id}>
          <NativeCheckbox
            aria-label={title(chat)}
            disabled={disabled}
            checked={selected.includes(chat.id)}
            onChange={(e) =>
              select(
                e.target.checked
                  ? [...selected, chat.id]
                  : selected.filter((id) => id !== chat.id),
              )
            }
          />
          <button
            className="chat-row"
            disabled={busy}
            onClick={() => open(chat.id)}
          >
            <span className="clip">
              <strong>{title(chat)}</strong>
              <span className="metadata">
                <span data-state={chat.status}>{describe(chat.status)}</span> ·{" "}
                {[chat.location, chat.provider, chat.branch]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </button>
        </div>
      ))}
      <textarea
        value={text}
        placeholder={msg("Message the selected agents")}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="actions">
        <button
          className="secondary"
          disabled={disabled || !selected.length}
          onClick={() => prepare(true)}
        >
          {msg("Stop selected")}
        </button>
        <button
          className="primary"
          disabled={
            disabled ||
            !selected.length ||
            !text.trim() ||
            text.trim().startsWith("/")
          }
          onClick={() => prepare(false)}
        >
          {msg("Review actions")}
        </button>
      </div>
      {progress && <p role="status">{progress}</p>}
      {plan.length > 0 && (
        <Sheet title={project.name} close={() => preview([])}>
          {plan.map((cmd) => (
            <p key={cmd.thread}>
              {[
                project.chats.find((c) => c.id === cmd.thread)?.location,
                label(cmd.action),
              ]
                .filter(Boolean)
                .join(" · ")}{" "}
              · {project.chats.find((c) => c.id === cmd.thread)?.title} ·{" "}
              {cmd.provider} · {cmd.branch} · {cmd.mode}
            </p>
          ))}
          {plan[0].text && <pre>{plan[0].text}</pre>}
          <button className="primary" disabled={disabled} onClick={run}>
            {msg("Confirm")}
          </button>
        </Sheet>
      )}
    </section>
  );
}
