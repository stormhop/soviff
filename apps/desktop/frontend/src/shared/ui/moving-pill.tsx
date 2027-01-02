import { useLayoutEffect, useRef } from "react";
import { isResizeHeld } from "../lib/resize-hold";
import "./moving-pill.css";

export function motionTiming(node: HTMLElement, speed: "fast" | "normal" | "slow") {
  const style = getComputedStyle(node);
  const duration = style.getPropertyValue("--motion-" + speed).trim();
  return {
    duration: parseFloat(duration) * (duration.endsWith("ms") ? 1 : 1000),
    easing: style.getPropertyValue("--motion-ease").trim(),
  };
}

export function motionAllowed(node: HTMLElement) {
  return !node.ownerDocument.hidden && typeof node.animate === "function" && !isResizeHeld() &&
    !node.closest('[data-tab-dragging="true"], [data-resizing], [data-dragging="true"]') &&
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function useMovingPill(selector: string, watch: string, disabled: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pill = ref.current;
    const host = pill?.parentElement;
    if (!pill || !host || disabled || typeof ResizeObserver === "undefined" || !pill.animate) return;
    let active: HTMLElement | null = null;
    let rect: { x: number; y: number; width: number; height: number } | undefined;
    let animation: Animation | undefined;
    const clear = () => {
      animation?.cancel();
      animation = undefined;
      active?.removeAttribute("data-pill-target");
      pill.hidden = true;
    };
    const position = (animate: boolean) => {
      const target = host.querySelector<HTMLElement>(selector);
      if (animate && target === active) return;
      const previous = rect;
      clear();
      active = target;
      rect = undefined;
      if (!target || !target.offsetWidth || !target.offsetHeight) return;
      const item = target.getBoundingClientRect();
      const bounds = host.getBoundingClientRect();
      const x = item.left - bounds.left + host.scrollLeft - host.clientLeft;
      const y = item.top - bounds.top + host.scrollTop - host.clientTop;
      rect = { x, y, width: item.width, height: item.height };
      if (!animate || !previous || !motionAllowed(host)) return;
      const style = getComputedStyle(target);
      if (style.backgroundColor === "rgba(0, 0, 0, 0)") return;
      Object.assign(pill.style, {
        width: item.width + "px",
        height: item.height + "px",
        borderRadius: style.borderRadius,
        background: style.backgroundColor,
      });
      target.dataset.pillTarget = "";
      pill.hidden = false;
      animation = pill.animate([
        { transform: `translate(${previous.x}px,${previous.y}px) scale(${previous.width / item.width},${previous.height / item.height})` },
        { transform: `translate(${x}px,${y}px)` },
      ], motionTiming(host, "slow"));
      animation.onfinish = clear;
    };
    position(false);
    const resize = new ResizeObserver(() => position(false));
    resize.observe(host);
    const mutations = new MutationObserver(records => {
      if (!active?.isConnected || records.some(record => record.type === "childList" && record.target === host)) position(false);
      else if (records.some(record => record.type === "attributes")) position(true);
    });
    mutations.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: watch.split(" ") });
    return () => {
      resize.disconnect();
      mutations.disconnect();
      clear();
    };
  }, [selector, watch, disabled]);
  return ref;
}

export function MovingPill({ selector, watch, disabled = false }: { selector: string; watch: string; disabled?: boolean }) {
  const ref = useMovingPill(selector, watch, disabled);
  return <span aria-hidden="true" className="moving-pill" ref={ref} hidden />;
}
