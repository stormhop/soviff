import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useState } from "react";
import { chatForSelection, type Tab } from "../../../entities/workspace-layout/model/layout";
import {
  currentLayout,
  apply,
} from "../../../entities/workspace-layout/model/tabs-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";

export function SelectionQuote({ workspaceId }: { workspaceId: string }) {
  const [quote, setQuote] = useState<{
    chat: Tab;
    fromChat: boolean;
    text: string;
    bounds: DOMRect;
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
      const anchor = selection?.anchorNode;
      const source = anchor instanceof Element ? anchor : anchor?.parentElement;
      const workspace = event.target.closest<HTMLElement>("[data-workspace-layout]");
      if (
        !selection?.rangeCount ||
        !selection.toString().trim() ||
        !source ||
        workspace?.dataset.workspaceLayout !== workspaceId ||
        !workspace.contains(source)
      ) {
        setQuote(null);
        return;
      }
      const threadId = source.closest<HTMLElement>("[data-chat-thread]")?.dataset.chatThread;
      const group = source.closest<HTMLElement>("[data-tab-pane]")?.dataset.tabPane;
      const chat = chatForSelection(currentLayout(workspaceId), group, threadId);
      if (!chat) {
        setQuote(null);
        return;
      }
      setQuote({
        chat,
        fromChat: threadId !== undefined,
        text: selection.toString(),
        bounds: selection.getRangeAt(0).getBoundingClientRect(),
      });
    }
    document.addEventListener("mouseup", selected);
    return () => document.removeEventListener("mouseup", selected);
  }, [workspaceId]);
  useEffect(() => {
    if (!quote) return;
    const dismiss = () => setQuote(null);
    const onScroll = () => {
      const selection = window.getSelection();
      const bounds = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
      if (bounds?.right !== quote.bounds.right || bounds.bottom !== quote.bounds.bottom) dismiss();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("keydown", onKey);
    };
  }, [quote]);
  if (!quote) return null;
  const { chat } = quote;
  return (
    <button
      data-selection-quote
      className="btn sm fixed z-20"
      style={{
        left: Math.min(quote.bounds.right, window.innerWidth - 110),
        top: Math.min(quote.bounds.bottom + 4, window.innerHeight - 32),
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        setQuote(null);
        const layout = currentLayout(workspaceId);
        if (chatForSelection(layout, chat.groupId, chat.entityId)?.id !== chat.id) return;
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
        if (!quote.fromChat) apply(workspaceId, { type: "focus", group: chat.groupId, id: chat.id });
      }}
    >
      {msg("Add to chat")}
    </button>
  );
}
