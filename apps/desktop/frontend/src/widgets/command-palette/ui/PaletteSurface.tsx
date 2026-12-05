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
import {
  File,
  Folder,
  MessageSquare,
  Terminal,
  Command,
  Layers,
} from "lucide-react";
import { commandItemVariants } from "../../../shared/ui/command-list-variants";

import { AgentIcon } from "../../../shared/ui/agent-icon";

export interface PaletteRow {
  id: string;
  title: string;
  detail?: string;
  hint?: string;
  heading?: string;
  icon?: keyof typeof icons;
  status?: string;
  agent?: string;
  keep?: boolean;
  detailRanges?: readonly { start: number; end: number }[];
  ranges?: readonly { start: number; end: number }[];
  run: (split: boolean) => void | Promise<void>;
}
const icons = {
  file: File,
  folder: Folder,
  chat: MessageSquare,
  terminal: Terminal,
  command: Command,
  project: Layers,
};
const keyOf = (row: PaletteRow) => row.id;
function highlight(text: string, ranges: PaletteRow["ranges"]) {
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
  onTab,
  trailing,
}: {
  title: string;
  query: string;
  change: (q: string) => void;
  rows: PaletteRow[];
  close: () => void;
  extra?: ReactNode;
  kind: "jump" | "quick" | "commands";
  message?: string;
  trailing?: ReactNode;
  onTab?: () => void;
}) {
  const jump = kind === "jump";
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
          ? msg("Search chats, terminals, workspaces, tasks, settings, and actions")
          : kind === "quick"
            ? msg("Search for a file to open")
            : msg("Search for a command to run...")
      }
      surface={jump ? "palette" : "default"}
      shouldFilter={false}
      contentClassName={
        jump
          ? "navigation-palette @container/palette top-[min(10%,4rem)] w-[900px] max-w-[96vw] max-h-[min(90vh,calc(100vh-1.5rem))] overflow-hidden"
          : "navigation-palette"
      }
      commandProps={{
        onKeyDownCapture: key,
        className: jump ? "jump-palette-command bg-transparent" : undefined,
      }}
    >
      <CommandInput
        variant={jump ? "palette" : "default"}
        wrapperClassName={
          jump
            ? "ml-3 mr-[calc(12px+var(--palette-scrollbar-gutter,0px))] mt-3"
            : undefined
        }
        className={jump ? "h-12 min-w-0 flex-1" : "!h-9 !py-2"}
        trailing={trailing}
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
      <CommandList
        ref={setScroll}
        variant={jump ? "palette" : "default"}
        className={jump ? "max-h-[min(600px,calc(100vh-14rem))]" : "p-2"}
      >
        <VirtualizedList
          rows={rows}
          scrollElement={scroll}
          getRowKey={keyOf}
          activeRowKey={rows[index]?.id}
          estimateRowHeightPx={jump ? 42 : 28}
          renderRow={(row) => {
            const Icon = icons[row.icon ?? "command"];
            return (
              <Fragment key={row.id}>
                {row.heading && (
                  <h3 className="mx-0.5 px-3 pt-3 pb-1.5 text-xs font-medium text-muted-foreground">
                    {msg(row.heading)}
                  </h3>
                )}
                <button
                  className={
                    jump
                      ? commandItemVariants({
                          shape: "palette-row",
                          selection: "palette",
                        }) + " w-[calc(100%-4px)]"
                      : "flex w-full min-w-0 items-center gap-2 rounded-sm px-3 py-1 text-left text-sm data-[selected=true]:bg-accent"
                  }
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
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span
                    className={
                      jump
                        ? "result-title truncate text-[14px] font-semibold"
                        : "result-title max-w-full shrink-0 truncate"
                    }
                  >
                    {highlight(row.title, row.ranges)}
                  </span>
                  {row.detail && (
                    <small
                      className="min-w-0 truncate text-xs text-muted-foreground"
                      dir="auto"
                    >
                      {highlight(row.detail, row.detailRanges)}
                    </small>
                  )}
                  {row.hint && (
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                      {row.hint}
                    </span>
                  )}
                </button>
              </Fragment>
            );
          }}
        />
        {message && (
          <p
            className="px-3 py-6 text-center text-sm text-muted-foreground"
            role="status"
          >
            {message}
          </p>
        )}
      </CommandList>
      <footer
        data-slot="palette-footer"
        className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 px-3.5 py-2.5 text-[11px] text-muted-foreground/82"
      >
        {[
          ["Enter", "Open"],
          ["Esc", "Close"],
          ["↑↓", "Move"],
          ...(jump ? [["Tab", "Filter"]] : []),
        ].map(([key, label]) => (
          <Fragment key={key}>
            <kbd className="rounded-full border border-border/60 bg-muted/35 px-2 py-0.5 font-sans text-[10px] font-medium text-foreground/85">
              {key}
            </kbd>
            <span>{label}</span>
          </Fragment>
        ))}
      </footer>
    </CommandDialog>
  );
}
