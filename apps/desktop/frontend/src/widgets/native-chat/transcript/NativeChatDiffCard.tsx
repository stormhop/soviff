import { useMemo, useState } from "react";
import { Check, ChevronRight, Copy, FileMinus2, FilePen, FilePlus2 } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { editBaseName, editGutterChars, editLineNumber, parseEditDiff, type EditLine } from "./lib/edit-diff";
import { toolLineVerb, type ToolEntry } from "./lib/tool-run-model";

function VerbIcon({ kind }: { kind?: string }) {
  const className = "size-3.5 shrink-0 text-chat-foreground-faint";
  if (kind === "add") return <FilePlus2 className={className} />;
  if (kind === "delete") return <FileMinus2 className={className} />;
  return <FilePen className={className} />;
}

function DiffRow({ line, gutter }: { line: EditLine; gutter: number }) {
  if (line.kind === "gap") {
    return (
      <div
        role="separator"
        aria-label={msg("Lines not shown")}
        className="select-none border-y border-chat-code-border bg-chat-code-surface py-0.5 text-center text-chat-foreground-faint"
      >
        ⋯
      </div>
    );
  }
  const tone =
    line.kind === "add" ? "bg-[var(--diff-added-background)]" : line.kind === "del" ? "bg-[var(--diff-removed-background)]" : "";
  const gutterTone =
    line.kind === "add"
      ? "bg-[var(--diff-added-gutter)]"
      : line.kind === "del"
        ? "bg-[var(--diff-removed-gutter)]"
        : "bg-chat-code-surface";
  return (
    <div className={`flex items-start ${tone}`}>
      {gutter > 0 ? (
        <span
          aria-hidden
          className={`shrink-0 select-none pr-1.5 text-right tabular-nums text-chat-foreground-faint ${gutterTone}`}
          style={{ width: `${gutter}ch` }}
        >
          {editLineNumber(line) ?? ""}
        </span>
      ) : null}
      <span
        aria-hidden
        className={`w-3 shrink-0 select-none text-center ${
          line.kind === "add" ? "text-chat-diff-added" : line.kind === "del" ? "text-chat-diff-removed" : ""
        }`}
      >
        {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
      </span>
      <span className="min-w-0 whitespace-pre-wrap break-words pr-2 text-chat-foreground">{line.text}</span>
    </div>
  );
}

function CopyDiffButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? msg("Copied") : msg("Copy diff")}
      className="ml-auto inline-flex size-6 shrink-0 items-center justify-center rounded-md text-chat-foreground-faint transition-colors hover:bg-chat-foreground/5 hover:text-chat-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="size-3.5 text-status-success" /> : <Copy className="size-3.5" />}
    </button>
  );
}

export function NativeChatDiffCard({
  item,
  forceOpen = false,
  onOpenPath,
}: {
  item: ToolEntry;
  forceOpen?: boolean;
  onOpenPath?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [mounted, setMounted] = useState(false);
  const open = forceOpen || expanded;
  const diff = item.diff || "";
  const lines = useMemo(() => parseEditDiff(diff), [diff]);
  const gutter = useMemo(() => editGutterChars(lines), [lines]);
  const hasBody = lines.length > 0;
  const path = item.path || item.arg;
  const openable = Boolean(onOpenPath) && item.changeKind !== "delete";

  return (
    <div className="my-1 min-w-0" data-native-chat-diff-card={path}>
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!hasBody) return;
            setMounted(true);
            setExpanded(!expanded);
          }}
          aria-expanded={hasBody ? open : undefined}
          className={`flex min-h-6.5 min-w-0 flex-1 items-center gap-2 rounded-md text-left font-sans text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
            hasBody ? "cursor-pointer hover:bg-accent/20" : "cursor-default"
          }`}
        >
          <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
            <VerbIcon kind={item.changeKind} />
          </span>
          <span className="shrink-0 text-chat-foreground-faint">{toolLineVerb(item)}</span>
          {openable ? (
            <span
              role="link"
              tabIndex={0}
              className="min-w-0 truncate text-chat-foreground hover:underline"
              onClick={(event) => {
                event.stopPropagation();
                onOpenPath?.();
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  onOpenPath?.();
                }
              }}
            >
              {editBaseName(path)}
            </span>
          ) : (
            <span className="min-w-0 truncate text-chat-foreground">{editBaseName(path)}</span>
          )}
          {(item.added || 0) > 0 || (item.deleted || 0) > 0 ? (
            <DiffStat added={item.added || 0} deleted={item.deleted || 0} hideZero />
          ) : null}
          {hasBody ? (
            <ChevronRight
              aria-hidden
              className={`size-3.5 shrink-0 text-chat-foreground-faint transition-transform motion-reduce:transition-none ${
                open ? "rotate-90" : ""
              }`}
            />
          ) : null}
        </button>
        {hasBody ? <CopyDiffButton text={diff} /> : null}
      </div>
      {hasBody ? (
        <AnimatedHeight open={open}>
          {open || mounted ? (
            <div
              data-native-chat-code-content
              tabIndex={0}
              className="ml-6 mt-1 max-h-72 overflow-auto rounded-lg border border-chat-code-border bg-chat-code-surface py-1 font-mono text-chat-code leading-relaxed text-chat-foreground scrollbar-sleek focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {lines.map((line, index) => (
                <DiffRow key={index} line={line} gutter={gutter} />
              ))}
            </div>
          ) : null}
        </AnimatedHeight>
      ) : null}
    </div>
  );
}
