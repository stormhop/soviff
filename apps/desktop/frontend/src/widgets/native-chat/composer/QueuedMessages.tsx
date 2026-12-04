import { formatKeys } from "../../../app/platform";
import { useState } from "react";
import { Clock, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/Hint";
import type { QueuedPrompt } from "../../../entities/harness/model/types";

export function QueuedMessages({ queued, onEdit, onReorder, onRemove, onSteer }: {
  queued: QueuedPrompt[];
  onEdit: (id: string, text: string) => Promise<boolean>;
  onReorder: (ids: string[]) => void;
  onRemove: (id: string) => void;
  onSteer?: (id: string) => void;
}) {
  const [editing, setEditing] = useState("");
  const [text, setText] = useState("");
  function edit(message: QueuedPrompt) {
    setEditing(message.id);
    setText(message.text);
  }
  function reorder(from: string, target: string) {
    const ids = queued.map(item => item.id);
    if (!ids.includes(from) || from === target) return;
    const dest = ids.indexOf(target);
    ids.splice(ids.indexOf(from), 1);
    ids.splice(dest, 0, from);
    onReorder(ids);
  }
  if (!queued.length) return null;
  return <ul aria-label="Queued messages" className="mb-1.5 rounded-lg border border-border bg-muted/50 text-xs text-muted-foreground shadow-xs">
    {queued.map((message, index) => <li key={message.id} data-queued-message-id={message.id}
      className="group/queued relative flex min-w-0 items-center gap-1 px-2.5 py-1.5 outline-none"
      draggable={!editing} onDragStart={e => e.dataTransfer.setData("text/hunklo-queue", message.id)}
      onDragOver={e => e.preventDefault()} onDrop={e => {
        e.preventDefault();
        reorder(e.dataTransfer.getData("text/hunklo-queue"), message.id);
      }}>
      <Clock className="size-3.5 shrink-0"/><span>Queued</span>
      {editing === message.id ? <form className="flex min-w-0 flex-1 items-center gap-1"
        onSubmit={async e => { e.preventDefault(); if (await onEdit(message.id, text)) setEditing(""); }}>
        <input autoFocus aria-label="Queued message" className="min-w-0 flex-1" value={text}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setEditing(""); }}/>
        <Button size="xs" type="submit" disabled={!text.trim()}>Save</Button>
      </form> : <button type="button" className="min-w-0 flex-1 truncate text-left text-sm text-foreground" onClick={() => edit(message)}>
        {message.text}
      </button>}
      <div className="relative flex shrink-0 items-center gap-px">
        {!editing && <Hint label="Edit queued message"><Button variant="ghost" size="icon-xs" aria-label="Edit queued message"
          className="opacity-0 group-hover/queued:opacity-100 group-focus-within/queued:opacity-100" onClick={() => edit(message)}><Pencil className="size-3.5"/></Button></Hint>}
        {onSteer && <Hint label="Steer" keys={index === 0 ? "mod,enter" : undefined}><Button size="xs" variant={index === 0 ? "queued-head-steer" : "ghost"} aria-label="Steer" onClick={() => onSteer(message.id)}>Steer {index === 0 && <kbd aria-hidden>{formatKeys(["mod", "enter"])}</kbd>}</Button></Hint>}
        <Hint label="Remove from queue"><Button variant="ghost" size="icon-xs" aria-label="Remove from queue"
          className="opacity-0 group-hover/queued:opacity-100 group-focus-within/queued:opacity-100" onClick={() => onRemove(message.id)}><X className="size-3.5"/></Button></Hint>
      </div>
    </li>)}
  </ul>;
}
