import { useLayoutEffect, useRef } from "react";

function revealSelection(list: HTMLElement) {
  const item = list.querySelector<HTMLElement>('[aria-selected="true"]');
  if (!item) return;
  const top = item.offsetTop;
  const bottom = top + item.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

export function ComposerSuggestions({ label, entries, selected, onHighlight }: {
  label: string;
  entries: { label: string; detail: string; select: () => void }[];
  selected: number;
  onHighlight: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const list = ref.current;
    const anchor = list?.offsetParent;
    const pane = list?.closest(".chat-start, [data-native-chat-root]");
    if (!list || !anchor || !pane) return;

    const place = () => {
      const field = anchor.getBoundingClientRect();
      const bounds = pane.getBoundingClientRect();
      const above = field.top - Math.max(0, bounds.top);
      const below = Math.min(window.innerHeight, bounds.bottom) - field.bottom;
      const down = below > above;
      list.dataset.side = down ? "bottom" : "top";
      list.style.maxHeight = `min(15rem, ${Math.max(0, Math.floor((down ? below : above) - 12))}px)`;
      revealSelection(list);
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(anchor);
    observer.observe(pane);
    const body = list.closest(".chat-start-body");
    if (body) observer.observe(body);
    pane.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      pane.removeEventListener("scroll", place);
    };
  }, []);

  useLayoutEffect(() => {
    if (ref.current) revealSelection(ref.current);
  }, [selected, entries.length]);

  return (
    <div
      ref={ref}
      role="listbox"
      aria-label={label}
      className="absolute inset-x-0 z-30 flex flex-col gap-0.5 overflow-y-auto overscroll-contain rounded-md border border-floating-border bg-floating-surface p-1 shadow-floating data-[side=top]:bottom-full data-[side=top]:mb-1 data-[side=bottom]:top-full data-[side=bottom]:mt-1"
    >
      {entries.map((entry, i) => (
        <button
          key={entry.label}
          role="option"
          aria-selected={i === selected}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onMouseMove={() => onHighlight(i)}
          onClick={entry.select}
          className="flex shrink-0 items-center gap-2 rounded-sm px-2 py-1 text-left text-sm aria-selected:bg-accent"
        >
          <span className="truncate font-mono">{entry.label}</span>
          <span className="truncate text-xs text-muted-foreground">{entry.detail}</span>
        </button>
      ))}
    </div>
  );
}
