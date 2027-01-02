import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useEffect } from "react";
import { openActivity, toggleActivity } from "../../entities/ui-layout/model/sidebar-panel";
import { tasksWindow, useRouterStore } from "../../shared/router/hash-router";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { api } from "../../shared/api/client";
import { registerWorkspaceAction } from "../../shared/commands/workspace-views";
import { reportError, type Activity } from "../../shared/api/activity";
import { closeServiceEvent, openServiceEvent, useServicePreview } from "./open-service-event";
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
      registerWorkspaceAction("show-activity", {
        enabled: () => !tasksWindow,
        run: toggleActivity,
      }),
    ];
    if (tasksWindow) return () => stops.forEach((stop) => stop());
    let queue = Promise.resolve();
    let leaving = false;
    const pending = new AbortController();
    let request = 0;
    function openNotification(e: Event) {
      const id = (e as CustomEvent).detail;
      if (!id || typeof id !== "string") return;
      const current = ++request;
      void api<Activity | null>("activity/service", { id }, pending.signal)
        .then((event) => {
          if (current !== request || pending.signal.aborted) return;
          openActivity();
          if (event) openServiceEvent(event);
        })
        .catch((error) => {
          if (!pending.signal.aborted && current === request) reportError(error);
        });
    }
    function pageHide() {
      leaving = true;
      void api<void>("activity/presence", { workspaceId: "", always: false }, undefined, true).catch(() => undefined);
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
        threadId: r.screen === "projectless" ? r.threadId : undefined,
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
    const unsub = useRouterStore.subscribe((next, prev) => {
      if (next.route !== prev.route) {
        request++;
        if (useServicePreview.getState().event) closeServiceEvent();
      }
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
    window.addEventListener("soviff:service-event", openNotification);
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
      window.removeEventListener("soviff:service-event", openNotification);
    };
  }, []);
}
