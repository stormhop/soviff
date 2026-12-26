import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import type { Entry } from "../ReviewInbox";
import { isUserField, username, type MergeFilters, type TextFilters } from "./filters";
import { userOptions, useUserSearch, type Suggestion, type UserScope } from "./user-search";
import { reviewWords } from "./words";

export type FilterField = keyof MergeFilters;
export type FilterOption = { value: string; label: string; detail?: string; color?: string; user?: { avatar?: string; url: string } };
export type FilterScope = UserScope & { projectIds?: string[]; login?: string };

const isText = (field: FilterField): field is keyof TextFilters => field !== "draft" && field !== "ci" && field !== "openThreads";

export function ciOptions(provider: string): FilterOption[] {
  return [
    { value: "failed", label: msg("Failed or canceled") },
    { value: "running", label: msg("Running or queued") },
    { value: "passed", label: msg("Passed") },
    { value: "none", label: reviewWords(provider).noRun },
  ];
}

export const draftOptions = (): FilterOption[] => [
  { value: "yes", label: msg("Yes") },
  { value: "no", label: msg("No") },
];

export function people(rows: Entry[]): Suggestion[] {
  const found = new Map<string, Suggestion>();
  for (const row of rows)
    for (const login of [row.author, ...(row.assignees ?? []), ...(row.reviewers ?? [])]) {
      if (!login) continue;
      const profile = row.participants?.[login];
      const old = found.get(login)?.[1];
      const name = profile?.name || old?.name || "";
      found.set(login, [login, { name: name === login ? "" : name, url: row.url || old?.url || "", avatar: profile?.avatarUrl || old?.avatar }]);
    }
  return [...found.values()];
}

function pageValues(rows: Entry[], field: keyof TextFilters): FilterOption[] {
  const found = new Map<string, FilterOption>();
  for (const row of rows) {
    const names = field === "labels" ? (row.labels ?? []) : field === "sourceBranch" ? [row.branch] : field === "targetBranch" ? [row.targetBranch] : [row.milestone];
    for (const name of names) if (name) found.set(name, { value: name, label: name, color: field === "labels" ? row.labelColors?.[name] : undefined });
  }
  return [...found.values()];
}

function useSettled(value: string) {
  const [settled, settle] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => settle(value), value ? 220 : 0);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

export function useFilterOptions(scope: FilterScope, rows: Entry[], field: FilterField | null, text: string, chosen: string[]) {
  const user = !!field && isText(field) && isUserField(field);
  const listed = !!field && isText(field) && !user;
  const search = (user ? username(text) : text.trim()).toLowerCase();
  const settled = useSettled(search);
  const directory = useUserSearch(scope, user ? search : null);
  const request = {
    provider: scope.provider,
    account: { siteId: scope.accountId },
    spaceId: scope.spaceId,
    projectId: scope.projectId,
    projectIds: scope.projectId ? undefined : scope.projectIds,
    id: field,
    query: settled,
  };
  const catalog = useQuery({
    queryKey: ["review-inbox", "options", request],
    queryFn: ({ signal }) => api<{ name: string; color?: string }[]>("hosted/inbox/options", request, signal),
    enabled: listed && !!(scope.projectId || scope.projectIds?.length),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const matches = (option: FilterOption) =>
    !chosen.includes(option.value) && [option.value, option.label, option.detail].some((value) => value?.toLowerCase().includes(search));
  let options: FilterOption[] = [];
  if (field === "draft") options = draftOptions();
  else if (field === "ci") options = ciOptions(scope.provider);
  else if (user) {
    const local = people(rows).filter(([login, { name }]) => !search || login.toLowerCase().includes(search) || name.toLowerCase().includes(search));
    options = userOptions(local, directory.data).map(([login, { name, avatar, url }]) => ({
      value: login,
      label: name || login,
      detail: "@" + login,
      user: { avatar, url },
    }));
    const me = scope.login && options.find((option) => option.value.toLowerCase() === scope.login!.toLowerCase());
    if (me) options = [{ ...me, detail: me.detail + " · " + msg("you") }, ...options.filter((option) => option !== me)];
    else if (scope.login && (!search || scope.login.toLowerCase().includes(search)))
      options = [{ value: scope.login, label: scope.login, detail: "@" + scope.login + " · " + msg("you"), user: { url: "" } }, ...options];
  } else if (field && listed && isText(field)) {
    const found = new Map(pageValues(rows, field).map((option) => [option.value, option]));
    for (const { name, color } of catalog.data ?? []) if (!found.has(name) || color) found.set(name, { value: name, label: name, color });
    options = [...found.values()];
  }
  const pending = user ? directory.pending : listed && (catalog.isFetching || settled !== search);
  return {
    options: (user ? options : options.filter(matches)).slice(0, 80),
    pending,
    error: user ? directory.error : listed && catalog.isError,
    user,
  };
}
