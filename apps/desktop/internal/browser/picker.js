(() => {
  const clean = new URL(location.href);
  clean.searchParams.delete("__hunklo_preview");
  history.replaceState(history.state, "", clean);
  let enabled = false;
  let outline;
  const send = (kind, data) =>
    parent.postMessage({ channel: "hunklo-preview", kind, data }, "*");
  const report = () =>
    send("page", {
      path: location.pathname + location.search + location.hash,
      title: document.title,
    });
  const clear = () => {
    outline?.remove();
    outline = undefined;
  };
  addEventListener("message", (event) => {
    if (event.source !== parent || event.data?.channel !== "hunklo-controls")
      return;
    enabled = event.data.annotate === true;
    document.documentElement.style.zoom = String(event.data.zoom / 100);
    if (!enabled) clear();
    report();
  });
  function selector(el) {
    const parts = [];
    for (let node = el; node && parts.length < 12; node = node.parentElement) {
      if (node.id) {
        parts.unshift("#" + CSS.escape(node.id));
        break;
      }
      const siblings = node.parentElement
        ? Array.from(node.parentElement.children).filter(
            (s) => s.localName === node.localName,
          )
        : [];
      parts.unshift(
        node.localName +
          (siblings.length > 1
            ? ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")"
            : ""),
      );
    }
    return parts.join(" > ");
  }
  addEventListener(
    "pointermove",
    (e) => {
      if (!enabled || !(e.target instanceof Element)) return;
      const box = e.target.getBoundingClientRect();
      if (!outline) {
        outline = document.createElement("div");
        outline.style.cssText =
          "position:fixed;pointer-events:none;z-index:2147483647;outline:2px solid #388bfd;background:rgba(56,139,253,.12)";
        document.documentElement.append(outline);
      }
      const scale = parseFloat(document.documentElement.style.zoom) || 1;
      Object.assign(outline.style, {
        left: box.left / scale + "px",
        top: box.top / scale + "px",
        width: box.width / scale + "px",
        height: box.height / scale + "px",
      });
    },
    true,
  );
  addEventListener("keydown", (e) => {
    if (enabled && e.key === "Escape") {
      clear();
      send("cancel");
    }
  });
  addEventListener(
    "click",
    (e) => {
      if (!(e.target instanceof Element)) return;
      if (enabled) {
        e.preventDefault();
        e.stopImmediatePropagation();
        clear();
        const el = e.target,
          style = getComputedStyle(el);
        const css = Object.fromEntries(
          [
            "display",
            "color",
            "background-color",
            "font-family",
            "font-size",
            "font-weight",
            "padding",
            "margin",
            "gap",
            "width",
            "height",
          ].map((k) => [k, style.getPropertyValue(k)]),
        );
        send("selection", {
          selector: selector(el),
          html: el.outerHTML.slice(0, 6000),
          css,
        });
        return;
      }
      const a = e.target.closest("a[href]");
      if (!a) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || a.target === "_blank") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (["http:", "https:"].includes(url.protocol)) send("link", url.href);
      }
    },
    true,
  );
  for (const key of ["pushState", "replaceState"]) {
    const original = history[key];
    history[key] = function (...args) {
      const result = original.apply(this, args);
      report();
      return result;
    };
  }
  addEventListener("popstate", report);
  addEventListener("hashchange", report);
  addEventListener("DOMContentLoaded", report);
})();
