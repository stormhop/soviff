import { QueryClient, type InfiniteData } from "@tanstack/react-query";
import { expect, it } from "vitest";
import type { HistoryPage, Pipeline } from "./pipelines";
import { syncVerifiedPipeline } from "./use-pipeline-history";

const request = {
  account: { siteId: "office" },
  provider: "GitLab",
  projectId: "app",
  spaceId: "team",
  name: "team/app",
  offset: 4,
};
const key = ["review-inbox", "pipelines", request];
const run: Pipeline = {
  id: 51,
  sha: "a".repeat(40),
  ref: "topic",
  status: "running",
  webUrl: "",
  createdAt: "",
  canRetry: false,
  external: false,
};
function page(item: Pipeline): HistoryPage {
  return { pipelines: [item], hasMore: true, sourceBranch: item.ref, headSha: item.sha, canRun: true, fork: false };
}

it("updates the selected run and its retry action without changing newer pipeline pages or other accounts", () => {
  const client = new QueryClient();
  const next = [...key, "earlier"];
  const other = ["review-inbox", "pipelines", { ...request, account: { siteId: "other" } }];
  const first = page({ ...run, id: run.id + 1 });
  client.setQueryData(key, first, { updatedAt: 100 });
  client.setQueryData(other, page(run), { updatedAt: 100 });
  client.setQueryData(next, { pages: [page(run)], pageParams: [2] }, { updatedAt: 100 });
  const result = { ...run, status: "failed", canRetry: true };
  syncVerifiedPipeline(client, request, result, 200);
  expect(client.getQueryData<InfiniteData<HistoryPage>>(next)).toEqual({ pages: [page(result)], pageParams: [2] });
  expect(client.getQueryData(key)).toBe(first);
  expect(client.getQueryData(other)).toEqual(page(run));
  client.clear();
});

it("rejects older results and mismatched SHAs even when jobs finish loading later", () => {
  const client = new QueryClient();
  const current = page({ ...run, updatedAt: "2026-07-12T10:00:00Z" });
  client.setQueryData(key, current, { updatedAt: 100 });
  const result = { ...run, status: "success" };
  syncVerifiedPipeline(client, request, result, 80);
  syncVerifiedPipeline(client, request, { ...result, sha: "b".repeat(40) }, 200);
  syncVerifiedPipeline(client, request, { ...result, updatedAt: "2026-07-12T09:00:00Z" }, 200);
  expect(client.getQueryData(key)).toBe(current);
  syncVerifiedPipeline(client, request, { ...result, updatedAt: "2026-07-12T10:00:01Z" }, 200);
  expect(client.getQueryData<HistoryPage>(key)?.pipelines[0].status).toBe("success");
  client.clear();
});
