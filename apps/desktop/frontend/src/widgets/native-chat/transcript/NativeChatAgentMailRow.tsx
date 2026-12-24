import { useMemo, useState } from "react";
import { useThreadWorker } from "../../../shared/api/orchestration";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { ChevronRight, Mail } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { cn } from "../../../shared/lib/utils";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { MarkdownContent } from "./MarkdownContent";
import { markdownPreview } from "./lib/markdown-preview";
import { shortTaskTitle } from "../composer/model/task-title";
import { agentMailLead, type AgentMail } from "./lib/agent-cycle";

export function NativeChatAgentMailRow({
  mail,
  itemId,
  forceOpen = false,
}: {
  mail: AgentMail;
  itemId: string;
  forceOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const shown = open || forceOpen;
  const lead = agentMailLead(mail.kind);
  const kindWord = mail.kind === "dispatch" || mail.kind === "task" ? msg("Task") : null;
  const sender = useThreadWorker(mail.from);
  const title = useThreadsStore((s) => s.threadsById[mail.from]?.title);
  const provider = useThreadsStore((s) => s.threadsById[mail.from]?.provider);
  const name = shortTaskTitle(sender?.title) || title || msg("an agent");
  const senderAgent = sender?.agent || provider;
  const preview = useMemo(
    () => markdownPreview(mail.subject || mail.body.split("\n").find((line) => line.trim()) || ""),
    [mail.subject, mail.body],
  );
  const expandable = Boolean(mail.body);
  return (
    <div className="@container/agent-row w-full" data-native-chat-agent-mail={mail.kind}>
      <div
        className={cn(
          "group/agent-row relative -mx-1 flex min-h-6 w-[calc(100%+0.5rem)] items-center gap-1.5 rounded-md px-1 font-sans text-sm leading-relaxed text-chat-foreground-faint",
          expandable && "hover:bg-foreground/[0.04]",
        )}
      >
        {expandable ? (
          <button
            type="button"
            aria-expanded={shown}
            className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setOpen(!open)}
          >
            <span className="sr-only">{`${lead} ${name}${preview ? `: ${preview}` : ""}`}</span>
          </button>
        ) : null}
        <span
          aria-hidden={expandable || undefined}
          className="pointer-events-none relative flex size-3.5 min-h-lh shrink-0 items-center justify-center"
        >
          {senderAgent ? <AgentIcon agent={senderAgent} className="size-3.5" /> : <Mail className="size-3.5" />}
        </span>
        <span aria-hidden={expandable || undefined} className="pointer-events-none relative flex min-w-0 shrink items-center gap-1.5 whitespace-nowrap">
          {kindWord ? <span className="shrink-0">{kindWord}</span> : null}
          <span className="min-w-0 truncate font-medium text-chat-foreground">{name}</span>
        </span>
        {preview ? (
          <span
            aria-hidden={expandable || undefined}
            className="pointer-events-none relative min-w-0 max-w-[48ch] shrink truncate"
          >
            {preview}
          </span>
        ) : null}
        {expandable ? (
          <span className="pointer-events-none relative flex min-h-lh shrink-0 items-center">
            <ChevronRight
              aria-hidden
              className={cn("size-3.5 shrink-0 transition-transform dark:opacity-70", shown && "rotate-90")}
            />
          </span>
        ) : null}
      </div>
      {expandable && shown ? (
        <div className="mt-1 select-text pl-5 text-sm leading-relaxed text-chat-foreground">
          <MarkdownContent text={mail.body} itemId={itemId} />
        </div>
      ) : null}
    </div>
  );
}
