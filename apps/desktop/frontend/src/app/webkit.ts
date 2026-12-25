const TRANSCRIPT = "[data-native-chat-scroll]";

function elementOf(node: Node) {
  return node instanceof Element ? node : node.parentElement;
}

export function initTextSelection() {
  if (typeof Highlight === "undefined" || !("highlights" in CSS)) return;
  const highlight = new Highlight();
  CSS.highlights.set("chat-selection", highlight);
  document.documentElement.classList.add("text-selection");
  document.addEventListener("selectionchange", () => {
    highlight.clear();
    const selection = document.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (elementOf(range.commonAncestorContainer)?.closest(TRANSCRIPT)) highlight.add(range);
  });
}

export function initWebKit() {
  if (CSS.supports("font: -apple-system-body")) initTextSelection();
}
