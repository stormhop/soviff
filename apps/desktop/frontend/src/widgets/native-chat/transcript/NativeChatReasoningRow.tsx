import { memo, useState } from "react";
import { Brain, ChevronRight } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { useFadeLength, useSmoothStream } from "../../../shared/lib/smooth-stream";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { MessagePayload, ReasoningPayload } from "../../../entities/session/model/types";
import { MarkdownContent } from "./MarkdownContent";
import type { MarkdownPart } from "./lib/chat-markdown";
import { formatDurationMs } from "./lib/activity-summary";

export function teamReportText(text: string, worker?: boolean) {
  return worker ? text.replace(/\s*\nSOVIFF_RESULT dispatch_[A-Z2-7]+ (?:succeeded|failed|approved|changes_requested)\s*$/, "") : text;
}

export const StreamText = memo(function StreamText({ id, prefix, worker }: { id: string; prefix?: MarkdownPart[]; worker?: boolean }) {
  const payload = useThreadsStore((s) => s.itemsById[id]?.payload) as (ReasoningPayload & MessagePayload) | undefined;
  const streaming = useThreadsStore((s) => s.itemsById[id]?.status === "in_progress");
  const text = payload?.text || payload?.summary || "";
  const full = teamReportText(text, worker);
  const displayed = useSmoothStream(full, streaming);
  const live = streaming || displayed.length < full.length;
  const fading = useFadeLength(displayed, live);
  return <MarkdownContent text={displayed} itemId={id} prefix={prefix} streaming={live} fading={fading} memorySources={payload?.memorySources} />;
});

export function reasoningHeadline(streaming: boolean | undefined, durationMs: number | undefined) {
  if (streaming) return msg("Reasoning");
  const duration = formatDurationMs(durationMs);
  return duration ? msg("Thought for {{v0}}", { v0: duration }) : msg("Thought");
}

export function NativeChatReasoningRow({
  id,
  durationMs,
  streaming,
  open: controlledOpen,
  onToggle,
}: {
  id: string;
  durationMs?: number;
  streaming?: boolean;
  open?: boolean;
  onToggle?: () => void;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  return (
    <div className="min-w-0 text-sm text-chat-foreground-faint" data-native-chat-reasoning={id}>
      <button
        type="button"
        data-native-chat-disclosure
        data-state={open ? "open" : "closed"}
        className="group/reasoning flex min-h-6 w-full min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-expanded={open}
        onClick={() => (onToggle ? onToggle() : setLocalOpen((value) => !value))}
      >
        <span className="flex size-4 shrink-0 items-center justify-center text-chat-foreground-faint">
          <Brain aria-hidden className="size-3.5" />
        </span>
        <span
          className={`min-w-0 truncate text-sm leading-relaxed text-chat-foreground-faint transition-colors group-hover/reasoning:text-chat-foreground ${
            streaming ? "shimmer" : ""
          }`}
        >
          {reasoningHeadline(streaming, durationMs)}
        </span>
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 text-chat-foreground-faint opacity-0 transition-all group-hover/reasoning:opacity-100 group-focus-visible/reasoning:opacity-100 group-data-[state=open]/reasoning:rotate-90 group-data-[state=open]/reasoning:opacity-100 motion-reduce:transition-none"
        />
      </button>
      <AnimatedHeight open={open}>
        <div
          data-native-chat-message-tone="faint"
          className="scrollbar-sleek mt-1 max-h-80 overflow-y-auto pl-5.5 text-sm text-chat-foreground-faint"
        >
          <StreamText id={id} />
        </div>
      </AnimatedHeight>
    </div>
  );
}
