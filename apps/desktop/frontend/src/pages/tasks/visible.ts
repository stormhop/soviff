import { useCallback } from "react";
import { create } from "zustand";

export const useVisibleReviews = create(() => ({ ids: new Set<string>() }));
const observed = new Map<Element, string>();
const visible = new Set<Element>();
let observer: IntersectionObserver | undefined;

function publish() {
  const ids = new Set<string>();
  for (const element of visible) {
    const id = observed.get(element);
    if (id) ids.add(id);
  }
  const previous = useVisibleReviews.getState().ids;
  if (previous.size !== ids.size || [...ids].some(id => !previous.has(id)))
    useVisibleReviews.setState({ ids });
}

export function useReviewCardRef(id?: string) {
  return useCallback((element: HTMLElement | null) => {
    if (!element || !id || typeof IntersectionObserver === "undefined") return;
    observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && observed.has(entry.target)) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      publish();
    });
    observed.set(element, id);
    observer.observe(element);
    return () => {
      observer?.unobserve(element);
      observed.delete(element);
      if (visible.delete(element)) publish();
    };
  }, [id]);
}
