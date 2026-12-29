const TRANSCRIPT = "[data-native-chat-scroll]";

function elementOf(node: Node) {
  return node instanceof Element ? node : node.parentElement;
}

export function initTextSelection() {
  if (typeof Highlight === "undefined" || !("highlights" in CSS)) return;
  const { highlights } = CSS;
  const highlight = new Highlight();
  document.documentElement.classList.add("text-selection");
  document.addEventListener("selectionchange", () => {
    highlight.clear();
    const selection = document.getSelection();
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : undefined;
    if (range && elementOf(range.commonAncestorContainer)?.closest(TRANSCRIPT)) {
      highlight.add(range);
      highlights.set("chat-selection", highlight);
    } else highlights.delete("chat-selection");
  });
}

export function initWebKit() {
  if (CSS.supports("font: -apple-system-body")) initTextSelection();
}
