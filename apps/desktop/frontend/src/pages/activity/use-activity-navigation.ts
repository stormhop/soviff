import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useEffect } from "react";
import { openSidebarPanel } from "../../entities/ui-layout/model/sidebar-panel";
import { tasksWindow, useRouterStore } from "../../shared/router/hash-router";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { api } from "../../shared/api/client";
import { registerWorkspaceAction } from "../../shared/commands/workspace-views";
import { reportError } from "../../shared/api/activity";
export function playNotificationSound() {
  const { notificationSound: s, notificationVolume: v } = useSettingsStore.getState().settings;
  if (!s || s === "System Default" || s === "Silent") return;
  const audio = new Audio(
    s.startsWith("system:")
      ? "/api/fs/sound?id=" + encodeURIComponent(s)
      : s.startsWith("custom:")
        ? "/api/fs/sound?id=" + encodeURIComponent(s.slice(7))
        : "/notification-sounds/" + s.toLowerCase().replaceAll(" ", "-") + ".mp3",
  );
  audio.volume = Math.min(1, Math.max(0, v / 100));
  void audio.play().catch(reportError);
}
export function useActivityNavigation() {
  useEffect(() => {
    const stops = [
      registerWorkspaceAction("show-chats", {
        enabled: () => !tasksWindow,
        run: () => openSidebarPanel("chats"),
      }),
      registerWorkspaceAction("toggle-workspace-board", {
        enabled: () => !tasksWindow,
        run: () => {
          const router = useRouterStore.getState();
          const workspace = useWorkspaceStore.getState();
          if (router.route.screen === "workspace-board") router.goBack();
          else if (router.route.screen === "settings" || !workspace.sidebarOpen)
            router.navigate({ screen: "workspace-board" });
          else workspace.setWorkspaceBoardOpen(!workspace.workspaceBoardOpen);
        },
      }),
    ];
    if (tasksWindow) return () => stops.forEach((stop) => stop());
    let queue = Promise.resolve();
    let leaving = false;
    const pending = new AbortController();
    function pageHide() {
      leaving = true;
      navigator.sendBeacon(
        "/api/activity/presence",
        new Blob([JSON.stringify({ workspaceId: "", always: false })], { type: "application/json" }),
      );
    }
    function pageShow() {
      leaving = false;
      lastPresence = "";
      presence();
    }
    let lastPresence = "";
    function presence() {
      if (leaving) return;
      const r = useRouterStore.getState().route;
      const repo = useWorkspaceStore.getState().activeRepo;
      const workspaceId =
        r.screen === "workspaces"
          ? (r.workspaceId ??
            Object.values(useWorkspacesStore.getState().byId).find((w) => w.isMain && w.path === repo)?.id ??
            "")
          : "";
      const data = {
        workspaceId,
        always: document.hasFocus() && !document.hidden,
      };
      const key = JSON.stringify(data);
      if (key === lastPresence) return;
      lastPresence = key;
      queue = queue
        .then(() => {
          if (!leaving && !pending.signal.aborted && key === lastPresence)
            return api<void>("activity/presence", data, pending.signal, true);
        })
        .catch((error) => {
          if (!leaving && !pending.signal.aborted) reportError(error);
        });
    }
    presence();
    const unsub = useRouterStore.subscribe((state, prior) => {
      if (state.route !== prior.route) useWorkspaceStore.getState().setWorkspaceBoardOpen(false);
      presence();
    });
    const stopRepo = useWorkspaceStore.subscribe((s, prior) => {
      if (s.activeRepo !== prior.activeRepo) presence();
    });
    const stopCatalog = useWorkspacesStore.subscribe(presence);
    window.addEventListener("pagehide", pageHide);
    window.addEventListener("pageshow", pageShow);
    window.addEventListener("focus", presence);
    window.addEventListener("blur", presence);
    document.addEventListener("visibilitychange", presence);
    window.addEventListener("soviff:notification-sound", playNotificationSound);
    return () => {
      leaving = true;
      pending.abort();
      unsub();
      window.removeEventListener("pagehide", pageHide);
      window.removeEventListener("pageshow", pageShow);
      stopRepo();
      stopCatalog();
      stops.forEach((stop) => stop());
      window.removeEventListener("focus", presence);
      window.removeEventListener("blur", presence);
      document.removeEventListener("visibilitychange", presence);
      window.removeEventListener("soviff:notification-sound", playNotificationSound);
    };
  }, []);
}
