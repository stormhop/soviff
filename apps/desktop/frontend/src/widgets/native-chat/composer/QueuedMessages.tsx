import { msg } from "../../../shared/i18n/use-translate";
import { formatKeys } from "../../../app/platform";
import { useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  GripVertical,
  PauseCircle,
  Pencil,
  Play,
  RotateCcw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/Hint";
import type { QueuedPrompt } from "../../../entities/harness/model/types";

const MAX_VISIBLE_QUEUED = 6;

function pauseReasonLabel(reason?: string) {
  switch (reason) {
    case "stopped":
      return msg("Paused after stop");
    case "usage_limit":
      return msg("Paused on usage limit");
    case "failed":
      return msg("Paused after error");
    case "restarted":
      return msg("Paused after restart");
    default:
      return msg("Paused");
  }
}

export function QueuedMessages({
  queued,
  paused = false,
  pauseReason,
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
  const [collapsed, setCollapsed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState("");
  const [text, setText] = useState("");
  const [dragOverId, setDragOverId] = useState("");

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

  const waitingCount = queued.filter((q) => q.state !== "returned").length;
  const visibleItems = showAll ? queued : queued.slice(0, MAX_VISIBLE_QUEUED);
  const hiddenCount = queued.length - visibleItems.length;

  return (
    <div
      data-native-chat-queue="true"
      className="mb-1.5 overflow-hidden rounded-lg border border-border bg-muted/50 text-xs text-muted-foreground shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-2.5 py-1">
        <button
          type="button"
          className="flex min-w-0 items-center gap-1.5 text-left font-medium text-chat-foreground hover:text-chat-foreground-strong"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          {paused ? (
            <>
              <PauseCircle className="size-3.5 text-amber-500" />
              <span>{pauseReasonLabel(pauseReason)}</span>
              <span className="text-muted-foreground">({queued.length})</span>
            </>
          ) : (
            <>
              <Clock className="size-3.5" />
              <span>{queued.length === 1 ? msg("Queued") : msg("{{v0}} queued", { v0: queued.length })}</span>
            </>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          {paused && onResume && waitingCount > 0 && (
            <Button size="xs" variant="secondary" onClick={onResume}>
              <Play className="size-3" />{msg("Resume")}</Button>
          )}
          {!running && waitingCount >= 2 && onSendAll && (
            <Button size="xs" variant="ghost" onClick={onSendAll}>
              <Send className="size-3" />{msg("Send all")}</Button>
          )}
          {(paused || queued.length >= 2) && onClearAll && (
            <Button size="xs" variant="ghost" onClick={onClearAll}>
              <Trash2 className="size-3" />{msg("Clear all")}</Button>
          )}
        </div>
      </div>

      {!collapsed && (
        <ul aria-label={msg("Queued messages")} className="divide-y divide-border/40">
          {visibleItems.map((message, index) => {
            const isReturned = message.state === "returned";
            const isHead = index === 0;
            const isDragTarget = dragOverId === message.id;
            return (
              <li
                key={message.id}
                data-queued-message-id={message.id}
                data-native-chat-steer-preview={
                  isHead && steerHeadPreview ? "steer-queued" : undefined
                }
                className={`group/queued relative flex min-w-0 flex-col gap-0.5 px-2.5 py-1.5 outline-none transition-colors ${
                  isHead && steerHeadPreview ? "bg-accent" : ""
                } ${isDragTarget ? "border-t-2 border-t-primary" : ""}`}
                draggable={!editing}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/hunklo-queue", message.id);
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
                  reorder(e.dataTransfer.getData("text/hunklo-queue"), message.id);
                }}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="flex size-4 shrink-0 cursor-grab items-center justify-center text-muted-foreground"
                    aria-hidden="true"
                  >
                    {isReturned ? (
                      <AlertCircle className="size-3.5 text-destructive" />
                    ) : (
                      <GripVertical className="size-3.5 opacity-60 group-hover/queued:opacity-100" />
                    )}
                  </span>

                  {editing === message.id ? (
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
                        className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-0.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                      <Button
                        size="xs"
                        type="button"
                        variant="ghost"
                        onClick={() => setEditing("")}
                      >
                        {msg("Cancel")}
                      </Button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-sm text-foreground"
                      onClick={() => edit(message)}
                    >
                      {message.text}
                    </button>
                  )}

                  {!editing && (
                    <div className="relative flex shrink-0 items-center gap-0.5">
                      <Hint label={msg("Edit queued message")}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={msg("Edit queued message")}
                          className="opacity-0 group-hover/queued:opacity-100 group-focus-within/queued:opacity-100"
                          onClick={() => edit(message)}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                      </Hint>
                      {isReturned && onRetry ? (
                        <Button
                          size="xs"
                          variant="secondary"
                          aria-label={msg("Retry queued message")}
                          onClick={() => onRetry(message.id)}
                        >
                          <RotateCcw className="size-3" />{msg("Retry")}</Button>
                      ) : running && onSteer ? (
                        <Hint label={msg("Steer")} keys={isHead ? "mod,shift,enter" : undefined}>
                          <Button
                            size="xs"
                            variant={isHead ? "queued-head-steer" : "ghost"}
                            aria-label={msg("Steer")}
                            onClick={() => onSteer(message.id)}
                          >{msg("Steer")}{" "}
                            {isHead && (
                              <kbd aria-hidden>{formatKeys(["mod", "enter"])}</kbd>
                            )}
                          </Button>
                        </Hint>
                      ) : !running && onRetry ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={msg("Send now")}
                          onClick={() => onRetry(message.id)}
                        >
                          {msg("Send")}
                        </Button>
                      ) : null}
                      <Hint label={msg("Remove from queue")}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={msg("Remove from queue")}
                          className="opacity-0 group-hover/queued:opacity-100 group-focus-within/queued:opacity-100"
                          onClick={() => onRemove(message.id)}
                        >
                          <X className="size-3.5" />
                        </Button>
                      </Hint>
                    </div>
                  )}
                </div>
                {isReturned && message.returnError && (
                  <div className="pl-5.5 text-[11px] text-destructive">
                    {message.returnError}
                  </div>
                )}
              </li>
            );
          })}
          {hiddenCount > 0 && (
            <li className="px-2.5 py-1">
              <button
                type="button"
                className="text-xs text-chat-foreground-faint hover:text-chat-foreground"
                onClick={() => setShowAll(true)}
              >
                +{hiddenCount}{msg(" more")}</button>
            </li>
          )}
          {showAll && queued.length > MAX_VISIBLE_QUEUED && (
            <li className="px-2.5 py-1">
              <button
                type="button"
                className="text-xs text-chat-foreground-faint hover:text-chat-foreground"
                onClick={() => setShowAll(false)}
              >
                {msg("Show less")}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
