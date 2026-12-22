import { msg } from "../../../../shared/i18n/use-translate";

export type TurnVerdict = "success" | "cancellation" | "failure";

export function formatTurnDuration(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  if (total < 60) return msg("{{value}}s", { value: total });
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) return msg("{{minutes}}m {{seconds}}s", { minutes, seconds: rest });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return msg("{{hours}}h {{minutes}}m {{seconds}}s", { hours, minutes: minutes % 60, seconds: rest });
  return msg("{{days}}d {{hours}}h", { days: Math.floor(hours / 24), hours: hours % 24 });
}

export function turnVerdict(status: string): TurnVerdict {
  if (status === "stopped" || status === "interrupted" || status === "cancelled") return "cancellation";
  if (status === "failed" || status === "paused") return "failure";
  return "success";
}

export function workStart(turn?: { workingAt?: string }): string | undefined {
  return turn?.workingAt && !turn.workingAt.startsWith("0001-") ? turn.workingAt : undefined;
}

export function workedSeconds(turn: { startedAt?: string; workingAt?: string; endedAt?: string }): number | null {
  const { startedAt, endedAt } = turn;
  const start = Date.parse(workStart(turn) || startedAt || "");
  const end = endedAt && !endedAt.startsWith("0001-") ? Date.parse(endedAt) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((end - start) / 1000));
}

export function turnStatusLabel(worked: number | null, verdict?: TurnVerdict): string {
  if (worked == null) {
    if (verdict === "failure") return msg("Failed");
    if (verdict === "cancellation") return msg("Stopped");
    return msg("Details");
  }
  const duration = formatTurnDuration(worked);
  if (verdict === "cancellation") return msg("Interrupted after {{value0}}", { value0: duration });
  if (verdict === "failure") return msg("Failed after {{value0}}", { value0: duration });
  return msg("Worked for {{value0}}", { value0: duration });
}

export type ActiveTurnLabel =
  | { source: "activity"; text: string }
  | { source: "status"; key: "thinking" | "working" | "stopping" }
  | { source: "sending"; agent: string };

export function activeTurnLabel(input: {
  activityText?: string | null;
  thinking: boolean;
  stopping?: boolean;
  sendingTo?: string;
}): ActiveTurnLabel {
  if (input.stopping) return { source: "status", key: "stopping" };
  const text = input.activityText?.trim();
  if (text) return { source: "activity", text };
  if (input.thinking) return { source: "status", key: "thinking" };
  if (input.sendingTo) return { source: "sending", agent: input.sendingTo };
  return { source: "status", key: "working" };
}

export function activeTurnLabelText(label: ActiveTurnLabel): string {
  if (label.source === "activity") return label.text;
  if (label.source === "sending") return msg("Sending to {{agent}}…", { agent: label.agent });
  if (label.key === "thinking") return msg("Thinking");
  if (label.key === "stopping") return msg("Stopping…");
  return msg("Working…");
}

function joinSentences(parts: string[]) {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (/[.!?…:]$/.test(part) ? part : part + "."))
    .join(" ");
}

export function parseRetryDetail(detail?: string): { attempt?: number; maxRetries?: number; cause?: string } {
  const text = (detail || "").trim();
  const match = /^attempt (\d+)(?: of (\d+))?(?: · ([\s\S]*))?$/.exec(text);
  if (!match) return text ? { cause: text } : {};
  return {
    attempt: Number(match[1]),
    maxRetries: match[2] ? Number(match[2]) : undefined,
    cause: match[3]?.trim() || undefined,
  };
}

export function retryNoticeText(agent: string, detail?: string): string {
  const retry = parseRetryDetail(detail);
  const rateLimited = /\b(429|rate[ _-]?limit(?:ed)?|too many requests)\b/i.test(retry.cause || "");
  const lead = rateLimited
    ? msg("{{agent}} is rate-limited and retrying.", { agent })
    : msg("{{agent}} hit a temporary problem and is retrying.", { agent });
  const number = retry.attempt
    ? retry.maxRetries
      ? msg("Retry {{attempt}} of {{maxRetries}}.", { attempt: retry.attempt, maxRetries: retry.maxRetries })
      : msg("Retry {{attempt}}.", { attempt: retry.attempt })
    : "";
  const sentence = joinSentences([lead, number]);
  return retry.cause ? `${sentence}\n${retry.cause}` : sentence;
}

export type FailureNotice = {
  text: string;
  detail?: string;
  setup?: "sign-in" | "install";
  canContinue?: boolean;
  hidden?: boolean;
};

