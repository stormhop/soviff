import { msg } from "../../../shared/i18n/use-translate";
import {
  Fragment,
  useEffect,
  useState,
  type ReactNode,
  type KeyboardEvent,
} from "react";
import {
  CommandDialog,
  CommandInput,
  CommandList,
} from "../../../shared/ui/command";
import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { AgentStateDot } from "../../../shared/ui/agent-state-dot";
import { File } from "lucide-react";
import { Icon, type IconName } from "../../../shared/ui/Icon";
import { getCommandShortcut } from "../../../shared/commands";
import { formatKeys } from "../../../app/platform";
import "./palette.css";

import { AgentIcon } from "../../../shared/ui/agent-icon";

export interface PaletteRow {
  id: string;
  title: string;
  detail?: string;
  hint?: string;
  heading?: string;
  icon?: IconName;
  status?: string;
  agent?: string;
  keep?: boolean;
  detailRanges?: readonly { start: number; end: number }[];
  ranges?: readonly { start: number; end: number }[];
  run: (split: boolean) => void | Promise<void>;
}
const keyOf = (row: PaletteRow) => row.id;
function highlight(text: string, ranges: PaletteRow["ranges"], term?: string) {
  if (!ranges && term) {
    const start = text.toLowerCase().indexOf(term.toLowerCase());
    if (start >= 0) ranges = [{ start, end: start + term.length }];
  }
  const parts: ReactNode[] = [];
  let last = 0;
  for (const { start, end } of ranges ?? []) {
    parts.push(
      text.slice(last, start),
      <mark
        className="bg-transparent font-semibold text-foreground"
        key={start}
      >
        {text.slice(start, end)}
      </mark>,
    );
    last = end;
  }
  return (
    <>
      {parts}
      {text.slice(last)}
    </>
  );
}

export function PaletteSurface({
  title,
  query,
  change,
  rows,
  close,
  extra,
  kind,
  message,
  pending,
  onTab,
  matchText,
}: {
  title: string;
  query: string;
  change: (q: string) => void;
  rows: PaletteRow[];
  close: () => void;
  extra?: ReactNode;
  kind: "jump" | "quick" | "commands";
  message?: string;
  pending?: boolean;
  matchText?: string;
  onTab?: () => void;
}) {
  const jump = kind === "jump";
  const paletteId = jump
    ? "jump-palette"
    : kind === "quick"
      ? "quick-open"
      : "command-palette";
  const shortcut = getCommandShortcut(paletteId);
  const [selected, select] = useState("");
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const index = Math.max(
    0,
    rows.findIndex((r) => r.id === selected),
  );
  useEffect(() => {
    if (selected && rows.length <= 50)
      document
        .getElementById("result-" + selected)
        ?.scrollIntoView({ block: "nearest" });
  }, [selected, rows.length]);
  function choose(row: PaletteRow, split: boolean) {
    if (!row.keep) close();
    Promise.resolve()
      .then(() => row.run(split))
      .catch((e) => useWorkspaceStore.getState().setToast(String(e)));
  }
  function key(e: KeyboardEvent) {
    if (
      e.nativeEvent.isComposing ||
      (e.target instanceof Element &&
        e.target.closest("[data-slot=popover-content]"))
    )
      return;
    if (e.key === "Tab" && onTab) onTab();
    else if (e.key === "Enter" && rows[index]) choose(rows[index], e.shiftKey);
    else if (
      ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) &&
      rows.length
    ) {
      const next =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? rows.length - 1
            : (index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
              rows.length;
      select(rows[next].id);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  return (
    <CommandDialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
      title={title}
      description={
        jump
          ? msg(
              "Search chats, terminals, workspaces, tasks, settings, and actions",
            )
          : kind === "quick"
            ? msg("Search for a file to open")
            : msg("Search for a command to run...")
      }
      shouldFilter={false}
      overlayClassName="navigation-scrim"
      contentClassName="navigation-palette"
      commandProps={{ onKeyDownCapture: key }}
    >
      <CommandInput
        wrapperClassName="palette-search"
        iconClassName={kind === "quick" ? "hidden" : "mr-0"}
        leading={kind === "quick" && <File size={16} />}
        trailing={shortcut && <kbd>{formatKeys(shortcut)}</kbd>}
        autoFocus
        placeholder={title}
        aria-label={title}
        aria-activedescendant={
          rows[index] ? "result-" + rows[index].id : undefined
        }
        value={query}
        onValueChange={(v) => {
          select("");
          change(v);
          if (scroll) scroll.scrollTop = 0;
        }}
      />
      {extra}
      <CommandList ref={setScroll} className="palette-results">
        <VirtualizedList
          rows={rows}
          scrollElement={scroll}
          getRowKey={keyOf}
          activeRowKey={rows[index]?.id}
          estimateRowHeightPx={34}
          renderRow={(row) => {
            return (
              <Fragment key={row.id}>
                {row.heading && (
                  <h3 className="palette-heading">{msg(row.heading)}</h3>
                )}
                <button
                  className="palette-result"
                  data-selected={row === rows[index]}
                  role="option"
                  aria-selected={row === rows[index]}
                  id={"result-" + row.id}
                  tabIndex={-1}
                  onPointerMove={() => select(row.id)}
                  onClick={(e) => choose(row, e.shiftKey)}
                >
                  <AgentStateDot status={row.status} />
                  {row.agent ? (
                    <AgentIcon agent={row.agent} className="size-4 shrink-0" />
                  ) : (
                    <Icon
                      name={row.icon || "keyboard"}
                      size={14}
                      className="shrink-0 text-muted-foreground"
                    />
                  )}
                  <span className="result-title truncate">
                    {highlight(row.title, row.ranges, matchText)}
                  </span>
                  {row.detail && (
                    <small
                      className="min-w-0 truncate text-xs text-muted-foreground"
                      dir="auto"
                    >
                      {highlight(row.detail, row.detailRanges, matchText)}
                    </small>
                  )}
                  {row.hint && (
                    <span className="palette-hint">
                      {kind === "commands" ? <kbd>{row.hint}</kbd> : row.hint}
                    </span>
                  )}
                </button>
              </Fragment>
            );
          }}
        />
        {message && (
          <p
            className={"px-3 py-6 text-center text-sm text-muted-foreground" + (pending ? " loading-cue" : "")}
            role="status"
          >
            {message}
          </p>
        )}
      </CommandList>
      <footer data-slot="palette-footer" className="palette-footer">
        {[
          ["↑↓", msg("Navigate")],
          [
            formatKeys(["enter"]),
            kind === "commands" ? msg("Run command") : msg("Open"),
          ],
          ...(kind !== "commands"
            ? [[formatKeys(["shift", "enter"]), msg("Open to the side")]]
            : []),
          ...(jump ? [["Tab", msg("Filter")]] : []),
          ...(kind === "quick" ? [[":42", msg("Go to line")]] : []),
          ["Esc", msg("Close")],
        ].map(([key, label]) => (
          <span key={key}>
            <kbd>{key}</kbd>
            {label}
          </span>
        ))}
      </footer>
    </CommandDialog>
  );
}
