import { Suspense, useDeferredValue, useEffect } from "react";
import { preloadable } from "../../../shared/lib/preloadable";
import { useRouterStore } from "../../../shared/router/hash-router";

const SettingsPage = preloadable(() => import("./SettingsPage"));

export function preloadSettings() {
  void SettingsPage.preload().catch(() => undefined);
}

export function SettingsOverlay() {
  const open = useRouterStore((s) => s.route.screen === "settings");
  const show = useDeferredValue(open, false);
  useEffect(() => {
    const timer = setTimeout(preloadSettings, 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Suspense fallback={null}>
      {open && show && <SettingsPage />}
    </Suspense>
  );
}
