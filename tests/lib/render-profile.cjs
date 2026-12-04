function installRenderProfile() {
  const sources = [];
  window.EventSource = class extends window.EventSource {
    constructor(...args) {
      super(...args);
      sources.push(this);
    }
  };
  let root;
  let counters;
  const visit = (n, fn) => {
    if (!n) return;
    fn(n);
    visit(n.child, fn);
    visit(n.sibling, fn);
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    inject: () => 1,
    onCommitFiberUnmount() {},
    onCommitFiberRoot(_id, next) {
      root = next;
      if (!counters) return;
      visit(root.current, (fiber) => {
        for (const entry of Object.values(counters)) {
          if (fiber === entry.fiber.alternate && fiber.flags & 1) entry.count++;
          if (fiber === entry.fiber.alternate) entry.fiber = fiber;
        }
      });
    },
  };
  window.profileDeltas = async (item, threadId) => {
    const selectors = {
      composer: "[data-native-chat-prompt-editor]",
      sidebar: '[aria-label="Workspace sidebar"]',
      header: '[aria-label="Toggle sidebar"]',
      timeline: "[data-native-chat-scroll]",
      firstMessage: '[data-native-chat-message-author="agent"] .native-chat-markdown',
      streamed: '[data-native-chat-message-author="agent"] .native-chat-markdown',
    };
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    counters = {};
    for (const [name, selector] of Object.entries(selectors)) {
      const element =
        name === "streamed"
          ? [...document.querySelectorAll(selector)].at(-1)
          : document.querySelector(selector);
      let found;
      for (let target = element; target && !found; target = target.parentElement) {
        visit(root.current, n => { if (n.stateNode === target) found = n; });
      }
      if (!found) throw Error("Profile target missing: " + name);

      while (found && ![0, 1, 14, 15].includes(found.tag)) found = found.return;
      if (!found) throw Error("Profile owner missing: " + name);
      counters[name] = { fiber: found, count: 0 };
    }
    const source = sources.findLast((es) => es.readyState === EventSource.OPEN);
    if (!source) throw Error("No live event stream");
    for (let i = 0; i < 100; i++) {
      source.dispatchEvent(
        new MessageEvent("item.delta", {
          data: JSON.stringify({
            seq: 0,
            type: "item.delta",
            threadId,
            itemId: item.id,
            data: { delta: "." },
          }),
        }),
      );
      await Promise.resolve();
    }
    const rendered = document.querySelector('[data-native-chat-message-id="' + item.id + '"]');
    const deadline = performance.now() + 3000;
    while (!rendered.textContent.includes(".".repeat(100))) {
      if (performance.now() > deadline) throw Error("The transcript did not render all 100 deltas");
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    const result = Object.fromEntries(Object.entries(counters).map(([name, entry]) => [name, entry.count]));
    counters = null;
    return result;
  };
}
module.exports = { installRenderProfile };
