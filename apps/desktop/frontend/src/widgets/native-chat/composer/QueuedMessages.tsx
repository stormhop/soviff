import { msg } from "../../../shared/i18n/use-translate";
import { useId, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  GripVertical,
  ListEnd,
  Pencil,
  Play,
  Send,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/Hint";
import { cn } from "../../../shared/lib/utils";
import type { QueuedPrompt } from "../../../entities/harness/model/types";

const MAX_VISIBLE_QUEUED = 6;
const ROW_REVEAL =
  "opacity-0 group-hover/queued:opacity-100 group-has-[:focus-visible]/queued:opacity-100 [@media(hover:none)]:opacity-100";

export function QueuedMessages({
  queued,
  pauseReason,
  paused = false,
  running = false,
  steerHeadPreview = false,
  onEdit,
  onReorder,
  onRemove,
  onSteer,
  onRetry,
  onResume,
  onClearAll,
  onSendAll,
}: {
  queued: QueuedPrompt[];
  paused?: boolean;
  pauseReason?: string;
  running?: boolean;
  steerHeadPreview?: boolean;
  onEdit: (id: string, text: string) => Promise<boolean>;
  onReorder: (ids: string[]) => void;
  onRemove: (id: string) => void;
  onSteer?: (id: string) => void;
  onRetry?: (id: string) => void;
  onResume?: () => void;
  onClearAll?: () => void;
  onSendAll?: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState("");
  const [text, setText] = useState("");
  const [dragOverId, setDragOverId] = useState("");
  const listId = useId();

  function edit(message: QueuedPrompt) {
    setEditing(message.id);
    setText(message.text);
  }

  function reorder(from: string, target: string) {
    setDragOverId("");
    const ids = queued.map((item) => item.id);
    if (!ids.includes(from) || from === target) return;
    const dest = ids.indexOf(target);
    ids.splice(ids.indexOf(from), 1);
    ids.splice(dest, 0, from);
    onReorder(ids);
  }

  if (!queued.length) return null;

  const waitingCount = queued.filter((q) => q.state !== "returned" && q.state !== "sending").length;
  const visibleItems = showAll ? queued : queued.slice(0, MAX_VISIBLE_QUEUED);
  const hiddenCount = queued.length - visibleItems.length;
  const awaiting = !!paused && pauseReason === "task";
  const state = awaiting ? msg("Waiting for repositories") : paused ? msg("Paused") : msg("Queued");
  const count = msg("{{count}} queued", { count: queued.length, defaultValue_one: "{{count}} queued" });
  const sendAll = !running && waitingCount >= 2 && onSendAll;

  return (
    <div
      data-native-chat-queue="true"
      className="text-xs text-muted-foreground"
    >
      <div className={cn("flex items-center gap-1 px-1.5", sendAll || paused ? "min-h-8 flex-wrap" : "h-8")}>
        <button
          type="button"
          className="group/queue-header flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((v) => !v)}
        >
          <span className="min-w-0 truncate">
            {paused && !expanded ? <span>{state} · </span> : null}
            <span className="font-medium text-foreground group-hover/queue-header:text-accent-foreground">
              {expanded ? state : count}
            </span>
          </span>
          {expanded ? (
            <ChevronUp className="size-3 shrink-0" aria-hidden />
          ) : (
            <ChevronDown className="size-3 shrink-0" aria-hidden />
          )}
        </button>
        {sendAll ? (
          <Button type="button" variant="chat-tool" size="xs" className="shrink-0" onClick={onSendAll}>
            <Send className="size-3" />
            {msg("Send all")}
          </Button>
        ) : null}
        {paused ? (
          <>
            {onClearAll ? (
              <Button type="button" variant="chat-tool" size="xs" onClick={onClearAll}>
                <Trash2 className="size-3" />
                {msg("Clear all")}
              </Button>
            ) : null}
            {onResume && !awaiting && waitingCount > 0 ? (
              <Button type="button" variant="default" size="xs" onClick={onResume}>
                <Play className="size-3" />
                {msg("Resume")}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>

      <ul
        id={listId}
        hidden={!expanded}
        aria-label={msg("Queued messages")}
        className={cn("scrollbar-sleek overflow-y-auto px-1.5 pb-1.5", editing ? "max-h-72" : "max-h-40")}
      >
        {visibleItems.map((message, index) => {
          const isReturned = message.state === "returned";
          const isSending = message.state === "sending";
          const isHead = index === 0;
          const isDragTarget = dragOverId === message.id;
          return (
            <li
              key={message.id}
              data-queued-message-id={message.id}
              data-queued-message-state={message.state}
              data-native-chat-steer-preview={isHead && steerHeadPreview ? "steer-queued" : undefined}
              tabIndex={-1}
              className={cn(
                "group/queued relative px-2.5 py-1.5 outline-none",
                isHead && steerHeadPreview && "bg-accent",
              )}
              draggable={!editing && !isSending}
              onDragStart={(e) => {
                e.dataTransfer.setData("text/soviff-queue", message.id);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverId !== message.id) setDragOverId(message.id);
              }}
              onDragLeave={() => {
                if (dragOverId === message.id) setDragOverId("");
              }}
              onDrop={(e) => {
                e.preventDefault();
                reorder(e.dataTransfer.getData("text/soviff-queue"), message.id);
              }}
            >
              {isDragTarget ? (
                <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-primary" />
              ) : null}
              <div className="flex items-center gap-1">
                <span className="relative flex size-3.5 shrink-0 items-center justify-center">
                  {isReturned ? (
                    <AlertCircle className="size-3.5 text-destructive" aria-hidden />
                  ) : (
                    <>
                      <ListEnd
                        className="size-3.5 text-muted-foreground group-hover/queued:opacity-0 group-has-[:focus-visible]/queued:opacity-0 [@media(hover:none)]:opacity-0"
                        aria-hidden
                      />
                      <span className={cn("absolute inset-0 flex cursor-grab items-center justify-center", ROW_REVEAL)} aria-hidden>
                        <GripVertical className="size-3.5" />
                      </span>
                    </>
                  )}
                </span>

                {editing === message.id && !isSending ? (
                  <form
                    className="flex min-w-0 flex-1 items-center gap-1.5"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await onEdit(message.id, text)) setEditing("");
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={msg("Queued message")}
                      className="min-w-0 flex-1 rounded-md bg-control px-2 py-0.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.stopPropagation();
                          setEditing("");
                        }
                      }}
                    />
                    <Button size="xs" type="submit" disabled={!text.trim()}>{msg("Save")}</Button>
                    <Button size="xs" type="button" variant="ghost" onClick={() => setEditing("")}>
                      {msg("Cancel")}
                    </Button>
                  </form>
                ) : (
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-foreground">{message.text}</p>
                    {isReturned && message.returnError ? (
                      <p className="truncate text-xs text-destructive">{msg(message.returnError)}</p>
                    ) : null}
                  </div>
                )}

                {isSending && <span role="status" className="shrink-0 text-xs text-muted-foreground">{msg("Sending…")}</span>}
                {!editing && !isSending && (
                  <div className="relative flex shrink-0 items-center gap-px @max-[15rem]/composer-field:col-span-full @max-[15rem]/composer-field:justify-end">
                    <div className={cn("flex items-center gap-px transition-opacity motion-reduce:transition-none", ROW_REVEAL)}>
                      <Hint label={msg("Edit message")}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={msg("Edit queued message")}
                          className="min-h-[24px] min-w-[24px]"
                          onClick={() => edit(message)}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                      </Hint>
                      <Hint label={msg("Delete")}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={msg("Remove from queue")}
                          className="min-h-[24px] min-w-[24px]"
                          onClick={() => onRemove(message.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </Hint>
                    </div>
                    {isReturned && onRetry ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="min-h-[24px] min-w-[24px]"
                        aria-label={msg("Retry queued message")}
                        onClick={() => onRetry(message.id)}
                      >
                        <AlertCircle className="size-3 text-destructive" />
                        <span className="@max-[15rem]/composer-field:hidden">{msg("Retry")}</span>
                      </Button>
                    ) : running && onSteer ? (
                      <Hint label={msg("Send now, while the agent keeps working")} keys={isHead ? "mod,shift,enter" : undefined}>
                        <Button
                          size="xs"
                          variant={isHead ? "queued-head-steer" : "ghost"}
                          className="min-h-[24px] min-w-[24px]"
                          aria-label={msg("Steer")}
                          data-queued-message-send
                          onClick={() => onSteer(message.id)}
                        >
                          <CornerDownRight className="size-3" />
                          <span className="@max-[15rem]/composer-field:hidden">{msg("Steer")}</span>
                        </Button>
                      </Hint>
                    ) : !running && onRetry ? (
                      <Hint label={msg("Send this message now")}>
                        <Button
                          size="xs"
                          variant="ghost"
                          className="min-h-[24px] min-w-[24px]"
                          aria-label={msg("Send now")}
                          data-queued-message-send
                          onClick={() => onRetry(message.id)}
                        >
                          <Send className="size-3" />
                          <span className="@max-[15rem]/composer-field:hidden">{msg("Send")}</span>
                        </Button>
                      </Hint>
                    ) : null}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {expanded && (hiddenCount > 0 || (showAll && queued.length > MAX_VISIBLE_QUEUED)) ? (
        <button
          type="button"
          aria-controls={listId}
          aria-expanded={showAll}
          className="mx-1 mb-1 shrink-0 rounded-md px-1.5 py-1 text-left text-xs font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:outline-[1.5px] focus-visible:outline-foreground/45"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? msg("Show less") : msg("+{{value0}} more", { value0: hiddenCount })}
        </button>
      ) : null}
    </div>
  );
}
