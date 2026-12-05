const workspace = "#screen=workspaces&ws=pagination&tab=";
const current = workspace + "chat:search";
const heading = (page, name) =>
  page.getByRole("heading", { name, exact: true }).first().waitFor();
const label = (page, name) => page.getByLabel(name, { exact: true }).first();
const ready = async (page) => {
  await page.locator('[data-workspace-layout="pagination"]').waitFor();
  await label(page, "Queued messages").waitFor();
  await page
    .getByText("Paginate the search results and check the default page size.", {
      exact: true,
    })
    .first()
    .waitFor();
  await label(page, "Claude usage").waitFor();
};
const screen = (route, show) => ({ route, show });
const chat = (show) =>
  screen(current, async (p) => {
    await ready(p);
    await show(p);
  });
const click = (name) => async (p) => {
  await label(p, name).click();
};
const picker = (name, selector) =>
  chat(async (p) => {
    const button = p.getByRole("button", {
      name,
      exact: typeof name === "string",
    });
    await button.click();
    await p.locator(selector).first().waitFor();
  });
const panel = (name) =>
  chat(async (p) => {
    const nav = p.getByRole("navigation", { name: "Workspace panels" });
    await nav.getByLabel(name, { exact: true }).click();
    await nav.getByRole("button", { name, exact: true, pressed: true }).waitFor();
  });
const shortcut = (key) =>
  chat(async (p) => {
    await p.evaluate(
      (key) =>
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            metaKey: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      key,
    );
    await p.getByRole("dialog").first().waitFor();
    if (key === "p")
      await p.getByRole("option", { name: /index\.ts/ }).waitFor();
  });
const tab = (id, selector) =>
  screen(workspace + id, (p) => p.locator(selector).first().waitFor());
const settings = (id, name) =>
  screen("#screen=settings&sec=" + id, (p) => heading(p, name));
export const screens = {
  main: panel("Source Control"),
  "main-composer-open-model": picker(
    "Model",
    'input[placeholder="Search models"]',
  ),
  "main-composer-open-effort": chat(async (page) => {
    await page.getByRole("button", { name: "Model", exact: true }).click();
    const group = page.getByRole("group", { name: "Reasoning effort" });
    await group.locator('button[aria-pressed="true"]').focus();
  }),
  "main-composer-open-permissions": picker(
    /^Permissions:/,
    ".permissions-popover",
  ),
  "chat-question": screen(
    "#screen=workspaces&ws=retry-checks&tab=chat:checks",
    (p) => label(p, "Agent question").waitFor(),
  ),
  "chat-tools": chat(async (p) => {
    const tool = p.locator("button[data-native-chat-disclosure]").last();
    await tool.waitFor();
    if ((await tool.getAttribute("aria-expanded")) !== "true")
      await tool.click();
  }),
  "tabs-empty": screen("#screen=workspaces&ws=beacon-main", (p) =>
    p.locator("[data-workspace-layout]").getByRole("heading", { name: "Hunklo", exact: true }).waitFor(),
  ),
  "right-explorer": panel("Explorer"),
  "right-checks": panel("Checks"),
  "right-history": panel("Sessions"),
  "combined-diff": tab("changes", ".monaco-diff-editor"),
  "editor-monaco": tab("file", ".monaco-editor"),
  terminal: tab("terminal", ".xterm-screen"),
  browser: tab("browser", ".browser-pane"),
  "jump-palette": shortcut("j"),
  "quick-open": shortcut("p"),
  "command-palette": shortcut("k"),
  "new-workspace": shortcut("n"),
  "settings-general": settings("general", "General"),
  "settings-agents": settings("agents", "Agents"),
  "settings-appearance": settings("appearance", "Appearance"),
  "settings-shortcuts": settings("shortcuts", "Shortcuts"),
  activity: screen("#screen=activity", (p) =>
    label(p, "Search activity").waitFor(),
  ),
  dashboard: screen("#screen=dashboard", (p) =>
    label(p, "Search agents").waitFor(),
  ),
  tasks: screen("#screen=tasks", (p) => label(p, "Task sources").waitFor()),
  automations: screen("#screen=automations", (p) => heading(p, "Automations")),
  stats: settings("stats", "Stats & Usage"),
  onboarding: screen("#/welcome", (p) =>
    p
      .locator(".onboarding-page h1, .onboarding-wizard h1, h1")
      .first()
      .waitFor(),
  ),
  "workspace-context-menu": chat(async (p) => {
    await label(p, "Pagination").click({ button: "right" });
    await p.getByRole("menu").waitFor();
  }),
  "tab-context-menu": chat(async (p) => {
    await p
      .getByRole("tab", { name: "Paginate search results" })
      .click({ button: "right" });
    await p.getByRole("menu").waitFor();
  }),
  notifications: chat(async (p) => {
    await click("Notifications")(p);
    await label(p, "Search activity").waitFor();
  }),
  "status-bar-hover-usage": chat(async (p) => {
    await label(p, "Codex usage").hover();
  }),
};
