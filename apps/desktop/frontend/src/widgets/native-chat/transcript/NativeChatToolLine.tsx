import { memo, useMemo, useState, type ReactNode } from "react";
import { Ban, ChevronRight, ExternalLink, LoaderCircle, X } from "lucide-react";
import { currentLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { CommandPayload } from "../../../entities/session/model/types";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { NativeChatToolIcon } from "./NativeChatToolIcon";
import { isFailedTool } from "./lib/tool-activity";
import {
  formatToolEntryDuration,
  isInterruptedTool,
  singleLineCommand,
  toolLineVerb,
  type ToolEntry,
} from "./lib/tool-run-model";

const OUTPUT_PREVIEW_LIMIT = 4000;
const ANSI_PATTERN = /\x1b\[[0-9;]*[A-Za-z]/g;

function stripAnsi(raw: string) {
  return raw ? raw.replace(ANSI_PATTERN, "") : "";
}

function ToolOutputBlock({ output, label, forceFull }: { output: string; label?: string; forceFull?: boolean }) {
  const [full, setFull] = useState(false);
  const cleaned = useMemo(() => stripAnsi(output), [output]);
  if (!cleaned) return null;
  const truncated = cleaned.length > OUTPUT_PREVIEW_LIMIT && !full && !forceFull;
  const shown = truncated ? cleaned.slice(0, OUTPUT_PREVIEW_LIMIT) : cleaned;
  return (
    <div className="space-y-1">
      {label ? <div className="text-xs text-chat-foreground-faint">{label}</div> : null}
      <pre
        data-native-chat-code-content
        className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-xs text-chat-code-foreground scrollbar-sleek"
      >
        {shown}
      </pre>
      {truncated ? (
        <button
          type="button"
          className="text-xs text-chat-link hover:opacity-80"
          onClick={() => setFull(true)}
        >
          {msg("Show full output (")}
          {cleaned.length.toLocaleString(currentLanguage())}
          {msg(" chars)")}
        </button>
      ) : null}
    </div>
  );
}

const LiveCommandOutput = memo(function LiveCommandOutput({
  itemId,
  fallback,
  forceFull,
}: {
  itemId: string;
  fallback: string;
  forceFull: boolean;
}) {
  const liveOutput = useThreadsStore(
    (s) => (s.itemsById[itemId]?.payload as CommandPayload | undefined)?.output,
  );
  return <ToolOutputBlock output={liveOutput ?? fallback} forceFull={forceFull} />;
});

export function NativeChatToolLine({
  item,
  onOpenPath,
  renderDiff,
  forceOpen = false,
}: {
  item: ToolEntry;
  onOpenPath?: (path: string) => void;
  renderDiff?: (diff: string) => ReactNode;
  forceOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const open = forceOpen || expanded;
  const live = item.status === "in_progress";
  const declined = item.status === "declined";
  const interrupted = isInterruptedTool(item);
  const failed = !live && isFailedTool(item);
  const liveCommand = live && item.rawKind === "command";
  const applied = !declined && !interrupted && !failed;
  const verb = toolLineVerb(item);
  const target = item.category === "unknown" ? singleLineCommand(item.command || item.arg) : item.arg;
  const commandAlone = applied && item.category === "unknown" && target.length > 0;
  const fullCommand =
    item.category === "unknown" &&
    ((item.command || "").includes("\n") || (item.command || "").length > 100 || Boolean(item.cwd))
      ? item.command || item.arg
      : null;
  const hasDetail = Boolean(
    (item.diff && applied) ||
      fullCommand ||
      item.cwd ||
      item.input ||
      item.output ||
      (item.results && item.results.length > 0) ||
      liveCommand,
  );
  const duration = formatToolEntryDuration(item.durationMs);
  const exitCode = Number.isSafeInteger(item.exitCode) ? item.exitCode : undefined;

  return (
    <div>
      <button
        type="button"
        onClick={() => hasDetail && setExpanded((prev) => !prev)}
        data-native-chat-step={live ? "live" : declined ? "declined" : interrupted ? "interrupted" : failed ? "failed" : "done"}
        className={`group/tool-line flex min-h-6.5 w-full items-center gap-1.5 rounded-md text-left font-sans text-sm text-chat-foreground-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
          hasDetail ? "cursor-pointer" : "cursor-default"
        }`}
        aria-expanded={hasDetail ? open : undefined}
      >
        {live ? (
          <LoaderCircle className="size-3.5 shrink-0 animate-spin text-status-warning-text motion-reduce:animate-none" />
        ) : declined || interrupted ? (
          <Ban className="size-3.5 shrink-0 text-chat-foreground-faint" />
        ) : failed ? (
          <X className="size-3.5 shrink-0 text-destructive" />
        ) : (
          <NativeChatToolIcon category={item.category} className="text-chat-foreground-faint" />
        )}
        {commandAlone ? (
          <span className="sr-only">{verb} </span>
        ) : item.category === "mcpToolCall" && item.mcpServer ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-chat-foreground-faint transition-colors group-hover/tool-line:text-chat-foreground">
            <span className="truncate">{item.mcpServer}</span>
            {item.mcpTool ? (
              <>
                <span className="font-normal text-chat-foreground-faint">/</span>
                <span className="truncate font-normal">{item.mcpTool}</span>
              </>
            ) : null}
          </span>
        ) : (
          <span className="shrink-0 transition-colors group-hover/tool-line:text-chat-foreground">
            {verb}
          </span>
        )}
        {item.path && onOpenPath ? (
          <span
            role="link"
            tabIndex={0}
            className="min-w-0 truncate font-mono text-xs text-chat-foreground-strong transition-colors hover:text-chat-link"
            onClick={(event) => {
              event.stopPropagation();
              onOpenPath(item.path!);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                onOpenPath(item.path!);
              }
            }}
          >
            {target}
          </span>
        ) : item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            className="flex min-w-0 items-center gap-1 truncate text-chat-foreground transition-colors hover:text-chat-link group-hover/tool-line:text-chat-foreground-strong"
            onClick={(event) => event.stopPropagation()}
          >
            <span className="truncate">{target}</span>
            <ExternalLink aria-hidden className="size-3 shrink-0" />
          </a>
        ) : target ? (
          <span className="min-w-0 truncate font-mono text-xs text-chat-foreground-strong">
            {target}
          </span>
        ) : null}
        {item.category === "fileChange" && applied && ((item.added || 0) > 0 || (item.deleted || 0) > 0) ? (
          <DiffStat added={item.added || 0} deleted={item.deleted || 0} hideZero />
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
          {item.background ? (
            <span
              data-native-chat-background-command={live ? "running" : "done"}
              className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-sans text-3xs font-medium leading-none text-muted-foreground"
            >
              {live ? msg("Running in background") : msg("Background")}
            </span>
          ) : null}
          {exitCode !== undefined || duration ? (
            <span className="flex shrink-0 gap-1.5 font-mono text-2xs tabular-nums text-[var(--tertiary-foreground)]">
              {exitCode !== undefined ? (
                <span className={exitCode !== 0 ? "text-destructive" : undefined}>
                  {msg("exit {{value0}}", { value0: exitCode })}
                </span>
              ) : null}
              {duration ? <span>{duration}</span> : null}
            </span>
          ) : null}
          {hasDetail ? (
            <ChevronRight
              aria-hidden
              className={`size-3.5 shrink-0 text-[var(--tertiary-foreground)] transition-transform motion-reduce:transition-none ${
                open ? "rotate-90" : ""
              }`}
            />
          ) : null}
        </span>
      </button>
      {item.error && <div className="ml-6 whitespace-pre-wrap text-xs text-destructive">{item.error}</div>}
      {hasDetail ? (
        <AnimatedHeight open={open}>
          <div className="ml-5 space-y-1.5 py-1">
            {item.results && item.results.length > 0 ? (
              <ul className="space-y-0.5 rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-xs text-chat-foreground">
                {item.results.map((hit, idx) => (
                  <li key={`${hit.url}-${idx}`} className="min-w-0">
                    <a
                      href={hit.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block truncate text-chat-foreground underline underline-offset-2 hover:text-chat-foreground-strong"
                    >
                      {hit.title || hit.url}
                      {hit.title && hit.title !== hit.url ? (
                        <span className="ml-1.5 text-xs text-chat-foreground-faint">{hit.url}</span>
                      ) : null}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            {applied && item.diff && renderDiff ? renderDiff(item.diff) : null}
            {!item.diff && (fullCommand || item.cwd) ? (
              <div className="space-y-1">
                {item.cwd ? (
                  <div className="truncate font-mono text-2xs text-chat-foreground-faint">
                    {item.cwd}
                  </div>
                ) : null}
                {fullCommand ? (
                  <pre
                    data-native-chat-code-content
                    className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-chat-code-border bg-chat-code-surface p-2 font-mono text-xs text-chat-foreground scrollbar-sleek"
                  >
                    {fullCommand}
                  </pre>
                ) : null}
              </div>
            ) : null}
            {item.input ? <ToolOutputBlock output={item.input} label={msg("Input")} forceFull={forceOpen} /> : null}
            {liveCommand ? (
              <LiveCommandOutput itemId={item.itemId} fallback={item.output} forceFull={forceOpen} />
            ) : item.output ? (
              <ToolOutputBlock output={item.output} forceFull={forceOpen} />
            ) : null}
          </div>
        </AnimatedHeight>
      ) : null}
    </div>
  );
}
