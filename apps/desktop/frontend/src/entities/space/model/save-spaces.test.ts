import { beforeEach, expect, it, vi } from "vitest";
import type { Space } from "../../session/model/generated";
import { DEFAULT_APP_SETTINGS, useSettingsStore } from "../../settings/model/settings-store";
import { changeSpace } from "./spaces";

const server = vi.hoisted(() => ({ spaces: [] as Space[], fail: "" }));
vi.mock("../../../shared/api/client", () => ({
  api: vi.fn(async (method: string, body: { patch: { spaces: Space[] }; expectedSpaces: Space[] }) => {
    if (method === "settings/get") return { spaces: structuredClone(server.spaces) };
    await Promise.resolve();
    if (server.fail) throw new Error(server.fail);
    if (JSON.stringify(body.expectedSpaces) !== JSON.stringify(server.spaces))
      throw Object.assign(new Error("Spaces changed"), { code: "spaces_changed" });
    server.spaces = structuredClone(body.patch.spaces);
    return {};
  }),
}));

beforeEach(() => {
  server.spaces = [{ id: "work", name: "Work", color: "blue", icon: "layers" }];
  server.fail = "";
  useSettingsStore.setState({ settings: { ...DEFAULT_APP_SETTINGS, spaces: structuredClone(server.spaces) } });
});

it("keeps both changes made at the same time", async () => {
  await Promise.all([
    changeSpace("work", () => ({ permissionMode: "ask" })),
    changeSpace("work", () => ({ notifications: "off" })),
  ]);
  expect(server.spaces[0]).toMatchObject({ permissionMode: "ask", notifications: "off" });
});

it("applies a change on top of an update from another window", async () => {
  server.spaces[0].permissionMode = "ask";
  await changeSpace("work", () => ({ notifications: "off" }));
  expect(server.spaces[0]).toMatchObject({ permissionMode: "ask", notifications: "off" });
});

it("saves later changes after a failure", async () => {
  server.fail = "Offline";
  await expect(changeSpace("work", () => ({ notifications: "off" }))).rejects.toThrow("Offline");
  server.fail = "";
  await changeSpace("work", () => ({ permissionMode: "ask" }));
  expect(server.spaces[0].permissionMode).toBe("ask");
});
