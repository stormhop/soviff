import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { ElapsedTime, NativeChatLoadingSpinner } from "./NativeChatTurnActivityLine";
import { NativeChatToolRunIcon } from "./NativeChatToolIcon";
import { NativeChatToolLine } from "./NativeChatToolLine";
import { NativeChatDiffCard } from "./NativeChatDiffCard";
import { NativeChatToolRunMembers, type ToolRunMemberRow } from "./NativeChatToolRunMembers";
import { NativeChatReasoningRow } from "./NativeChatReasoningRow";
import type { ThoughtRef, ToolRunAsides } from "./lib/work-runs";
import {
  toolLatestCallLabel,
  toolRunIconName,
  toolRunOutcome,
  toolRunSentence,
  type ToolEntry,
} from "./lib/tool-run-model";

function ToolRunCallCounts({ failed, interrupted, declined }: { failed: number; interrupted: number; declined: number }) {
  const marks: Array<{ text: string; label: string }> = [];
  if (failed > 0) {
    marks.push({
      text: msg("{{value0}} failed", { value0: failed }),
      label: msg("{{value0}} failed calls", { value0: failed }),
    });
  }
  if (declined > 0) {
    marks.push({
      text: msg("{{value0}} declined", { value0: declined }),
      label: msg("{{value0}} declined calls", { value0: declined }),
    });
  }
  if (interrupted > 0) {
    marks.push({
      text: msg("{{value0}} interrupted", { value0: interrupted }),
      label: msg("{{value0}} interrupted calls", { value0: interrupted }),
    });
  }
  if (marks.length === 0) return null;
  return (
    <span className="flex h-[1lh] shrink-0 items-center">
      <span
        aria-label={marks.map((mark) => mark.label).join(", ")}
        className="shrink-0 font-sans text-xs tabular-nums text-chat-foreground-faint transition-colors group-hover/tool-run:text-chat-foreground"
      >
        <span aria-hidden> · </span>
        {marks.map((mark) => mark.text).join(", ")}
      </span>
    </span>
  );
}

export function NativeChatToolRun({
  items,
  active,
  startedAt,
  open,
  onToggle,
  forceLineOpen = false,
  openLabel,
  onOpenPath,
  renderDiff,
  asides,
}: {
  items: ToolEntry[];
  active?: boolean;
  startedAt?: string;
  asides?: ToolRunAsides;
  open: boolean;
  onToggle: () => void;
  forceLineOpen?: boolean;
  openLabel: string;
  onOpenPath?: (item: ToolEntry) => void;
  renderDiff?: (diff: string) => ReactNode;
}) {
  const [opened, setOpened] = useState(open);
  useEffect(() => {
    if (open) setOpened(true);
  }, [open]);
  if (items.length === 0) return null;
  const first = items[0];
  if (items.length === 1 && !asides && first.category === "fileChange" && first.status === "completed" && first.diff) {
    return (
      <NativeChatDiffCard
        item={first}
        open={open}
        onToggle={onToggle}
        forceOpen={forceLineOpen}
        openLabel={openLabel}
        onOpenPath={first.path && onOpenPath ? () => onOpenPath(first) : undefined}
      />
    );
  }
  const memberRows = (): ToolRunMemberRow[] => {
    const rows: ToolRunMemberRow[] = [];
    const pushThoughts = (refs: ThoughtRef[] | undefined) => {
      for (const ref of refs ?? []) rows.push({ key: `thought:${ref.id}`, render: () => <NativeChatReasoningRow id={ref.id} durationMs={ref.durationMs} open={forceLineOpen || undefined} /> });
    };
    for (const item of items) {
      pushThoughts(asides?.before[item.id]);
      const openPath = item.path && onOpenPath ? () => onOpenPath(item) : undefined;
      rows.push({
        key: item.id,
        render: () =>
          item.category === "fileChange" && item.status === "completed" && item.diff ? (
            <NativeChatDiffCard item={item} forceOpen={forceLineOpen} openLabel={openLabel} onOpenPath={openPath} />
          ) : (
            <NativeChatToolLine item={item} forceOpen={forceLineOpen} onOpenPath={openPath} renderDiff={renderDiff} />
          ),
      });
    }
    pushThoughts(asides?.after);
    return rows;
  };
  const live = items.some((item) => item.status === "in_progress");
  const iconName = toolRunIconName(items);
  const sentence =
    toolRunSentence(items, live) ??
    msg("{{count}} tool calls", { count: items.length, defaultValue_one: "{{count}} tool call" });
  const latestCallLabel = toolLatestCallLabel(items, live);
  const outcome = toolRunOutcome(items, live);

  return (
    <div className="min-w-0">
      <div className="flex items-start gap-1">
        <button
          type="button"
          data-native-chat-disclosure
          data-native-chat-turn-activity={active || undefined}
          data-native-chat-tool-run-state={live ? "live" : "settled"}
          onClick={onToggle}
          className="group/tool-run flex min-h-6 min-w-0 flex-1 items-start gap-1.5 rounded-md py-0.5 text-left text-sm leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-expanded={open}
          aria-live="polite"
        >
          {active ? (
            <span className="flex h-[1lh] shrink-0 items-center">
              <NativeChatLoadingSpinner className="size-3.5 text-chat-foreground-faint" />
            </span>
          ) : iconName ? (
            <span className="flex h-[1lh] shrink-0 items-center">
              <NativeChatToolRunIcon iconName={iconName} className="text-chat-foreground-faint" />
            </span>
          ) : null}
          <span
            className={`min-w-0 line-clamp-2 whitespace-normal break-words text-sm leading-relaxed transition-colors ${
              live
                ? "max-w-[72%] shrink-0 animate-pulse text-chat-foreground motion-reduce:animate-none"
                : "text-chat-foreground-faint group-hover/tool-run:text-chat-foreground"
            }`}
          >
            {sentence}
          </span>
          <ToolRunCallCounts failed={outcome.failedCount} interrupted={outcome.interruptedCount} declined={outcome.declinedCount} />
          {!live && outcome.succeeded ? (
            <span className="flex h-[1lh] shrink-0 items-center">
              <Check aria-hidden className="size-3 shrink-0 text-chat-foreground-faint" />
            </span>
          ) : null}
          {latestCallLabel ? (
            <span className="flex h-[1lh] min-w-0 items-center">
              <span className="min-w-0 truncate font-sans text-xs text-chat-foreground-faint">
                {latestCallLabel}
              </span>
            </span>
          ) : null}
          {active && startedAt && <ElapsedTime key={startedAt} startedAt={startedAt} />}
        </button>
      </div>
      <AnimatedHeight open={open}>
        <div
          className="relative ml-1.75 mt-0.5 flex flex-col border-l border-chat-code-border pl-3.25"
          data-native-chat-tool-run-members
        >
          {open || opened ? (
            <NativeChatToolRunMembers rows={memberRows()} drawEveryRow={forceLineOpen} />
          ) : null}
        </div>
      </AnimatedHeight>
    </div>
  );
}
