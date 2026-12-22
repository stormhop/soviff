import { useEffect, useRef, useState, type RefObject } from "react";
import type { ChainedCommands, Editor } from "@tiptap/react";
import { isInTable, selectionCell } from "@tiptap/pm/tables";
import {
  BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart,
  Columns3, Rows3, Trash2, type LucideIcon,
} from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { ToolButton } from "./RichToolbar";

type Place = { left: number; top: number; header: boolean; rows: number; columns: number };
type Command = { label: string; icon: LucideIcon; run: (chain: ChainedCommands, place: Place) => ChainedCommands; body?: boolean };

const commands: Command[] = [
  { label: "Insert row above", icon: BetweenHorizontalEnd, run: (chain) => chain.addRowBefore(), body: true },
  { label: "Insert row below", icon: BetweenHorizontalStart, run: (chain) => chain.addRowAfter() },
  { label: "Insert column left", icon: BetweenVerticalEnd, run: (chain) => chain.addColumnBefore() },
  { label: "Insert column right", icon: BetweenVerticalStart, run: (chain) => chain.addColumnAfter() },
  { label: "Delete row", icon: Rows3, run: (chain) => chain.deleteRow(), body: true },
  { label: "Delete column", icon: Columns3, run: (chain, place) => (place.columns > 1 ? chain.deleteColumn() : chain.deleteTable()) },
  { label: "Delete table", icon: Trash2, run: (chain) => chain.deleteTable() },
];
const height = 34;

function locate(editor: Editor, scroll: HTMLElement): Place | null {
  if (!editor.isEditable || !isInTable(editor.state)) return null;
  const cell = editor.view.nodeDOM(selectionCell(editor.state).pos);
  const table = cell instanceof HTMLElement ? cell.closest("table") : null;
  if (!table) return null;
  const box = table.getBoundingClientRect();
  const frame = scroll.getBoundingClientRect();
  const above = box.top - frame.top - height;
  return {
    left: Math.max(0, box.left - frame.left) + scroll.scrollLeft,
    top: (above >= 0 ? above : box.bottom - frame.top + 4) + scroll.scrollTop,
    header: editor.isActive("tableHeader"),
    rows: table.rows.length,
    columns: table.rows[0]?.cells.length ?? 0,
  };
}

export function TableBar({ editor, scroll }: { editor: Editor; scroll: RefObject<HTMLDivElement | null> }) {
  const bar = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  useEffect(() => {
    const host = scroll.current;
    if (!host) return;
    const update = () => setPlace(editor.isFocused || bar.current?.contains(document.activeElement) ? locate(editor, host) : null);
    const blur = ({ event }: { event: FocusEvent }) => {
      if (!(event.relatedTarget instanceof Node && bar.current?.contains(event.relatedTarget))) setPlace(null);
    };
    const resize = new ResizeObserver(update);
    resize.observe(host);
    resize.observe(editor.view.dom);
    editor.on("transaction", update);
    editor.on("focus", update);
    editor.on("blur", blur);
    host.addEventListener("scroll", update, { passive: true });
    return () => {
      resize.disconnect();
      editor.off("transaction", update);
      editor.off("focus", update);
      editor.off("blur", blur);
      host.removeEventListener("scroll", update);
    };
  }, [editor, scroll]);
  if (!place) return null;
  return (
    <div ref={bar} className="rich-table-bar" role="toolbar" aria-label={msg("Table actions")} style={{ left: place.left, top: place.top }}>
      {commands.map(({ label, icon: Icon, run, body }) => (
        <ToolButton key={label} label={label} disabled={body && place.header} onClick={() => run(editor.chain().focus(), place).run()}>
          <Icon size={14} />
        </ToolButton>
      ))}
    </div>
  );
}
