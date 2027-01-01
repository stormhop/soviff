import { remoteFetch, deadline } from "/secure.js";
import { useEffect, useRef, useState } from "react";
import { msg } from "../shared/i18n/use-translate";
import { drafts, read, type Project } from "./model";

type Choice = {
  owner?: string;
  repository?: string;
  shared?: boolean;
  id: string;
  name: string;
  steer?: boolean;
  interrupt?: boolean;
};
export function workspaceName(choice: Choice) {
  if (choice.id === "@scratch") return msg("Without a project");
  if (choice.shared) return msg("Shared chats");
  return [choice.repository, choice.name || choice.id]
    .filter(Boolean)
    .join(" · ");
}
export type Options = { agents: Choice[]; workspaces: Choice[] };
export type Action =
  | "stage"
  | "unstage"
  | "commit"
  | "push"
  | "save"
  | "note"
  | "create"
  | "send"
  | "queue"
  | "steer"
  | "stop"
  | "allow"
  | "deny";
export type Upload = { name: string; data: string };
export type Command = {
  uploads?: Upload[];
  action: Action;
  workspace: string;
  branch: string;
  mode?: string;
  model?: string;
  effort?: string;
  nextMode?: string;
  provider?: string;
  version?: string;
  hash?: string;
  path?: string;
  line?: number;
  remote?: string;
  thread?: string;
  turn?: string;
  text?: string;
  approval?: string;
};
type Receipt = {
  state: string;
  thread?: string;
  decision?: string;
  unsent?: boolean;
};

export function label(action: Action) {
  switch (action) {
    case "save":
      return msg("Save file");
    case "stage":
      return msg("Stage");
    case "unstage":
      return msg("Unstage");
    case "commit":
      return msg("Commit");
    case "push":
      return msg("Push");
    case "note":
      return msg("Add comment");
    case "create":
      return msg("Create chat");
    case "send":
      return msg("Send");
    case "queue":
      return msg("Add to queue");
    case "steer":
      return msg("Steer");
    case "stop":
      return msg("Stop task");
    case "allow":
      return msg("Allow once");
    case "deny":
      return msg("Deny");
  }
}

export function answered(decision?: string) {
  const action =
    decision === "allow"
      ? msg("Allowed once")
      : decision === "deny"
        ? msg("Denied")
        : decision === "always"
          ? msg("Always allow")
          : "";
  return action
    ? msg("Already answered on another device: {{decision}}", {
        decision: action,
      })
    : msg("The chat changed. Review its current state.");
}

function message(r: Receipt) {
  switch (r.state) {
    case "applied":
      return msg("Changes applied");
    case "busy":
      return msg(
        "The workspace is busy. Wait for the current operation to finish.",
      );
    case "conflict":
      return msg("Resolve conflicts on your computer first.");
    case "workspaceChanged":
      return msg(
        "Files or branch changed. Refresh and review before continuing.",
      );
    case "sent":
      return msg("Message sent");
    case "queued":
      return msg("Message queued");
    case "created":
      return r.unsent
        ? msg("The chat was created, but the message was not sent.")
        : msg("Chat created");
    case "resolved":
      return r.decision === "allow" ? msg("Allowed once") : msg("Denied");
    case "stopping":
      return msg("Stopping task…");
    case "model":
      return msg(
        "This model is no longer available. Choose another one and send again.",
      );
    case "invalid":
      return msg("Unsupported action. Use plain text without slash commands.");
    case "denied":
      return msg("This device does not have permission.");
    case "stale":
      return answered(r.decision);
    case "limit":
      return msg("Session command limit reached. Pair again.");
    default:
      return msg(
        "Could not confirm the action. Check the chat on your computer.",
      );
  }
}

