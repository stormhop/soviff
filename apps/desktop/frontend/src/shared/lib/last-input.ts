let last: "keys" | "mouse" | "touch" = "mouse";
let pointerFocus = false;

if (typeof window !== "undefined") {
  const root = document.documentElement;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  window.addEventListener("pointerdown", (event) => {
    last = event.pointerType === "touch" ? "touch" : "mouse";
    root.dataset.pointerFocus = "";
  }, options);
  window.addEventListener("keydown", ({ key, metaKey, ctrlKey, altKey }) => {
    pointerFocus = "pointerFocus" in root.dataset;
    if (metaKey || ctrlKey || altKey) return;
    last = "keys";
    if (key === "Tab" || key.startsWith("Arrow")) delete root.dataset.pointerFocus;
  }, options);
  import.meta.hot?.dispose(() => controller.abort());
}

export const usingKeyboard = () => last === "keys";
export const focusedByPointer = () => pointerFocus;
export const usingTouch = () => last === "touch";
