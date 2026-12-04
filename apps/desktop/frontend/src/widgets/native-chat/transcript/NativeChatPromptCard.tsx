import { useEffect, useRef, useState } from "react";
import { Shield } from "lucide-react";
import type { Approval } from "../../../entities/session/model/types";
import { Button } from "../../../shared/ui/button";
import { NativeChatCardFrame } from "./NativeChatCardFrame";
import { NativeChatQuestionOption } from "./NativeChatQuestionOption";
import { NativeChatQuestionConfirmButton } from "./NativeChatQuestionConfirmButton";

export function NativeChatPromptCard({ approval, focused, respond }: {
  approval: Approval;
  focused: boolean;
  respond: (id: string, decision: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const options = approval.options || [];
  const answer = selected === null ? custom.trim() : options[selected];
  const question = approval.kind === "question";
  async function send(decision: string) {
    if (submitting.current) return;
    submitting.current = true;
    setSending(true);
    try {
      await respond(approval.id, decision);
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }
  useEffect(() => {
    if (!focused) return;
    function handle(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey ||
        document.querySelector('[role=dialog], [role=alertdialog], [data-state=open][role=menu]') ||
        target.closest('input, textarea, [contenteditable=true]')) return;
      if (question && /^[1-9]$/.test(e.key) && options[Number(e.key) - 1]) {
        e.preventDefault();
        setSelected(Number(e.key) - 1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        void send("deny");
      } else if (e.key === "Enter" && !target.closest("button") && (!question || answer)) {
        e.preventDefault();
        void send(question ? "answer:" + answer : "allow");
      }
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  return <section role="region" aria-label={question ? "Agent question" : "Approval request"} aria-busy={sending}
    className="native-chat-composer-gutter [--composer-atomic-width:calc(var(--spacing)*10)] flex max-h-[50%] min-h-0 shrink-0 flex-col bg-chat-pane">
    <div className="scrollbar-sleek relative mx-auto min-h-0 w-full max-w-(--chat-content-max-width) overflow-y-auto rounded-xl">
      {question ? <div className="native-chat-question-card-surface relative flex min-h-0 flex-col rounded-xl border border-primary/28 bg-chat-canvas bg-[linear-gradient(var(--color-chat-composer-surface),var(--color-chat-composer-surface))] shadow-sm">
        <div className="px-3.5 pt-3.5 text-sm font-semibold">{approval.summary}</div>
        <div className="flex flex-col gap-1.5 px-3.5 pt-2.5 pb-1">
          {options.map((option, i) => <NativeChatQuestionOption key={i} badge={String(i + 1)}
            label={option} selected={selected === i} disabled={sending}
            onSelect={() => setSelected(i)} onEnter={() => selected === i ? void send("answer:" + option) : setSelected(i)} />)}
        </div>
        <div className="relative flex shrink-0 items-center gap-2 px-3.5 pt-3 pb-3.5">
          <input aria-label="Your answer" placeholder="Type your own answer…" className="min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-sm"
            value={custom} disabled={sending} onFocus={() => setSelected(null)} onChange={e => setCustom(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && answer && !e.nativeEvent.isComposing) { e.preventDefault(); void send("answer:" + answer); } }} />
          <NativeChatQuestionConfirmButton label="Submit" answered={!!answer} disabled={!answer || sending}
            enterHint={!!answer} onConfirm={() => void send("answer:" + answer)} />
        </div>
      </div> : <NativeChatCardFrame avatar={<Shield className="size-4" />} heading="Approval needed" title={approval.summary}
        footer={<div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={sending} onClick={() => void send("allow")}>Allow ↵</Button>
          <Button size="sm" variant="outline" disabled={sending} onClick={() => void send("always")}>Always allow</Button>
          <Button size="sm" variant="ghost" disabled={sending} onClick={() => void send("deny")}>Deny Esc</Button>
        </div>}>
        <pre className="whitespace-pre-wrap break-words font-mono text-xs">{approval.command || approval.paths?.join("\n")}</pre>
      </NativeChatCardFrame>}
    </div>
  </section>;
}