export function useCommands(
  project: Project | undefined,
  onCreated: (id: string) => void,
) {
  const [options, setOptions] = useState<Options>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [canDismiss, setCanDismiss] = useState(false);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!settled || !notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2500);
    return () => window.clearTimeout(timer);
  }, [settled, notice]);
  const pending = useRef("");
  const draft = useRef("");
  const session = project?.session;
  const storage = "soviff.remote.pending." + session;
  const controller = useRef<AbortController | null>(null);
  const created = useRef(onCreated);
  created.current = onCreated;
  function savePending(id: string) {
    try {
      if (id) sessionStorage.setItem(storage, id);
      else sessionStorage.removeItem(storage);
    } catch {}
  }
  function finish(result: Receipt, id: string) {
    if (pending.current !== id) return false;
    setNotice(message(result));
    setSettled(
      !result.unsent &&
        [
          "applied",
          "created",
          "queued",
          "stopping",
          "resolved",
          "sent",
        ].includes(result.state),
    );
    if (result.unsent && result.thread && draft.current)
      drafts.set(result.thread, draft.current);
    if (result.state !== "created")
      window.dispatchEvent(new Event("remote-refresh"));
    if (result.state === "unknown" || result.state === "pending") {
      setUncertain(true);
      setBusy(false);
      return false;
    }
    pending.current = "";
    savePending("");
    setUncertain(false);
    setBusy(false);
    if (result.state === "created" && result.thread)
      created.current(result.thread);
    return [
      "applied",
      "created",
      "queued",
      "stopping",
      "resolved",
      "sent",
    ].includes(result.state);
  }

  async function check(id: string) {
    const signal = controller.current?.signal;
    if (!id || !signal || signal.aborted) return false;
    setBusy(true);
    setNotice(msg("Checking the result…"));
    let last: Receipt = { state: "pending" };
    for (let n = 0; n < 6; n++) {
      if (n) await new Promise((resolve) => setTimeout(resolve, 500 * n));
      if (signal.aborted) return false;
      try {
        const result = await read<Receipt>("commands", { id }, signal);
        last = result;
        if (!["pending", "unknown"].includes(result.state))
          return finish(result, id);
      } catch {
        break;
      }
    }
    if (pending.current === id) setCanDismiss(last.state === "unknown");
    return finish(last, id);
  }

  useEffect(() => {
    if (!session) return;
    const abort = new AbortController();
    controller.current = abort;
    try {
      pending.current = sessionStorage.getItem(storage) || "";
    } catch {
      pending.current = "";
    }
    setNotice("");
    setBusy(false);
    setUncertain(false);
    setOptions(undefined);
    setCanDismiss(false);
    if (pending.current) void check(pending.current);
    return () => {
      abort.abort();
      pending.current = "";
    };
  }, [session]);

  const directory = project?.projects?.map((p) => p.id).join(",");
  useEffect(() => {
    const abort = new AbortController();
    if (project?.control || project?.files)
      read<Options>("options", {}, abort.signal)
        .then((value) => {
          if (!abort.signal.aborted) setOptions(value);
        })
        .catch(() => {
          if (!abort.signal.aborted)
            setNotice(msg("Agent list unavailable. Reload to try again."));
        });
    return () => abort.abort();
  }, [session, directory, project?.files, project?.control]);

  useEffect(() => {
    if (!uncertain || busy) return;
    const lookup = () => {
      if (!document.hidden && navigator.onLine) void check(pending.current);
    };
    window.addEventListener("online", lookup);
    document.addEventListener("visibilitychange", lookup);
    return () => {
      window.removeEventListener("online", lookup);
      document.removeEventListener("visibilitychange", lookup);
    };
  }, [uncertain, busy, session]);

  async function run(cmd: Command) {
    if (!session || pending.current || !navigator.onLine || !controller.current)
      return false;
    const id = crypto.randomUUID();
    savePending(id);
    pending.current = id;
    draft.current = cmd.text || "";
    setSettled(false);
    setBusy(true);
    setNotice(msg("Sending…"));
    try {
      const response = await remoteFetch("/v1/commands", {
        method: "POST",
        headers: { "X-Soviff-Remote": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ ...cmd, session, id }),
        redirect: "error",
        cache: "no-store",
        signal: deadline(
          cmd.uploads?.length ? 60000 : 12000,
          controller.current.signal,
        ),
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403)
          return finish({ state: "denied" }, id);
        throw new Error();
      }
      const result: Receipt = await response.json();
      if (result.state !== "pending") return finish(result, id);
    } catch {}
    return check(id);
  }

  return {
    options,
    notice,
    quiet: !!notice && (busy || settled) && !uncertain,
    busy,
    uncertain,
    run,
    check: () => check(pending.current),
    canDismiss,
    clear: () => {
      if (!canDismiss || busy) return;
      pending.current = "";
      savePending("");
      setCanDismiss(false);
      setUncertain(false);
      setNotice("");
    },
    dismiss: () => setNotice(""),
  };
}
export type Commands = ReturnType<typeof useCommands>;
