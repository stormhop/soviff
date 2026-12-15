import { create } from "zustand";
import type { Workspace } from "./generated-workspace";
import type { Event } from "../../session/model/generated";
import { listProjects, workspaceSnapshot } from "../../../shared/api/workspaces";
import { reduceProjects, useProjectsStore } from "../../project/model/projects-store";
import { pruneWorkspaceLayout } from "../../workspace-layout/model/tabs-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useWorkspaceStore } from "../../ui-layout/model/ui-layout-store";

type Workspaces = {
  byId: Record<string, Workspace>;
  idsByProject: Record<string, string[]>;
};
export const useWorkspacesStore = create<Workspaces>(() => ({
  byId: {},
  idsByProject: {},
}));

export function reduceWorkspaces(events: Event[], snapshot?: Workspace[]) {
  useWorkspacesStore.setState((state) => {
    const byId: Record<string, Workspace> = snapshot ? {} : { ...state.byId };
    const idsByProject: Record<string, string[]> = snapshot
      ? {}
      : { ...state.idsByProject };
    const changedGroups = new Set<string>();

    function update(workspace: Workspace, removed = false) {
      const prior = byId[workspace.id];
      if (prior && (removed || prior.projectId !== workspace.projectId)) {
        const ids = idsByProject[prior.projectId].filter(
          (id) => id !== prior.id,
        );
        if (ids.length) idsByProject[prior.projectId] = ids;
        else delete idsByProject[prior.projectId];
      }
      if (removed) {
        delete byId[workspace.id];
        return;
      }
      byId[workspace.id] = workspace;
      if (!prior || prior.projectId !== workspace.projectId) {
        const ids = idsByProject[workspace.projectId] ?? [];
        if (ids === state.idsByProject[workspace.projectId])
          idsByProject[workspace.projectId] = [...ids];
        (idsByProject[workspace.projectId] ??= []).push(workspace.id);
      }
      if (
        !prior ||
        prior.projectId !== workspace.projectId ||
        prior.sortOrder !== workspace.sortOrder
      ) {
        changedGroups.add(workspace.projectId);
      }
    }

    const removed: Workspace[] = [];
    for (const workspace of snapshot ?? []) update(workspace);
    for (const event of events) {
      if (event.type === "workspace.removed") {
        const w = event.data as Workspace;
        update(w, true);
        removed.push(w);
      }
      if (
        event.type === "workspace.updated" ||
        event.type === "workspace.created"
      )
        update(event.data as Workspace);
    }
    for (const project of changedGroups) {
      const ids = idsByProject[project];
      if (ids)
        idsByProject[project] = [...ids].sort(
          (a, b) => byId[a].sortOrder - byId[b].sortOrder || a.localeCompare(b),
        );
    }
    if (removed.length) {
      queueMicrotask(() => {
        for (const w of removed) pruneWorkspaceLayout(w.id);
        const route = useRouterStore.getState().route;
        if (
          route.screen === "workspaces" &&
          route.workspaceId &&
          removed.some((w) => w.id === route.workspaceId)
        ) {
          const remaining = useWorkspacesStore.getState();
          const deleted = removed.find((w) => w.id === route.workspaceId);
          const sameProject = deleted
            ? (remaining.idsByProject[deleted.projectId] ?? [])
                .map((id) => remaining.byId[id])
                .find((w) => w && !w.isArchived)
            : undefined;
          const fallback =
            sameProject ??
            Object.values(remaining.byId).find((w) => !w.isArchived);
          if (fallback) {
            useWorkspaceStore.getState().setActiveRepo(fallback.path);
            useRouterStore.getState().navigate(
              { screen: "workspaces", workspaceId: fallback.id },
              { replace: true },
            );
          } else {
            useWorkspaceStore.getState().setActiveRepo("");
            useRouterStore.getState().navigate({ screen: "welcome" }, { replace: true });
          }
        }
      });
    }
    return { byId, idsByProject };
  });
}

export function workspaceSubscription() {
  let pending: Event[] = [];
  let frame = 0;
  let generation = 0;
  let loading = false;
  function flush() {
    frame = 0;
    if (loading) return;
    const batch = pending;
    pending = [];
    if (batch.some((e) => e.type.startsWith("project."))) reduceProjects(batch);
    if (batch.some((e) => e.type.startsWith("workspace.")))
      reduceWorkspaces(batch);
  }
  return {
    async refresh(workspaceId?: string) {
      const revision = ++generation;
      loading = true;
      try {
        const [projects, workspaces] = await Promise.all([
          listProjects(useProjectsStore.getState().loaded ? undefined : workspaceId),
          workspaceSnapshot(workspaceId),
        ]);
        if (revision !== generation) return;
        reduceProjects(pending, projects);
        reduceWorkspaces(pending, workspaces);
        pending = [];
      } finally {
        if (revision === generation) {
          loading = false;
          flush();
        }
      }
    },
    event(event: Event) {
      if (
        !event.type.startsWith("project.") &&
        !event.type.startsWith("workspace.")
      )
        return;
      pending.push(event);
      if (!loading && !frame) frame = requestAnimationFrame(flush);
    },
    close() {
      generation++;
      cancelAnimationFrame(frame);
      pending = [];
    },
  };
}
