const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { connectSpaces } = require("./lib/task-navigation.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-agent-access-", process.env, { fixture: "demo" });
  const shots = process.env.SMOKE_SHOTS;
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 1100 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const post = async (route, data = {}) => {
      const response = await page.request.post(preview.url + "/api/" + route, { data });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    const accounts = ["GitHub", "GitLab"].map((provider) => ({ id: provider, provider, login: "alex", host: provider.toLowerCase() + ".com" }));
    await page.route("**/api/integrations/accounts", (route) =>
      route.fulfill({ json: { accounts } }));
    const installed = [];
    await page.route(/\/api\/(github|gitlab)-skill\/(coverage|install)$/, (route) => {
      const [, service, action] = route.request().url().match(/api\/(\w+)-skill\/(\w+)$/);
      if (action === "install") installed.push(service);
      const state = installed.includes(service) ? "Ready" : "Missing";
      return route.fulfill({ json: { claude: state, codex: state } });
    });
    await connectSpaces(preview.url, { GitHub: "GitHub", GitLab: "GitLab" });
    const open = async (section, language, themeMode) => {
      await post("settings/set", { patch: { onboarding: { done: true }, uiLanguage: language, themeMode } });
      await page.goto(preview.url + "/#screen=settings&sec=" + section);
      await page.reload();
    };
    const shot = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, name + ".png"), animations: "disabled" });
    };
    await open("skills", "en", "dark");
    await page.getByRole("button", { name: "Install GitLab skill" }).click();
    await page.getByRole("button", { name: "Install GitLab skill" }).waitFor({ state: "detached" });
    assert.deepEqual(installed, ["gitlab"]);
    await page.getByRole("button", { name: "Install GitHub skill" }).waitFor();
    await open("integrations", "en", "dark");
    const label = "Agents can reply in reviews and create MRs";
    const writes = page.getByRole("switch", { name: label });
    await writes.waitFor();
    assert.equal(await writes.getAttribute("aria-checked"), "false");
    await writes.click();
    await page.waitForFunction((name) => document.querySelector(`[role=switch][aria-label="${name}"]`)?.ariaChecked === "true", label);
    assert.deepEqual((await post("settings/get")).spaces[0].agentWrites, { GitLab: true });
    await shot("en-dark");
    await open("integrations", "ru", "light");
    await page.getByRole("switch", { name: "Агенты могут отвечать в ревью и создавать MR", checked: true }).waitFor();
    await page.getByRole("switch", { name: "Агенты могут отвечать в ревью и создавать PR", checked: false }).waitFor();
    await shot("ru-light");
    assert.deepEqual(errors, []);
    console.log("Agent access to GitHub and GitLab passed");
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
