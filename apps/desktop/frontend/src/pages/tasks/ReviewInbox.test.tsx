// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useReviewMedia } from "./ReviewInbox";

it("keeps image settings stable between refreshes so discussions are not parsed again", () => {
  const { result, rerender } = renderHook((props) => useReviewMedia(props), {
    initialProps: { provider: "GitHub", accountId: "hub", spaceId: "default", attached: () => null },
  });
  const first = result.current;
  rerender({ provider: "GitHub", accountId: "hub", spaceId: "default", attached: () => null });
  expect(result.current).toBe(first);
  rerender({ provider: "GitHub", accountId: "other", spaceId: "default", attached: () => null });
  expect(result.current).not.toBe(first);
});
