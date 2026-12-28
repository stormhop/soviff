import { createContext } from "react";
import type { Participant } from "../data";

type ImageScope = { accountId: string; spaceId?: string; jiraSiteId?: string; projectId?: string; repo?: string };
export const GitLabMedia = createContext<ImageScope | null>(null);

const avatarPath = /^\/uploads\/(?:-\/system\/)?user\/avatar\/\d+\/[^/]+$/;
const projectUpload = /^\/uploads\/[a-f0-9]{32,64}\/[^/]+$/i;
const gravatarHost = /^(?:(?:secure|www|[0-2])\.)?gravatar\.com$/;

function mediaURL(host: string, path: string, scope: ImageScope, upload: boolean, user = "") {
  const params = new URLSearchParams({ siteId: scope.accountId, spaceId: scope.spaceId ?? "", host, path });
  if (upload && scope.repo) {
    params.set("repo", scope.repo);
    if (scope.projectId) params.set("projectId", scope.projectId);
  }
  if (user) params.set("user", user);
  if (user && scope.jiraSiteId) params.set("jiraSiteId", scope.jiraSiteId);
  return "/api/gitlab/image?" + params;
}

export function mergeParticipants(list?: Record<string, Participant>, detail?: Record<string, Participant>) {
  if (!list || !detail) return detail ?? list;
  const combined = { ...list, ...detail };
  for (const [user, profile] of Object.entries(detail)) {
    if (list[user])
      combined[user] = {
        name: profile.name || list[user].name,
        avatarUrl: profile.avatarUrl || list[user].avatarUrl,
      };
  }
  return combined;
}

export function avatarSource(raw: string | undefined, reviewUrl: string, scope?: ImageScope | null, user = "") {
  if (!raw) return "";
  try {
    const origin = new URL(reviewUrl);
    const target = new URL(raw, origin);
    if (target.username || target.password) return "";
    const local = avatarPath.test(target.pathname) && origin.protocol === "https:";
    const gravatar = gravatarHost.test(target.host);
    if (local && scope?.accountId) return mediaURL(origin.host, target.pathname, scope, false, user);
    if ((local || gravatar) && target.protocol === "http:") target.protocol = "https:";
    if (target.protocol !== "https:") return "";
    const github = origin.host === "github.com" && target.host === "avatars.githubusercontent.com";
    if (target.origin !== origin.origin && !gravatar && !github) return "";
    return target.href;
  } catch {
    return "";
  }
}

export function avatarImages(raw: string | undefined, reviewUrl: string, scope: ImageScope | null, user: string) {
  const src = avatarSource(raw, reviewUrl, scope, user);
  if (!scope?.jiraSiteId || !scope.spaceId || !user || src.startsWith("/") || !URL.canParse(reviewUrl)) return { src };
  const origin = new URL(reviewUrl);
  if (origin.protocol !== "https:" || origin.username || origin.password || (raw && !src)) return { src };
  const jira = mediaURL(origin.host, "", scope, false, user);
  if (!src) return { src: jira };
  const image = new URL(src);
  if (gravatarHost.test(image.host) && image.searchParams.get("d") === "identicon") return { src: jira, fallback: src };
  return { src, fallback: jira };
}

export function gitLabUpload(raw: string, reviewUrl: string, scope: ImageScope | null) {
  if (!scope?.repo || !raw || !URL.canParse(reviewUrl)) return;
  const origin = new URL(reviewUrl);
  const target = new URL(raw.startsWith("uploads/") ? "/" + raw : raw, origin);
  if (target.origin !== origin.origin || origin.protocol !== "https:" || target.username || target.password) return;
  const prefix = "/" + scope.repo;
  const path = target.pathname.startsWith(prefix + "/uploads/")
    ? target.pathname.slice(prefix.length)
    : target.pathname.replace(/^\/-\/project\/\d+(?=\/uploads\/)/, "");
  if (!projectUpload.test(path)) return;
  return mediaURL(origin.host, path, scope, true);
}
