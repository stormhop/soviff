import { flushSync } from "react-dom";

export type TransitionDirection = "forward" | "back" | "crossfade";

type ViewTransitionLike = {
  ready?: Promise<void>;
  updateCallbackDone?: Promise<void>;
  finished: Promise<void>;
};

type DocumentWithVT = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => ViewTransitionLike;
};

let transitionSeq = 0;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function startScreenTransition(
  update: () => void,
  direction: TransitionDirection = "crossfade",
): void {
  if (typeof document === "undefined" || prefersReducedMotion()) {
    update();
    return;
  }
  const doc = document as DocumentWithVT;
  if (typeof doc.startViewTransition !== "function") {
    update();
    return;
  }
  const seq = ++transitionSeq;
  const root = document.documentElement;
  root.dataset.vt = direction;
  let ran = false;
  const commit = () => {
    if (ran) return;
    ran = true;
    try {
      flushSync(update);
    } catch {
      update();
    }
  };
  try {
    const transition = doc.startViewTransition(commit);
    void transition.ready?.catch(() => {});
    void transition.updateCallbackDone?.catch(() => {});
    void transition.finished
      .catch(() => {})
      .finally(() => {
        if (transitionSeq === seq) {
          delete root.dataset.vt;
        }
      });
  } catch {
    if (transitionSeq === seq) {
      delete root.dataset.vt;
    }
    commit();
  }
}
