import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import type { Participant } from "../data";

export type UserScope = { provider: string; accountId: string; spaceId?: string; projectId?: string };
type Directory = { host: string; users: (Participant & { username: string })[] };
export type Suggestion = [string, { name: string; url: string; avatar?: string }];

export function useUserSearch(scope: UserScope, search: string | null) {
  const [term, setTerm] = useState<string | null>(null);
  useEffect(() => {
    if (!search) {
      setTerm(search);
      return;
    }
    const timer = setTimeout(() => setTerm(search), 220);
    return () => clearTimeout(timer);
  }, [search]);
  const ready = search !== null && search === term;
  const result = useQuery({
    queryKey: ["review-inbox", "users", scope, ready ? term : null],
    queryFn: ({ signal }) =>
      api<Directory>(
        "hosted/inbox/users",
        {
          provider: scope.provider,
          account: { siteId: scope.accountId },
          spaceId: scope.spaceId,
          projectId: scope.projectId,
          query: term,
        },
        signal,
      ),
    enabled: ready,
    staleTime: 60_000,
    gcTime: 120_000,
    retry: false,
  });
  return {
    data: ready ? result.data : undefined,
    pending: search !== null && (!ready || result.isPending),
    error: ready && result.isError,
  };
}

export function userOptions(local: Suggestion[], directory?: Directory): Suggestion[] {
  const people = new Map<string, Suggestion>();
  for (const option of local) people.set(option[0].toLowerCase(), option);
  if (!directory?.users) return [...people.values()];
  for (const { username, name, avatarUrl } of directory.users) {
    if (!username) continue;
    const id = username.toLowerCase();
    const previous = people.get(id)?.[1];
    people.set(id, [
      username,
      {
        name: name && name !== username ? name : previous?.name || "",
        avatar: avatarUrl || previous?.avatar,
        url: "https://" + directory.host,
      },
    ]);
  }
  return [...people.values()];
}
