import { EnglishUI } from "../../shared/i18n/use-translate";
import { useVisibleReviews } from "./visible";
import { lazy, Suspense, useMemo, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { api } from "../../shared/api/client";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { underlyingRoute, useRouterStore } from "../../shared/router/hash-router";
import { source } from "./data";

const CreateReview = lazy(() => import("./CreateReview"));

type ReviewDraft = { workspaceId: string; projectIds: string[]; provider: "GitHub" | "GitLab" };
const useHosted = create(() => ({ create: null as ReviewDraft | null }));
export function resetHostedReviews() {
  useHosted.setState({ create: null });
}

export function HostedReviews() {
  const route = useRouterStore(underlyingRoute);
  const visible = useVisibleReviews(s => s.ids);
  const workspaces = useWorkspacesStore(s => s.byId);
  const creating = useHosted(s => s.create);
  const [focused, setFocused] = useState(() => document.hasFocus() && !document.hidden);
  useEffect(() => {
    const update = () => setFocused(document.hasFocus() && !document.hidden);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const projects = new Map<string, string[]>();
  if (route.screen === "workspaces") {
    for (const id of new Set([...visible, route.workspaceId])) {
      if (!id) continue;
      const w = workspaces[id];
      if (!w || w.isArchived || w.kind === "folder") continue;
      const group = projects.get(w.projectId) ?? [];
      group.push(id);
      projects.set(w.projectId, group);
    }
  }
  return (
    <>
      {[...projects].map(([project, ids]) => (
        <Watch key={project} project={project} keys={ids.sort().join(",")} focused={focused} />
      ))}
      {creating && <Suspense fallback={null}><EnglishUI value><CreateReview key={creating.workspaceId} {...creating} close={resetHostedReviews} /></EnglishUI></Suspense>}
    </>
  );
}

function Watch({ project, keys, focused }: { project: string; keys: string; focused: boolean }) {
  const ids = useMemo(() => (keys ? keys.split(",") : []), [keys]);
  const connected = useQuery({
    queryKey: ["hosted-source", project],
    enabled: ids.length > 0,
    queryFn: ({ signal }) => source(project, signal),
    staleTime: 60000,
  });
  useQuery({
    queryKey: ["hosted-reviews", project, ids],
    enabled: ids.length > 0 && !!connected.data,
    queryFn: ({ signal }) => api("hosted/reviews", { projectId: project, ids }, signal),
    retry: false,
    refetchInterval: focused ? 60000 : 300000,
    refetchIntervalInBackground: true,
  });
  return null;
}

export function useHostedConnection(id: string) {
  const w = useWorkspacesStore((s) => s.byId[id]);
  const { data } = useQuery({
    queryKey: ["hosted-source", w?.projectId],
    enabled: !!w && w.kind !== "folder",
    queryFn: ({ signal }) => source(w!.projectId, signal),
    staleTime: 60000,
  });
  if (!w || w.kind === "folder" || !data) return;
  const provider = data === "GitLab" ? "GitLab" : "GitHub";
  return {
    createLabel: provider === "GitLab" ? "Create MR" : "Create PR",
    create: () => useHosted.setState({ create: { workspaceId: id, projectIds: [w.projectId], provider } }),
  };
}