function quoted(message: string) {
  return message.trim().replace(/[.\s]+$/, "");
}

function genericAuthenticationError(message: string) {
  return /^(authentication|sign in) required\.?$/i.test(message) ||
    /^\{\s*"code"\s*:\s*-32000\s*,\s*"message"\s*:/.test(message);
}

export function isAuthenticationFailure(input: {
  code?: string;
  failureKind?: string;
  message?: string;
}) {
  return input.code === "auth_required" ||
    input.failureKind === "notSignedIn" ||
    genericAuthenticationError(input.message?.trim() || "");
}

type ModelError = {
  code?: string;
  failureKind?: string;
  message?: string;
};

export function rejectedModel(error: ModelError | null | undefined, current?: string) {
  if (!error || error.code === "usage_limit" || error.failureKind === "usageLimitReached" || isAuthenticationFailure(error))
    return undefined;
  const named = error.message?.match(/['"]([^'"\s]+)['"] model is not supported\b/i);
  if (named) return named[1];
  if (error.code === "modelNotFound" || error.code === "model_unavailable" || error.failureKind === "modelUnavailable")
    return current;
  return undefined;
}

export function sameModelFailure(first: ModelError, second: ModelError) {
  const text = first.message?.trim();
  return !!text && text === second.message?.trim() &&
    !!(rejectedModel(first, "model") || rejectedModel(second, "model"));
}

export function failureNotice(input: {
  agent: string;
  code?: string;
  failureKind?: string;
  message?: string;
  details?: string;
  model?: string;
}): FailureNotice {
  const { agent } = input;
  const message = (input.message || "").trim();
  const kind = input.code || input.failureKind || "";
  const detail = [message, input.details].filter(Boolean).join("\n\n") || undefined;
  if (isAuthenticationFailure(input)) {
    return {
      text: msg("{{agent}} is not signed in.", { agent }),
      detail: genericAuthenticationError(message) ? undefined : detail,
      setup: "sign-in",
    };
  }
  const model = rejectedModel(input, input.model || msg("the selected model"));
  if (model) {
    return {
      text: msg("{{agent}} couldn't use {{detail}}. Pick another model and send again.", { agent, detail: model }),
      detail,
    };
  }
  switch (kind) {
    case "usage_limit":
    case "usageLimitReached":
      return { text: msg("{{agent}} hit its usage limit.", { agent }), detail, hidden: true };
    case "cli_missing":
    case "cliMissing":
      return {
        text: msg(
          "{{agent}} wasn't found on the computer running this chat. Install it, or check its Command in Settings → Agents.",
          { agent },
        ),
        detail,
        setup: "install",
      };
    case "provider_exited":
    case "providerExited":
      return {
        text: msg("{{agent}} stopped while this response was in progress. You can continue in this conversation.", { agent }),
        detail,
        canContinue: true,
      };
    case "context_full":
    case "contextFull":
    case "transient":
    case "providerResponseFailed":
      return {
        text: message
          ? msg("{{agent}} couldn't finish this response: {{detail}}.", { agent, detail: quoted(message) })
          : msg("{{agent}} couldn't finish this response. Open Details for more information.", { agent }),
        detail: input.details || undefined,
      };
    default:
      return { text: message || msg("{{agent}} couldn't finish this response. Open Details for more information.", { agent }), detail: input.details || undefined };
  }
}

export type AgentMail = {
  kind: string;
  subject: string;
  from: string;
  meta: string;
  body: string;
};

export function parseAgentMail(text: string): AgentMail | null {
  if (!text.startsWith("[Soviff mail · ")) return null;
  const [header, ...rest] = text.split("\n");
  const match = /^\[Soviff mail · ([^\]]+)\] ?(.*)$/.exec(header);
  if (!match) return null;
  let meta = "";
  if (/^(From|Run|Message): /.test(rest[0] || "")) meta = rest.shift() || "";
  const from = /^From: ([^·]+?) ·/.exec(meta)?.[1]?.trim() || "";
  while (rest.length && !rest[0].trim()) rest.shift();
  return { kind: match[1], subject: match[2], from, meta, body: rest.join("\n").trim() };
}

export function agentMailLead(kind: string): string {
  switch (kind) {
    case "dispatch":
    case "task":
      return msg("Task from");
    case "status":
    case "worker_done":
    case "escalation":
    case "merge_ready":
    case "question":
    case "decision_gate":
    case "heartbeat":
      return msg("Update from");
    case "handoff":
      return msg("Handed off to");
    default:
      return msg("Message from");
  }
}
