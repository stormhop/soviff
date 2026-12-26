import { useQuery } from "@tanstack/react-query";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { api } from "../../shared/api/client";
import type { Service } from "./connections";

export function useProjectHosts(spaceId: string | undefined) {
  const members = useProjectsStore((s) => s.ids.filter((id) => s.byId[id]?.spaceId === spaceId).join());
  return useQuery({
    queryKey: ["project-hosts", spaceId, members],
    queryFn: ({ signal }) => api<Record<string, string>>("integrations/project-hosts", { spaceId }, signal),
    enabled: !!spaceId,
    staleTime: 30_000,
  });
}

export const hostService = (host: string): Service => (host.includes("github") ? "GitHub" : "GitLab");
