import { useCallback, useRef } from "react";
import { create } from "zustand";
export const useVisibleReviews = create(() => ({ ids: new Set<string>() }));
function mark(id: string, visible: boolean) {
  useVisibleReviews.setState((s) => {
    if (s.ids.has(id) === visible) return s;
    const ids = new Set(s.ids);
    if (visible) ids.add(id);
    else ids.delete(id);
    return { ids };
  });
}
export function useReviewCardRef(id: string) {
  const observer = useRef<IntersectionObserver | null>(null);
  return useCallback(
    (element: HTMLElement | null) => {
      observer.current?.disconnect();
      if (!element) {
        mark(id, false);
        return;
      }
      observer.current = new IntersectionObserver(([entry]) =>
        mark(id, entry.isIntersecting),
      );
      observer.current.observe(element);
    },
    [id],
  );
}
