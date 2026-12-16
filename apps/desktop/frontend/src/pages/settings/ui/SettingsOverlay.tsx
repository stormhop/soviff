import { Suspense, useDeferredValue } from "react";
import { preloadable } from "../../../shared/lib/preloadable";
import { useRouterStore } from "../../../shared/router/hash-router";

const SettingsPage = preloadable(() => import("./SettingsPage"));

export function preloadSettings() {
  void SettingsPage.preload().catch(() => undefined);
}

export function SettingsOverlay() {
  const open = useRouterStore((s) => s.route.screen === "settings");
  const show = useDeferredValue(open, false);
  return (
    <Suspense fallback={null}>
      {open && show && <SettingsPage />}
    </Suspense>
  );
}
