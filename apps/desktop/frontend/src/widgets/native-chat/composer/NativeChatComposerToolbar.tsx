import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Ellipsis } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { cn } from "../../../shared/lib/utils";
import { Button } from "../../../shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { usePickerFocus } from "./picker-focus";

export type NativeChatComposerControl = {
  id: string;
  content: ReactNode;
  priority?: number;
};

const compactLabels =
  "[&_[data-composer-compact-icon]]:hidden data-[compact=true]:[&_[data-composer-compact-icon]]:block data-[compact=true]:[&_[data-composer-label]]:hidden";

export function NativeChatComposerToolbar({ left, right, primary, focusComposer }: {
  left: NativeChatComposerControl[];
  right: NativeChatComposerControl[];
  primary: ReactNode;
  focusComposer: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const [level, setLevel] = useState(0);
  const [open, setOpen] = useState(false);
  const focus = usePickerFocus(focusComposer);
  const controls = [...left, ...right];
  const foldable = controls
    .filter((control) => control.priority !== undefined)
    .sort((a, b) => a.priority! - b.priority!)
    .map((control) => control.id);
  const order = foldable.join(" ");
  const folded = foldable.slice(0, Math.max(0, level - 1));

  useLayoutEffect(() => {
    const node = bar.current;
    if (!node) return;
    const ids = order ? order.split(" ") : [];
    const apply = (next: number) => {
      const hidden = ids.slice(0, Math.max(0, next - 1));
      node.dataset.compact = String(next > 0);
      for (const control of node.querySelectorAll<HTMLElement>("[data-composer-control]"))
        control.hidden = hidden.includes(control.dataset.composerControl!);
      if (more.current) more.current.hidden = !hidden.length;
    };
    const fit = () => {
      if (!node.clientWidth || node.querySelector("[aria-expanded=true]")) return;
      let next = 0;
      for (; next <= ids.length + 1; next++) {
        apply(next);
        if (node.scrollWidth <= node.clientWidth) break;
      }
      setLevel(Math.min(next, ids.length + 1));
    };
    const sizes = new ResizeObserver(fit);
    sizes.observe(node);
    const content = new MutationObserver(fit);
    content.observe(node, { childList: true, characterData: true, subtree: true, attributeFilter: ["aria-expanded"] });
    fit();
    return () => {
      sizes.disconnect();
      content.disconnect();
    };
  }, [order]);

  const place = ({ id, content }: NativeChatComposerControl) => (
    <div key={id} data-composer-control={id} hidden={folded.includes(id)} className="shrink-0 not-[[hidden]]:inline-flex">
      {content}
    </div>
  );
  return (
    <div ref={bar} data-compact={level > 0} className={cn("flex w-full min-w-0 items-center gap-0.5 text-chat-foreground-faint", compactLabels)}>
      {left.map(place)}
      <Popover open={open} onOpenChange={setOpen}>
        <div ref={more} hidden={!folded.length} className="shrink-0">
          <PopoverTrigger asChild>
            <Button ref={focus.triggerRef} type="button" variant="ghost" size="icon-xs" aria-label={msg("More chat controls")}>
              <Ellipsis className="size-4" />
            </Button>
          </PopoverTrigger>
        </div>
        <PopoverContent side="top" align="start" className="flex w-72 flex-col gap-2 p-2" onInteractOutside={focus.onInteractOutside} onCloseAutoFocus={focus.onCloseAutoFocus}>
          {controls.filter(({ id }) => folded.includes(id)).map(({ id, content }) => <div key={id}>{content}</div>)}
        </PopoverContent>
      </Popover>
      <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-1.5">
        {right.map(place)}
        {primary}
      </div>
    </div>
  );
}
