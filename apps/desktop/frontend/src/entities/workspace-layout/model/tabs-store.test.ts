import { expect, it, vi } from "vitest";
import { emptyLayout, transition } from "./layout";
import { apply, currentLayout, loadLayout, makeTab, pruneWorkspaceLayout, refreshLayouts } from "./tabs-store";

it("keeps local tab edits when an external import refreshes an open workspace", async () => {
  const id = "workspace";
  const tab = (name: string) => makeTab(id, "main", "agent-session", name, name);
  let stored = transition(emptyLayout(id), { type: "open", tab: tab("original") });
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", { getItem: () => null, removeItem: vi.fn(), setItem: vi.fn() });
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(url.endsWith("tabs/list") ? { [id]: stored.tabs } : stored),
  );
  try {
    await loadLayout(id);
    apply(id, { type: "open", tab: tab("local") });
    apply(id, { type: "close", ids: ["chat:original"] });
    stored = transition(stored, { type: "open", tab: tab("imported") });
    await refreshLayouts([id]);
    const layout = currentLayout(id);
    expect(layout?.tabs.map((t) => t.entityId)).toEqual(["local", "imported"]);
    expect(layout?.groups[0].activeTabId).toBe("chat:local");
  } finally {
    pruneWorkspaceLayout(id);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
