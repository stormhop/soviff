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
      composer: ".composer-dock",
      sidebar: ".side-foot",
      header: ".diff-toggle",
      timeline: ".timeline",
      firstMessage: ".msg-assistant",
      streamed: ".msg-assistant:last-of-type",
    };
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    counters = {};
    for (const [name, selector] of Object.entries(selectors)) {
      const element =
        name === "streamed"
          ? [...document.querySelectorAll(".msg-assistant")].at(-1)
          : document.querySelector(selector);
      let found;
      visit(root.current, (n) => {
        if (element && n.stateNode === element) found = n;
      });
      if (!found) throw Error("Profile target missing: " + name);
      if (name === "streamed" || name === "firstMessage") found = found.child;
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
    const result = Object.fromEntries(Object.entries(counters).map(([name, entry]) => [name, entry.count]));
    counters = null;
    return result;
  };
}
module.exports = { installRenderProfile };
