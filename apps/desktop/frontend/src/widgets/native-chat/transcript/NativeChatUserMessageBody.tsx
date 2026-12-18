import { ChevronDown, ChevronUp } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";

export function NativeChatUserMessageBody({
  text,
  open,
  searching,
  onToggle,
  onRefold,
}: {
  text: string;
  open: boolean;
  searching: boolean;
  onToggle: () => void;
  onRefold: () => void;
}) {
  const id = useId();
  const label = open ? msg("Show less") : msg("Show full message");
  const ToggleIcon = open ? ChevronUp : ChevronDown;
  const content = useRef<HTMLDivElement>(null);
  const refold = useRef(false);
  const [overflow, setOverflow] = useState(false);
  const long = text.length > 600 || text.split("\n", 9).length > 8;
  const clipped = long && !open && !searching;

  useLayoutEffect(() => {
    const node = content.current;
    if (!node || !clipped) return;
    const measure = () => setOverflow(node.scrollHeight > node.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, clipped]);

  useLayoutEffect(() => {
    if (!refold.current || !clipped) return;
    refold.current = false;
    const row = content.current?.closest("[data-native-chat-user-message]");
    const viewport = row?.closest("[data-native-chat-scroll]");
    if (row && viewport && row.getBoundingClientRect().top < viewport.getBoundingClientRect().top)
      onRefold();
  }, [clipped, onRefold]);

  if (!text) return null;
  return (
    <>
      <div
        id={id}
        ref={content}
        className="-mx-3.5 whitespace-pre-wrap px-3.5"
        data-native-chat-user-message-folded={clipped || undefined}
        data-overflow={(clipped && overflow) || undefined}
      >
        {text}
      </div>
      {long && !searching && (open || overflow) && (
        <div className="-mr-1.5 -mb-1 mt-1 flex select-none justify-end">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={label}
            aria-expanded={open}
            aria-controls={id}
            className="native-chat-fold-toggle"
            onClick={() => {
              refold.current = open;
              onToggle();
            }}
          >
            <span className="fold-label">{label}</span>
            <span className="fold-compact">{open ? msg("Collapse") : msg("Expand")}</span>
            <ToggleIcon aria-hidden className="fold-icon size-3.5" />
          </Button>
        </div>
      )}
    </>
  );
}
