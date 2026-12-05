import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useState } from "react";
import {
  currentLayout,
  apply,
} from "../../../entities/workspace-layout/model/tabs-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";

export function SelectionQuote({ workspaceId }: { workspaceId: string }) {
  const [quote, setQuote] = useState<{
    text: string;
    x: number;
    y: number;
  } | null>(null);
  useEffect(() => {
    function selected(event: MouseEvent) {
      if (
        !(event.target instanceof Element) ||
        event.target.closest("[data-selection-quote]")
      )
        return;
      if (event.target.closest("[data-composer-field], input, textarea, [contenteditable='true']")) {
        setQuote(null);
        return;
      }
      const selection = window.getSelection();
      if (
        !selection?.rangeCount ||
        !selection.toString().trim() ||
        event.target
          .closest("[data-workspace-layout]")
          ?.getAttribute("data-workspace-layout") !== workspaceId
      ) {
        setQuote(null);
        return;
      }
      const bounds = selection.getRangeAt(0).getBoundingClientRect();
      setQuote({
        text: selection.toString(),
        x: Math.min(bounds.right, window.innerWidth - 110),
        y: Math.min(bounds.bottom + 4, window.innerHeight - 32),
      });
    }
    const dismiss = () => setQuote(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setQuote(null);
    };
    document.addEventListener("mouseup", selected);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mouseup", selected);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("keydown", onKey);
    };
  }, [workspaceId]);
  if (!quote) return null;
  const layout = currentLayout(workspaceId);
  const recent =
    layout?.groups.find((g) => g.id === layout.activeGroupId)?.recentTabIds ||
    [];
  const chat =
    recent
      .map((id) => layout?.tabs.find((t) => t.id === id))
      .find((t) => t?.contentType === "agent-session") ||
    layout?.tabs.find((t) => t.contentType === "agent-session");
  if (!chat) return null;
  return (
    <button
      data-selection-quote
      className="btn sm fixed z-20"
      style={{ left: quote.x, top: quote.y }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const store = useThreadsStore.getState();
        const thread = store.threadsById[chat.entityId];
        if (!thread) return;
        const draft = store.getDraft(thread.repo, thread.id);
        store.setDraft(thread.repo, thread.id, {
          ...draft,
          prompt:
            [
              draft.prompt,
              quote.text
                .split("\n")
                .map((line) => "> " + line)
                .join("\n"),
            ]
              .filter(Boolean)
              .join("\n\n") + "\n",
        });
        apply(workspaceId, { type: "focus", group: chat.groupId, id: chat.id });
        setQuote(null);
      }}
    >
      {msg("Add to chat")}
    </button>
  );
}
