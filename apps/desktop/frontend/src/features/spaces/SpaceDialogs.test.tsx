// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { DEFAULT_APP_SETTINGS, useSettingsStore } from "../../entities/settings/model/settings-store";
import type { Space } from "../../entities/session/model/generated";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import { TooltipProvider } from "../../shared/ui/tooltip";
import { accountsKey, jiraKey } from "./connections";
import { closeSpaceDialog, openSpaceDialog, type SpaceRequest } from "./space-dialogs";
import { SpaceDialogs } from "./SpaceDialogs";

const calls = vi.hoisted(() => ({ list: [] as [string, Record<string, unknown>][], fail: "", stuck: "" }));
vi.mock("../../shared/api/client", () => ({
  api: vi.fn(async (method: string, body: Record<string, unknown> = {}) => {
    calls.list.push([method, body]);
    if (method === "project/update" && body.id === calls.stuck) throw new Error("Interrupted");
    if (method === "integrations/cli-status") return { status: "connected", installed: true, account: "me", host: "github.com" };
    if (method === "integrations/project-hosts") return { api: "gitlab.work.test" };
    if (method === "integrations/accounts") {
      if (calls.fail) throw new Error(calls.fail);
      return { id: "fresh", accounts: [{ id: "fresh", provider: "GitLab", host: "new.test", login: "me" }] };
    }
    return {};
  }),
}));

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const space = (id: string, accounts: Record<string, string>): Space => ({ id, name: id, color: "blue", icon: "layers", accounts });
const sent = (method: string) => calls.list.filter(([name]) => name === method).map(([, body]) => body);
const show = (request?: SpaceRequest, spaces = [space("work", { GitLab: "lab", Jira: "site" }), space("home", {})]) => {
  useSettingsStore.setState({ loaded: true, settings: { ...DEFAULT_APP_SETTINGS, spaces }, loadSettings: async () => useSettingsStore.getState().settings });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(accountsKey, { accounts: [{ id: "lab", provider: "GitLab", host: "gitlab.work.test", login: "alex" }] });
  client.setQueryData(jiraKey, { connected: true, sites: [{ id: "site", siteUrl: "https://jira.work.test", email: "", displayName: "jira · Alex", authType: "server" }] });
  if (request) openSpaceDialog(request);
  render(<QueryClientProvider client={client}><TooltipProvider><SpaceDialogs /></TooltipProvider></QueryClientProvider>);
};

describe("space dialogs", () => {
  beforeEach(() => {
    calls.list = [];
    calls.fail = "";
    calls.stuck = "";
    const project = { id: "api", displayName: "core-api", spaceId: "work" } as Project;
    useProjectsStore.setState({ byId: { api: project }, ids: ["api"] });
  });
  afterEach(() => {
    cleanup();
    closeSpaceDialog();
  });

  it("connects an account from another space without asking for the token", async () => {
    show({ kind: "connect", spaceId: "home", service: "GitLab" });
    const connect = screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement;
    expect(connect.disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /gitlab\.work\.test/ }));
    expect(screen.queryByLabelText("Personal access token")).toBeNull();
    fireEvent.click(connect);
    await waitFor(() => expect(sent("settings/set")).toHaveLength(1));
    const { spaces } = (sent("settings/set")[0] as { patch: { spaces: Space[] } }).patch;
    expect(spaces.map((item) => item.accounts)).toEqual([{ GitLab: "lab", Jira: "site" }, { GitLab: "lab" }]);
    expect(sent("integrations/accounts").filter((body) => body.action)).toEqual([]);
  });

  it("keeps the form when the server rejects a new token", async () => {
    calls.fail = "Denied";
    show({ kind: "connect", spaceId: "home", service: "GitLab" });
    fireEvent.click(screen.getByRole("radio", { name: /Another server/ }));
    fireEvent.change(screen.getByLabelText("Server"), { target: { value: "new.test" } });
    fireEvent.change(screen.getByLabelText("Personal access token"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Denied");
    expect((screen.getByLabelText("Server") as HTMLInputElement).value).toBe("new.test");
    expect(sent("settings/set")).toEqual([]);
  });

  it("updates the token of the same account", async () => {
    show({ kind: "token", spaceId: "work", service: "GitLab" });
    fireEvent.change(screen.getByLabelText("New token"), { target: { value: "next" } });
    fireEvent.click(screen.getByRole("button", { name: "Check and save" }));
    await waitFor(() => expect(sent("integrations/accounts")).toHaveLength(1));
    expect(sent("integrations/accounts")[0]).toMatchObject({ action: "connect", id: "lab", account: { site: "gitlab.work.test", token: "next" } });
    expect(sent("settings/set")).toEqual([]);
  });

  it("shows which accounts change and warns about an unreachable repository before a move", async () => {
    show({ kind: "move", projectIds: ["api"], spaceId: "home" });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("row").slice(1).map((row) => row.textContent)).toEqual(["Jirajira.work.testNone", "GitLabgitlab.work.testNone"]);
    await within(dialog).findByText(/The repository is on gitlab\.work\.test/);
    expect(sent("project/update")).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Move" }));
    await waitFor(() => expect(sent("project/update")).toEqual([{ id: "api", patch: { spaceId: "home" } }]));
  });

  it("says whether the token survives a disconnect", async () => {
    show({ kind: "disconnect", spaceId: "work", service: "GitLab" });
    expect(screen.getByText(/its token will be deleted/)).toBeTruthy();
    cleanup();
    show({ kind: "disconnect", spaceId: "work", service: "GitLab" }, [space("work", { GitLab: "lab" }), space("home", { GitLab: "lab" })]);
    expect(screen.getByText(/The account stays in: home/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(sent("integrations/disconnect")).toEqual([{ spaceId: "work", provider: "GitLab" }]));
  });

  it("rejects a repeated name for a new space", async () => {
    show({ kind: "create" });
    fireEvent.change(screen.getByLabelText("Space name"), { target: { value: " Work " } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Space names must be different");
    expect(sent("settings/set")).toEqual([]);
  });

  it("finishes moving a group into a new space after a failure", async () => {
    const projects = ["api", "docs", "web"].map((id) => ({ id, displayName: id, spaceId: "work" }) as Project);
    useProjectsStore.setState({ byId: Object.fromEntries(projects.map((item) => [item.id, item])), ids: projects.map((item) => item.id) });
    show({ kind: "create", projectIds: projects.map((item) => item.id) });
    useSettingsStore.setState({
      loadSettings: async () => {
        const last = sent("settings/set").at(-1) as { patch: { spaces: Space[] } };
        useSettingsStore.setState((state) => ({ settings: { ...state.settings, spaces: last.patch.spaces } }));
        return useSettingsStore.getState().settings;
      },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Space name" }), { target: { value: "Client" } });
    calls.stuck = "docs";
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect((await screen.findByRole("alert")).textContent).toContain("docs");
    expect(sent("project/update").map((body) => body.id)).toEqual(["api", "docs", "web"]);
    calls.stuck = "";
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent("project/update").map((body) => body.id)).toEqual(["api", "docs", "web", "docs"]);
    expect(useSettingsStore.getState().settings.spaces.map((item) => item.name)).toEqual(["work", "home", "Client"]);
  });
});
