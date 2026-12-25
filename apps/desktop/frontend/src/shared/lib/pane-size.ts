export function trackWidthSteps(node: HTMLElement | null, steps: readonly number[]) {
  if (!node || typeof ResizeObserver === "undefined") return;
  const update = () => {
    const width = node.clientWidth;
    if (!width) return;
    const next = steps.filter((step) => width < step).join(" ");
    if (node.dataset.narrow !== next) node.dataset.narrow = next;
  };
  update();
  const observer = new ResizeObserver(update);
  observer.observe(node);
  return () => observer.disconnect();
}

const TRANSCRIPT_STEPS = [380, 260, 240, 160];

export function trackTranscriptWidth(node: HTMLElement | null) {
  return trackWidthSteps(node, TRANSCRIPT_STEPS);
}

export function trackChatHeight(node: HTMLElement | null) {
  const root = node?.closest<HTMLElement>("[data-native-chat-root]");
  if (!node || !root || typeof ResizeObserver === "undefined") return;
  let height = 0;
  const update = () => {
    if (!root.clientHeight || root.clientHeight === height) return;
    height = root.clientHeight;
    node.style.setProperty("--chat-height", `${height}px`);
  };
  update();
  const observer = new ResizeObserver(update);
  observer.observe(root);
  return () => observer.disconnect();
}
