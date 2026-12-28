import { expect, it } from "vitest";
import { cleanTrace, jobStages, latestJobs, pipelineDuration, traceMatches, uniqueById, type Job } from "./pipelines";
import { avatarImages, avatarSource, gitLabUpload } from "./media";

it("orders stages and attempts by job ID without mutating reverse chronological input", () => {
  const job = (id: number, stage: string, name: string): Job => ({
    id,
    name,
    stage,
    allowFailure: false,
    status: "success",
    webUrl: "",
  });
  const a = job(1, "build", "app"),
    b = job(2, "test", "lint"),
    c = job(3, "test", "lint");
  const jobs = [c, b, a];
  expect(jobStages(jobs)).toEqual([
    ["build", [a]],
    ["test", [b, c]],
  ]);
  expect(jobs).toEqual([c, b, a]);
  expect(latestJobs(jobs)).toEqual(new Set([1, 3]));
  expect(latestJobs([a, b, c, job(4, "deploy", "lint")])).toEqual(new Set([1, 3, 4]));
  expect(uniqueById([c, b, { ...b, status: "pending" }, a])).toEqual(jobs);
});

it("renders durations, plain logs and GitLab section markers", () => {
  expect(pipelineDuration(undefined)).toBe("");
  expect(pipelineDuration(-1)).toBe("");
  expect(pipelineDuration(2.2)).toBe("00:02");
  expect(pipelineDuration(3661)).toBe("01:01:01");
  expect(cleanTrace("\x1b[0Ksection_start:123456:prepare\r\x1b[0KPreparing\r\n\x1b[31mfailed\x1b[0m\n")).toBe(
    "Preparing\nfailed\n",
  );
  expect(cleanTrace("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
});

it("finds literal text in logs and strips hyperlinks and control sequences", () => {
  expect(traceMatches("[ERR] [Err] $", "[err]")).toEqual([0, 6]);
  expect(traceMatches("a.* b.*", ".*")).toEqual([1, 5]);
  expect(traceMatches("[ERR] [Err] $", "$")).toEqual([12]);
  expect(traceMatches("aaaa", "aa")).toEqual([0, 2]);
  expect(traceMatches("abc", "")).toEqual([]);
  expect(cleanTrace("\x1b]8;;https://gitlab.example.test/\x07link\x1b]8;;\x07\rfinished")).toBe("link\nfinished");
});

it("limits GitLab avatars to HTTPS on the MR server or the avatar service", () => {
  const mr = "https://gitlab.example.test/p/app/-/merge_requests/12";
  expect(avatarSource("/uploads/avatar.png", mr)).toBe("https://gitlab.example.test/uploads/avatar.png");
  expect(avatarSource("https://secure.gravatar.com/avatar/123", mr)).toBe("https://secure.gravatar.com/avatar/123");
  for (const raw of [
    "https://not-gravatar.com/avatar",
    "http://gitlab.example.test/image",
    "https://bad@gitlab.example.test/a",
    "file:///tmp/pic",
    "data:image/svg+xml,bad",
  ]) {
    expect(avatarSource(raw, mr)).toBe("");
  }
});

it("uses the current space's Jira when GitLab has no picture, keeping Gravatar as a fallback", () => {
  const mr = "https://gitlab.example.test/p/app/-/merge_requests/12";
  const scope = { accountId: "work", spaceId: "team", jiraSiteId: "jira-work" };
  const auto = "https://secure.gravatar.com/avatar/123?s=80&d=identicon";
  const local = avatarImages("/uploads/user/avatar/2/photo.png", mr, scope, "kim");
  const params = new URL(local.src, "https://soviff.local").searchParams;
  expect(params.get("path")).toBe("/uploads/user/avatar/2/photo.png");
  expect(params.get("jiraSiteId")).toBe("jira-work");
  expect(local.fallback).toBeUndefined();
  const empty = avatarImages(undefined, mr, scope, "kim");
  const jira = new URL(empty.src, "https://soviff.local");
  expect(jira.pathname).toBe("/api/gitlab/image");
  expect(Object.fromEntries(jira.searchParams)).toEqual({
    host: "gitlab.example.test", siteId: "work", spaceId: "team", user: "kim", jiraSiteId: "jira-work", path: "",
  });
  expect(avatarImages(auto, mr, scope, "kim")).toEqual({ src: empty.src, fallback: auto });
  expect(avatarImages(auto, mr, { ...scope, jiraSiteId: "" }, "kim")).toEqual({ src: auto });
  expect(avatarImages(auto, mr, { ...scope, jiraSiteId: "other" }, "kim").src).not.toBe(empty.src);
  expect(avatarImages("https://evil.example/1", mr, scope, "kim")).toEqual({ src: "" });
  expect(avatarImages(undefined, mr, scope, "")).toEqual({ src: "" });
  const external = "https://secure.gravatar.com/avatar/123";
  expect(avatarImages(external, mr, scope, "kim")).toEqual({ src: external, fallback: empty.src });
});

it("loads private GitLab avatars and Markdown uploads from the active account", () => {
  const mr = "https://gitlab.example.test/team/app/-/merge_requests/12";
  const scope = { accountId: "work", spaceId: "team", repo: "team/app", projectId: "local" };
  const path = "/uploads/648d97c6eef5fc5df8d1004565b3ee5a/screen%20shot.png";
  const avatar = "/uploads/-/system/user/avatar/2/face.png";
  const local = (url: string) => new URL(url, "https://soviff.local");
  const source = avatarSource(avatar, mr, scope);
  expect(local(source).pathname).toBe("/api/gitlab/image");
  expect(local(source).searchParams.get("siteId")).toBe("work");
  expect(avatarSource("http://gitlab.example.test" + avatar, mr, scope)).toBe(source);
  expect(avatarSource("https://files.test" + avatar, mr, scope)).toBe(source);
  expect(new URL(avatarSource(avatar, mr, scope, "kim"), "https://soviff.local").searchParams.get("user")).toBe("kim");
  for (const raw of [path, path.slice(1), "/team/app" + path, "https://gitlab.example.test/-/project/123" + path]) {
    const target = local(gitLabUpload(raw, mr, scope)!);
    expect(target.pathname).toBe("/api/gitlab/image");
    expect(Object.fromEntries(target.searchParams)).toEqual({
      host: "gitlab.example.test",
      spaceId: "team",
      projectId: "local",
      siteId: "work",
      repo: "team/app",
      path,
    });
  }
  for (const unsafe of [
    "https://evil.test" + path,
    "/team/other" + path,
    "/api/projects",
    "/uploads/secret/a.png",
    "javascript:void(0)",
  ]) {
    expect(gitLabUpload(unsafe, mr, scope)).toBeUndefined();
  }
});
