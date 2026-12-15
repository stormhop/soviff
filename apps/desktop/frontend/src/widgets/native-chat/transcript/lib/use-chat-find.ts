import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { loadEarlierChat } from "../../../../entities/session/model/threads-store";
import { api } from "../../../../shared/api/client";
import { searchChatRows, type ChatMatch, type ChatRow } from "./chat-rows";

export function useChatFind(
  viewport: RefObject<HTMLElement | null>,
  threadId: string,
  rows: ChatRow[],
  running: boolean,
  initialQuery = "",
) {
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<{ query: string; matches: ChatMatch[]; failed?: boolean }>();
  const needle = open ? query.trim() : "";

  const close = useCallback(() => {
    const pane = viewport.current?.closest("[data-chat-thread]");
    const hadFocus = document.activeElement === document.body ||
      document.activeElement?.closest("[data-native-chat-find-bar]");
    setOpen(false);
    const last = previous.current;
    previous.current = null;
    if (!hadFocus || !pane) return;
    const target = last && pane.contains(last) && !last.closest("[hidden],[inert]") && !last.matches(":disabled")
      ? last : pane.querySelector<HTMLElement>("[data-native-chat-prompt-editor]") ?? viewport.current;
    target?.focus({ preventScroll: true });
  }, [viewport]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const shortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f";
      const escape = event.key === "Escape" && input.current;
      if ((!shortcut && !escape) || event.defaultPrevented || event.isComposing || !viewport.current?.clientHeight) return;
      const pane = viewport.current.closest("[data-chat-thread]");
      const active = document.activeElement;
      if (!pane || pane.closest("[hidden],[inert]")) return;
      if (active === document.body) {
        if (pane.closest("[data-tab-pane]")?.querySelector('.workspace-tab-bar[data-focused="false"]')) return;
      } else if (!pane.contains(active)) return;
      if (escape && active?.closest('[role="dialog"], [role="menu"], [aria-expanded="true"][role="combobox"]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (escape) {
        close();
      } else if (input.current) {
        if (!active?.closest("[data-native-chat-find-bar]") && active instanceof HTMLElement) previous.current = active;
        input.current.focus({ preventScroll: true });
        input.current.select();
      } else {
        previous.current = active instanceof HTMLElement ? active : null;
        setOpen(true);
      }
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [viewport, close]);

  useLayoutEffect(() => {
    if (open) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    }
  }, [open]);

  useEffect(() => {
    if (!needle || !threadId) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void api<ChatMatch[]>("chat/find", { id: threadId, query: needle, includeCounts: true }, abort.signal)
        .then((matches) => {
          if (!abort.signal.aborted) setResult({ query: needle, matches });
        })
        .catch(() => {
          if (!abort.signal.aborted) setResult({ query: needle, matches: [], failed: true });
        });
    }, 100);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [threadId, needle, rows.at(-1)?.key, running]);

  const { count, selected, missing } = useMemo(() => {
    const matches = result?.query === needle ? result.matches : [];
    const local = searchChatRows(rows, needle, matches, index);
    const total = matches.reduce((n, hit) => n + hit.count, 0);
    if (!total || local.count >= total) return { ...local, missing: undefined };
    let position = index % total;
    for (const hit of matches) {
      if (position >= hit.count) {
        position -= hit.count;
        continue;
      }
      const row = rows.find(row => row.key === hit.id || row.sources?.includes(hit.id));
      if (!row) return { count: total, selected: undefined, missing: hit.id };
      if (row.sources) {
        for (const source of row.sources) {
          if (source === hit.id) break;
          position += matches.find(m => m.id === source)?.count ?? 0;
        }
      }
      return { count: total, selected: { key: row.key, groupId: row.groupId, occurrence: position }, missing: undefined };
    }
    return { ...local, missing: undefined };
  }, [rows, needle, result, index]);

  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    void loadEarlierChat(threadId, missing, controller.signal).catch(() => {
      if (!controller.signal.aborted) setResult({ query: needle, matches: [], failed: true });
    });
    return () => controller.abort();
  }, [missing, threadId, needle]);

  return {
    input, open, close, query, needle, count, selected,
    settled: !needle || result?.query === needle,
    failed: !!needle && result?.query === needle && result.failed,
    position: count ? index % count + 1 : 0,
    change(value: string) {
      setQuery(value);
      setIndex(0);
    },
    step(direction: number) {
      if (count) setIndex((current) => (current + direction + count) % count);
    },
  };
}

export function chatMatchRange(row: Element, needle: string, occurrence: number): Range | undefined {
  if (!needle) return;
  const query = needle.toLowerCase();
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let group: Element | null = null;
  let content = "";
  let segments: { node: Text; start: number }[] = [];
  function match() {
    if (!segments.length) return;
    const lower = content.toLowerCase();
    for (let i = lower.indexOf(query); i >= 0; i = lower.indexOf(query, i + query.length)) {
      if (occurrence-- > 0) continue;
      const end = i + query.length;
      const first = segments.find((s) => s.start + s.node.length > i);
      const last = segments.find((s) => s.start + s.node.length >= end);
      if (!first || !last) return;
      const range = new Range();
      range.setStart(first.node, i - first.start);
      range.setEnd(last.node, end - last.start);
      return range;
    }
  }
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement;
    if (!parent || !node.length || parent.closest(
      '[aria-hidden="true"], [inert], .native-chat-row-actions, .sr-only, [data-native-chat-tool-run-state], .native-chat-fold-toggle, [data-native-chat-preview], [data-chat-find-skip]',
    )) continue;
    const next = parent.closest("p, pre, li, th, td, h1, h2, h3, h4, h5, h6, .attach-chip, div");
    if (group !== next) {
      const hit = match();
      if (hit) return hit;
      group = next;
      content = "";
      segments = [];
    }
    segments.push({ node, start: content.length });
    content += node.data;
  }
  return match();
}
