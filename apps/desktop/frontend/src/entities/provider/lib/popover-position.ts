export type ModelPopoverPlacement = {
  left: number;
  top: number | "auto";
  bottom: number | "auto";
  width: number;
  maxHeight: number;
  opensDown: boolean;
};

export function placeModelPopover(
  bounds: DOMRect,
  requestedWidth: number,
  requestedHeight: number,
  gap = 6,
): ModelPopoverPlacement {
  const width = Math.min(requestedWidth, window.innerWidth - 20);
  const left = Math.max(10, Math.min(bounds.left, window.innerWidth - width - 10));
  const below = window.innerHeight - bounds.bottom;
  const above = bounds.top;
  const opensDown = below >= above;
  const maxHeight = Math.max(
    120,
    Math.min(requestedHeight, (opensDown ? below : above) - gap - 10),
  );
  return {
    left,
    top: opensDown ? bounds.bottom + gap : "auto",
    bottom: opensDown ? "auto" : window.innerHeight - bounds.top + gap,
    width,
    maxHeight,
    opensDown,
  };
}

export function navigateModelOptions(event: KeyboardEvent, menu: HTMLElement) {
  const key = event.key;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
  if (event.target instanceof HTMLInputElement && (key === "Home" || key === "End")) return;
  const options = Array.from(menu.querySelectorAll<HTMLButtonElement>('button[role="option"]:not(:disabled)'));
  if (!options.length) return;
  const index = options.indexOf(document.activeElement as HTMLButtonElement);
  let next = 0;
  if (key === "End") next = options.length - 1;
  if (key === "ArrowDown") next = (index + 1) % options.length;
  if (key === "ArrowUp") next = index <= 0 ? options.length - 1 : index - 1;
  event.preventDefault();
  options[next].focus();
}
