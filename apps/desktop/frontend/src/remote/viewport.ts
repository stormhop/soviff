import { useEffect } from "react";

export function useViewport() {
  useEffect(() => {
    const root = document.documentElement;
    const view = window.visualViewport;
    root.classList.add("remote-app");
    let frame = 0;
    const apply = () => {
      frame = 0;
      if (!view || Math.abs(view.scale - 1) > 0.01) return;
      root.style.setProperty("--app-height", Math.round(view.height) + "px");
      root.style.setProperty("--app-top", Math.round(view.offsetTop) + "px");
      root.classList.toggle("keyboard", window.innerHeight - view.height > 120);
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(apply);
    };
    apply();
    view?.addEventListener("resize", schedule);
    view?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    return () => {
      cancelAnimationFrame(frame);
      view?.removeEventListener("resize", schedule);
      view?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      root.classList.remove("remote-app", "keyboard");
      root.style.removeProperty("--app-height");
      root.style.removeProperty("--app-top");
    };
  }, []);
}
