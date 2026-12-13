import { expect, it, vi } from "vitest";
import { copyText } from "../../shared/lib/clipboard";
import { installNativeClipboard } from "./monaco-clipboard";

vi.mock("../../shared/lib/clipboard", () => ({ copyText: vi.fn(async () => {}) }));

it("keeps typed data in Monaco and writes to the native clipboard only on explicit text copy", async () => {
  const original = vi.fn(async (_text: string, _type?: string) => {});
  const service = {
    installWebKitWriteTextWorkaround: installNativeClipboard,
    clearResourcesState: vi.fn(),
    writeText: original,
  };
  service.installWebKitWriteTextWorkaround();
  await service.writeText("internal", "selection");
  expect(original).toHaveBeenCalledWith("internal", "selection");
  expect(copyText).not.toHaveBeenCalled();
  await service.writeText("selected text");
  expect(original).toHaveBeenCalledTimes(1);
  expect(service.clearResourcesState).toHaveBeenCalledOnce();
  expect(copyText).toHaveBeenCalledExactlyOnceWith("selected text");
});
