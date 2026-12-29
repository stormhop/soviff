import { beforeEach, expect, it, vi } from "vitest";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { bufferKey, setDirty, setSectionDirty, useDirty } from "./buffers";
import { removeProjectSafely } from "./confirm-project-removal";

type Request = { description?: string; alternative?: { onConfirm: () => void } };
const mocks = vi.hoisted(() => ({
  confirmAction: vi.fn<(request: Request) => Promise<boolean>>(),
  removeProject: vi.fn(),
  save: vi.fn(),
}));
vi.mock("../../shared/ui/confirm-dialog", () => ({ confirmAction: mocks.confirmAction }));
vi.mock("../../shared/api/workspaces", () => ({ removeProject: mocks.removeProject }));
vi.mock("./document", () => ({ saveWorkspaceDocuments: mocks.save }));

const project = { id: "project", displayName: "Project" };

beforeEach(() => {
  vi.clearAllMocks();
  useDirty.setState({ keys: {}, sections: {} });
  useWorkspacesStore.setState({ idsByProject: { project: ["one", "two"] } });
});

it("lists unsaved files from every workspace and keeps the project on cancel", async () => {
  setDirty(bufferKey("one", "a.ts"), true);
  setSectionDirty("two", "diff", "b.ts", true);
  setDirty(bufferKey("other", "c.ts"), true);
  mocks.confirmAction.mockResolvedValue(false);
  expect(await removeProjectSafely(project, "Remove")).toBe(false);
  expect(mocks.confirmAction).toHaveBeenCalledTimes(1);
  expect(mocks.confirmAction.mock.calls[0][0].description?.split("\n").slice(1)).toEqual(["a.ts", "b.ts"]);
  expect(mocks.removeProject).not.toHaveBeenCalled();
});

it("saves before removing and stops when saving fails", async () => {
  setDirty(bufferKey("one", "a.ts"), true);
  mocks.confirmAction.mockImplementation(async (request) => {
    request.alternative?.onConfirm();
    return true;
  });
  mocks.save.mockRejectedValueOnce(new Error("disk"));
  await expect(removeProjectSafely(project, "Remove")).rejects.toThrow("disk");
  expect(mocks.removeProject).not.toHaveBeenCalled();
  mocks.save.mockImplementationOnce(async () => setDirty(bufferKey("one", "a.ts"), false));
  expect(await removeProjectSafely(project, "Remove")).toBe(true);
  expect(mocks.removeProject).toHaveBeenCalledWith("project");
});

it("removes a project after an explicit discard", async () => {
  setDirty(bufferKey("one", "a.ts"), true);
  mocks.confirmAction.mockResolvedValue(true);
  expect(await removeProjectSafely(project, "Remove")).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.removeProject).toHaveBeenCalledTimes(1);
});
