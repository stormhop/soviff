import { expect, it } from "vitest";
import { sectionQueue } from "./section-queue";

it("bounds concurrent reads, drops abandoned requests and serves visible sections before prefetch", async () => {
  const queue = sectionQueue(2);
  const started: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const active = new AbortController();
  const skipped = new AbortController();
  const read = (path: string, visible = false, signal = active.signal) =>
    queue(signal, visible, async () => {
      started.push(path);
      await gate;
      return path;
    });
  const files = [read("one"), read("two"), read("neighbor"), read("visible", true)];
  const abandoned = read("skipped", true, skipped.signal);
  skipped.abort();
  await expect(abandoned).rejects.toMatchObject({ name: "AbortError" });
  expect(started).toEqual(["one", "two"]);
  release();
  await Promise.all(files);
  expect(started).toEqual(["one", "two", "visible", "neighbor"]);
  await expect(
    queue(active.signal, true, async () => {
      throw new Error("failed");
    }),
  ).rejects.toThrow("failed");
  await expect(read("next")).resolves.toBe("next");
});
