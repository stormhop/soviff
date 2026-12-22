import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Copy, Trash2, X } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { copyText } from "../../../shared/lib/clipboard";
import { ImeTextarea } from "../../../shared/lib/ime";
import { cn } from "../../../shared/lib/utils";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { formatMediaTime, isBox, markColor, markFromDrag, notesText, sameFrame, type MediaNote } from "./notes";

type Mark = Pick<MediaNote, "x" | "y" | "width" | "height">;

const percent = (value: number) => value * 100 + "%";

function MarkShape({ mark, number, active, onSelect }: { mark: Mark; number?: number; active?: boolean; onSelect?: () => void }) {
  const box = isBox(mark);
  return <>
    {box && <span aria-hidden className="pointer-events-none absolute rounded-sm border-2"
      style={{ left: percent(mark.x), top: percent(mark.y), width: percent(mark.width), height: percent(mark.height), borderColor: markColor }} />}
    {number !== undefined && <button type="button" data-note-mark={number} aria-label={msg("Note {{number}}", { number })}
      className={cn("absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-on-scrim text-2xs font-semibold text-on-scrim",
        active && "ring-2 ring-on-scrim")}
      style={{ left: percent(mark.x), top: percent(mark.y), background: markColor }}
      onPointerDown={event => event.stopPropagation()}
      onClick={onSelect}>{number}</button>}
  </>;
}

export function NotesOverlay({ notes, time, annotating, selected, onSelect, onAdd, onStart }: {
  notes: MediaNote[];
  time?: number;
  annotating: boolean;
  selected?: string;
  onSelect: (id: string) => void;
  onAdd: (mark: Mark) => void;
  onStart?: () => void;
}) {
  const [draft, setDraft] = useState<Mark>();
  const origin = useRef<{ x: number; y: number } | null>(null);
  const position = (event: PointerEvent<HTMLElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { point: { x: event.clientX - bounds.left, y: event.clientY - bounds.top }, size: bounds };
  };
  return <div data-notes-overlay
    className={cn("absolute inset-0 touch-none", annotating ? "cursor-crosshair focus-visible:outline-2 focus-visible:outline-ring" : "pointer-events-none")}
    role={annotating ? "button" : undefined}
    tabIndex={annotating ? 0 : undefined}
    aria-label={annotating ? msg("Click to pin a spot or drag to box an area. Press Enter to pin the center.") : undefined}
    onClick={event => event.stopPropagation()}
    onDoubleClick={event => event.stopPropagation()}
    onKeyDown={event => {
      if (event.key !== "Enter" || event.target !== event.currentTarget) return;
      event.preventDefault();
      onStart?.();
      onAdd({ x: 0.5, y: 0.5, width: 0, height: 0 });
    }}
    onPointerDown={event => {
      event.stopPropagation();
      if (!annotating || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      onStart?.();
      origin.current = position(event).point;
    }}
    onPointerMove={event => {
      if (!origin.current) return;
      const { point, size } = position(event);
      setDraft(markFromDrag(origin.current, point, size));
    }}
    onPointerUp={event => {
      const start = origin.current;
      origin.current = null;
      setDraft(undefined);
      if (!start) return;
      const { point, size } = position(event);
      onAdd(markFromDrag(start, point, size));
    }}
    onPointerCancel={() => { origin.current = null; setDraft(undefined); }}>
    {notes.map((note, index) => (note.time === undefined || sameFrame(note.time, time)) &&
      <MarkShape key={note.id} mark={note} number={index + 1} active={note.id === selected} onSelect={() => onSelect(note.id)} />)}
    {draft && <MarkShape mark={draft} />}
  </div>;
}

export function NotesPanel({ name, notes, selected, onSelect, onChange, onRemove, onDiscard }: {
  name: string;
  notes: MediaNote[];
  selected?: string;
  onSelect: (id?: string) => void;
  onChange: (id: string, text: string) => void;
  onRemove: (id: string) => void;
  onDiscard: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [selected]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const written = notes.filter(note => note.text.trim());
  function finish(note: MediaNote) {
    if (!note.text.trim()) onRemove(note.id);
    onSelect(undefined);
  }
  return (
    <section aria-label={msg("Notes")} data-notes-panel
      className="flex w-72 shrink-0 select-text flex-col rounded-lg border border-floating-border bg-popover text-popover-foreground shadow-floating max-md:h-52 max-md:w-full">
      <h2 className="border-b border-border px-3 py-2 text-ui font-medium">{msg("Notes")}</h2>
      <ol className="scrollbar-sleek min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {!notes.length && <li className="px-1 py-2 text-xs text-muted-foreground">
          {msg("Click to pin a spot, drag to box an area.")}
        </li>}
        {notes.map((note, index) => {
          const number = index + 1;
          const editing = note.id === selected;
          return <li key={note.id} className={cn("group flex items-start gap-2 rounded-md p-1.5 text-xs", editing && "bg-muted")}>
            <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-2xs font-semibold text-on-scrim" style={{ background: markColor }}>{number}</span>
            <div className="min-w-0 flex-1">
              {note.time !== undefined && <div className="tabular-nums text-muted-foreground">{formatMediaTime(note.time, true)}</div>}
              {editing ? (
                <ImeTextarea ref={field} rows={3} value={note.text}
                  aria-label={msg("Note {{number}}", { number })} placeholder={msg("Add a note")}
                  className="w-full resize-none rounded-md border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring"
                  onChange={event => onChange(note.id, event.target.value)}
                  onKeyDown={event => {
                    event.stopPropagation();
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
                      event.preventDefault();
                      finish(note);
                    }
                  }} />
              ) : (
                <button type="button" className="block w-full whitespace-pre-wrap break-words text-left" aria-label={msg("Edit note {{number}}", { number })} onClick={() => onSelect(note.id)}>
                  {note.text || msg("Add a note")}
                </button>
              )}
            </div>
            <Hint label={msg("Remove note {{number}}", { number })}>
              <button type="button" className="grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground hover:text-foreground"
                aria-label={msg("Remove note {{number}}", { number })} onClick={() => onRemove(note.id)}><X size={12} /></button>
            </Hint>
          </li>;
        })}
      </ol>
      <footer className="space-y-2 border-t border-border p-2">
        <p className="px-1 text-2xs text-muted-foreground">{msg("Notes go to your draft when you close. Nothing is sent.")}</p>
        <div className="flex flex-wrap gap-1">
          <Button type="button" variant="ghost" size="xs" disabled={!written.length}
            onClick={() => void copyText(notesText(name, written, false)).then(() => setCopied(true)).catch(() => undefined)}>
            <Copy />{copied ? msg("Copied") : msg("Copy notes")}
          </Button>
          <Button type="button" variant="ghost" size="xs" disabled={!notes.length} onClick={onDiscard}>
            <Trash2 />{msg("Discard notes")}
          </Button>
        </div>
      </footer>
    </section>
  );
}
