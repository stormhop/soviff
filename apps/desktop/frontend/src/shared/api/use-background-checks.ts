import { useEffect, useState } from "react";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";

export function useBackgroundChecks() {
  const initialized = useWorkspaceStore(s => !s.initializing);
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!initialized) return;
    let timer: number | undefined;
    function sync() {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible" && document.hasFocus()) {
        timer = window.setTimeout(() => setActive(true), 1000);
      } else setActive(false);
    }
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("blur", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [initialized]);
  return initialized && active;
}
