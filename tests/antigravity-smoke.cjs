const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const { startTempPreview } = require("./lib/temp-preview.cjs");
const {
  openChat,
  openWorkspaceChat,
  post,
} = require("./lib/workspace-smoke.cjs");

async function checkPendingCatalog(browser, url, workspace) {
  const page = await browser.newPage();
  page.setDefaultTimeout(7500);
  const catalog = Promise.withResolvers();
  let requests = 0;
  try {
    const thread = await post(url, "chat/create", {
      workspaceId: workspace.id,
      provider: "antigravity",
      title: "Pending catalog",
    });
    await page.route("**/api/agent/models", async (route) => {
      if (route.request().postDataJSON().agent.threadId !== thread.id)
        return route.continue();
      requests++;
      if (requests === 1)
        return route.fulfill({ json: { ok: true, partialModels: true, models: [] } });
      await catalog.promise;
      return route.fulfill({
        json: {
          ok: true,
          models: ["large", "small"],
          defaultModel: "small",
          modelOptions: {
            small: { displayName: "Gemini 4 Carbon" },
            large: { displayName: "Gemini 4 Neon" },
          },
        },
      });
    });
    await page.goto(url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + thread.id);
    await page.getByRole("tab", { name: thread.title, selected: true }).waitFor();
    const trigger = page.getByRole("button", { name: "Model", exact: true });
    await trigger.getByText("Select model", { exact: true }).waitFor();
    await trigger.click();
    await page.getByText("Loading models…", { exact: true }).waitFor();
    assert.doesNotMatch(await trigger.innerText(), /Neon/);
    assert.equal(await page.getByRole("option", { name: /Neon/ }).count(), 0);
    catalog.resolve();
    await trigger.getByText("Gemini 4 Carbon", { exact: true }).waitFor();
    await page.getByRole("option", { name: "Gemini 4 Neon" }).waitFor();
    await page.getByRole("option", { name: "Gemini 4 Carbon", selected: true }).waitFor();
    await page.keyboard.press("Enter");
    await page.getByRole("listbox").waitFor({ state: "hidden" });
    await trigger.click();
    await page.getByRole("option", { name: "Gemini 4 Carbon" }).waitFor();
    assert.equal(requests, 2);
  } finally {
    catalog.resolve();
    await page.close();
  }
}

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-agy-"));
  const bin = path.join(dir, ".local", "bin");
  let preview, browser;
  try {
    await fs.mkdir(bin, { recursive: true });
    const quota = {
      groups: [
        {
          name: "Gemini models",
          buckets: [
            {
              name: "Weekly",
              window: "weekly",
              remaining_fraction: 0.33,
              reset_time: new Date(Date.now() + 82 * 3600000).toISOString(),
            },
          ],
        },
      ],
    };
    quota.groups[0].buckets.push({
      name: "Five hour limit remaining",
      window: "5h",
      remaining_fraction: 1,
      reset_time: new Date(Date.now() + 4 * 3600000).toISOString(),
    });
    quota.groups.push({
      name: "Claude and GPT models",
      buckets: ["weekly", "5h"].map((window) => ({
        window,
        remaining_fraction: 1,
        reset_time: new Date(Date.now() - 60000).toISOString(),
      })),
    });
    await fs.writeFile(
      path.join(bin, "agy"),
      `#!${process.execPath}
if (process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== "true") process.exit(1);
const profile = process.env.HOME;
const settings = process.argv[2] === "--settings" ? JSON.parse(process.argv.splice(2, 2)[1]) : null;
const args = process.argv.slice(2).join(" ");
if (args === "--version") console.log("1.5.23");
else if (args === "acp --login") {
  console.log("https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=fixture");
  require("node:readline").createInterface({ input: process.stdin }).once("line", code => {
    if (code !== "fixture-code") process.exit(1);
    const fs = require("node:fs");
    const path = require("node:path");
    const tokenDir = path.join(process.env.GEMINI_HOME || path.join(profile, ".gemini"), "antigravity-cli");
    const managedProfile = profile.includes("antigravity-homes");
    const claims = Buffer.from(JSON.stringify({iss:"https://accounts.google.com",sub:managedProfile?"personal-agy-subject":"fixture-agy",email_verified:true,email:managedProfile?"personal@antigravity.example.test":"saved@antigravity.example.test"})).toString("base64url");
    fs.mkdirSync(tokenDir, {recursive:true});
    fs.writeFileSync(path.join(tokenDir, "antigravity-oauth-token"), JSON.stringify({token:{id_token:"header."+claims+".sig",access_token:"fixture-secret"}}), {mode:0o600});
    fs.writeFileSync(path.join(profile, "fixture-account"), "signed in from the fixture flow");
    process.exit(0);
  });
}
else if (args === "usage --json") {
  if (!require("node:fs").existsSync(require("node:path").join(profile,"fixture-account"))) {
    console.error("Please sign in to view account usage.");
    process.exit(1);
  }
  const quota = ${JSON.stringify(quota)};
  if (profile.includes("antigravity-homes")) quota.groups[0].buckets[0].remaining_fraction=0.8;
  setTimeout(() => console.log(JSON.stringify(quota)), 400);
}
else if (process.argv[2] === "acp") {
  if (settings) require("node:assert/strict").deepEqual(settings.trustedWorkspaces, [process.cwd()]);
  process.env.FIXTURE_AGY="1";
  process.argv[2] = profile;
  require(${JSON.stringify(path.resolve("tests/lib/acp-fixture.cjs"))});
} else process.exit(1);
`,
      { mode: 0o700 },
    );
    await fs.writeFile(path.join(bin, "claude"), "#!/bin/sh\nexit 1\n", {
      mode: 0o700,
    });
    await fs.writeFile(
      path.join(bin, "codex"),
      `#!${process.execPath}
if (process.argv[2] === "--version") console.log("codex-cli 0.173.0");
else if (process.argv[2] === "login") console.log("Logged in");
else if (process.argv[2] === "app-server") {
  const limits = {rateLimits:{planType:"prolite",primary:{usedPercent:28,windowDurationMins:10080,resetsAt:Math.round(Date.now()/1000)+163.5*3600}}};
  const models = {data:[{id:"gpt-6.1-terra",model:"gpt-6.1-terra",displayName:"GPT-6.1 Terra",isDefault:true}]};
  require("node:readline").createInterface({input:process.stdin}).on("line", line=>{
    const m=JSON.parse(line);
    if (m.id!==undefined) console.log(JSON.stringify({id:m.id,result:m.method==="account/rateLimits/read"?limits:m.method==="model/list"?models:{}}));
  });
} else process.exit(1);
`,
      { mode: 0o700 },
    );
    const repo = path.join(dir, "Project");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "user.name=Test",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "Initial",
    ]);
    preview = await startTempPreview("soviff-agy-preview-", {
      ...process.env,
      HOME: dir,
      GEMINI_HOME: path.join(dir, ".gemini"),
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true",
      AGY_LOGIN_SUBJECT_LOG: path.join(dir, "agy-login-subject.log"),
      PATH: bin + path.delimiter + process.env.PATH,
    });
    const useWebKit = process.env.REVIEW_BROWSER === "webkit";
    browser = await (useWebKit ? webkit : chromium).launch({
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const page = await browser.newPage({
      viewport: { width: 1280, height: 820 },
      deviceScaleFactor: 2,
    });
    await page.context().route("https://accounts.google.com/**", (route) => route.abort());
    page.on("pageerror", (error) =>
      console.log("browser error", error.message),
    );
    page.setDefaultTimeout(15000);
    await post(preview.url, "settings/set", {
      patch: {
        themeMode: "dark",
        uiLanguage: "en",
        checkAgentCliUpdates: false,
        provider: "codex",
      },
    });
    const agents = await post(preview.url, "agent/providers");
    const agent = agents.find((p) => p.id === "antigravity");
    const codex = agents.find((p) => p.id === "codex");
    assert.ok(agent.ready);
    assert.ok(codex.ready);
    const codexModels = await post(preview.url, "agent/models", {
      agent: { providers: [codex], cwd: repo },
    });
    assert.ok(codexModels.models.includes("gpt-6.1-terra"));
    assert.deepEqual(agent.args, ["acp"]);
    assert.equal(
      (await post(preview.url, "settings/agents"))[agent.id],
      "1.5.23",
    );
    const { composer, route, thread, workspace } = await openChat(
      page,
      preview.url,
      repo,
      {
        provider: agent.id,
        model: "large",
        settings: { mode: "ask" },
      },
    );
    const shots = process.env.REVIEW_SCREENSHOTS || path.resolve(
      "reports/antigravity",
      useWebKit ? "webkit" : ".",
    );
    await fs.mkdir(shots, { recursive: true });
    const signIn = page.getByRole("button", {
      name: "Sign in with Google",
      exact: true,
    });
    await signIn.waitFor();
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page
      .getByRole("option", { name: "Gemini 4 Neon", exact: true })
      .click();
    await page.screenshot({
      path: path.join(shots, "signed-out-models.png"),
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    await post(preview.url, "settings/set", { patch: { uiLanguage: "ru" } });
    await page.reload();
    const ways = page.getByRole("button", {
      name: "Другие способы входа",
      exact: true,
    });
    const triggerBox = await ways.boundingBox();
    await ways.click();
    const otherMethods = page.getByRole("menuitem", {
      name: "Другие способы входа…",
      exact: true,
    });
    await otherMethods.waitFor();
    assert.equal(await page.getByRole("menuitem").count(), 1);
    const menuBox = await page.getByRole("menu").boundingBox();
    const clipTop = Math.min(menuBox.y, triggerBox.y) - 12;
    await page.screenshot({
      path: path.join(shots, "sign-in-menu-ru.png"),
      animations: "disabled",
      clip: {
        x: menuBox.x - 12,
        y: clipTop,
        width: menuBox.width + 24,
        height:
          Math.max(
            menuBox.y + menuBox.height,
            triggerBox.y + triggerBox.height,
          ) -
          clipTop +
          12,
      },
    });
    await page.keyboard.press("Escape");
    await otherMethods.waitFor({ state: "detached" });
    const hasFocusRing = () =>
      ways.evaluate((el) => {
        const css = getComputedStyle(el);
        return (
          css.outlineStyle !== "none" ||
          /[1-9]px/.test(css.getPropertyValue("--tw-ring-shadow"))
        );
      });
    assert.equal(await hasFocusRing(), false);
    await page.locator("[data-composer-field]").screenshot({
      path: path.join(shots, "sign-in-menu-closed-ru.png"),
      animations: "disabled",
    });
    await page
      .getByRole("button", { name: "Войти через Google", exact: true })
      .focus();
    await page.keyboard.press(useWebKit ? "Alt+Tab" : "Tab");
    assert.ok(await ways.evaluate((el) => document.activeElement === el));
    assert.equal(await hasFocusRing(), true);
    await ways.click();
    await otherMethods.click();
    await page.waitForURL(
      /sec=accounts.*target=antigravity|target=antigravity.*sec=accounts/,
    );
    const accountsSection = page.locator("section#antigravity");
    await accountsSection.waitFor();
    await page.getByRole("heading", { name: "Antigravity", level: 1, exact: true }).waitFor();
    await accountsSection.getByRole("heading", { name: "Способы входа", exact: true }).waitFor();
    await accountsSection
      .getByRole("heading", { name: "Учётные записи", exact: true })
      .waitFor();
    await accountsSection
      .getByText("Вход не выполнен", { exact: true })
      .waitFor();
    assert.equal(
      await accountsSection
        .getByText("System default", { exact: true })
        .count(),
      0,
    );
    assert.equal(
      await accountsSection
        .getByRole("button", { name: "Добавить учётную запись", exact: true })
        .count(),
      0,
    );
    const methodSelect = accountsSection.getByRole("combobox", {
      name: "Войти через",
      exact: true,
    });
    for (const width of [620, 1440]) {
      await page.setViewportSize({ width, height: 1100 });
      await methodSelect.waitFor();
      assert.equal(await methodSelect.evaluate((trigger) => {
        const value = trigger.querySelector('[data-slot="select-value"]');
        const chevron = trigger.querySelector("svg").getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(value);
        const text = range.getBoundingClientRect();
        const visible = value.getBoundingClientRect();
        return text.right <= Math.min(visible.right, chevron.left) + 1 &&
          text.bottom <= visible.bottom + 1;
      }), true);
    }
    const sectionBounds = await accountsSection.boundingBox();
    await page.screenshot({
      path: path.join(shots, "accounts-settings-ru.png"),
      animations: "disabled",
      clip: {
        x: Math.max(0, sectionBounds.x - 12),
        y: Math.max(0, sectionBounds.y - 12),
        width: sectionBounds.width + 24,
        height: sectionBounds.height + 24,
      },
    });
    const triggerBounds = await methodSelect.boundingBox();
    await methodSelect.click();
    await page.getByRole("option", { name: /Gemini Enterprise/ }).waitFor();
    await page.getByRole("option", { name: /API-ключ Gemini/ }).waitFor();
    await page.getByRole("option", { name: /Google Agent Platform/ }).waitFor();
    const methodMenuBounds = await page.getByRole("listbox").boundingBox();
    const methodClipLeft = Math.max(
      0,
      Math.min(sectionBounds.x, methodMenuBounds.x) - 12,
    );
    const methodClipTop = Math.max(
      0,
      Math.min(sectionBounds.y, methodMenuBounds.y) - 12,
    );
    await page.screenshot({
      path: path.join(shots, "accounts-methods-ru.png"),
      animations: "disabled",
      clip: {
        x: methodClipLeft,
        y: methodClipTop,
        width:
          Math.max(
            sectionBounds.x + sectionBounds.width,
            methodMenuBounds.x + methodMenuBounds.width,
            triggerBounds.x + triggerBounds.width,
          ) -
          methodClipLeft +
          12,
        height:
          Math.max(
            sectionBounds.y + sectionBounds.height,
            methodMenuBounds.y + methodMenuBounds.height,
          ) -
          methodClipTop +
          12,
      },
    });
    await page.keyboard.press("Escape");
    await methodSelect.click();
    await page.getByRole("option", { name: /Gemini Enterprise/ }).click();
    const project = accountsSection.getByRole("textbox", {
      name: "ID проекта Google Cloud",
      exact: true,
    });
    const location = accountsSection.getByRole("textbox", {
      name: "Регион Google Cloud",
      exact: true,
    });
    await project.fill("fixture-project");
    await location.fill("us-central1");
    await accountsSection
      .getByRole("button", { name: "Сохранить способ входа", exact: true })
      .click();
    await page.reload();
    await accountsSection
      .getByRole("textbox", { name: "ID проекта Google Cloud", exact: true })
      .waitFor();
    assert.equal(
      await accountsSection
        .getByRole("textbox", { name: "ID проекта Google Cloud", exact: true })
        .inputValue(),
      "fixture-project",
    );
    assert.equal(
      await accountsSection
        .getByRole("textbox", { name: "Регион Google Cloud", exact: true })
        .inputValue(),
      "us-central1",
    );
    const reloadedMethod = accountsSection.getByRole("combobox", {
      name: "Войти через",
      exact: true,
    });
    await reloadedMethod.click();
    await page.getByRole("option", { name: /API-ключ Gemini/ }).click();
    await accountsSection
      .getByRole("textbox", { name: "API-ключ Gemini", exact: true })
      .waitFor();
    assert.equal(
      await accountsSection
        .getByRole("heading", { name: "Учётные записи", exact: true })
        .count(),
      0,
    );
    await reloadedMethod.click();
    await page.getByRole("option", { name: /Google Agent Platform/ }).click();
    await accountsSection
      .getByRole("textbox", {
        name: "ID проекта Google Cloud (необязательно)",
        exact: true,
      })
      .waitFor();
    assert.equal(
      await accountsSection
        .getByRole("heading", { name: "Учётные записи", exact: true })
        .count(),
      0,
    );
    await reloadedMethod.click();
    await page.getByRole("option", { name: /Аккаунт Google/ }).click();
    await accountsSection
      .getByRole("heading", { name: "Учётные записи", exact: true })
      .waitFor();
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto(route);
    await post(preview.url, "settings/set", {
      patch: { themeMode: "light", uiLanguage: "ru" },
    });
    await page.reload();
    const google = page.getByRole("button", {
      name: "Войти через Google",
      exact: true,
    });
    await google.waitFor();
    await page.locator("[data-composer-field]").screenshot({
      path: path.join(shots, "signed-out-light-ru.png"),
      animations: "disabled",
    });
    const rejectSignIn = (route) =>
      route.request().postDataJSON().action === "sign-in-active"
        ? route.fulfill({
            status: 400,
            json: { error: "The macOS Antigravity Keychain entry is invalid" },
          })
        : route.fallback();
    await page.route("**/api/accounts/manage", rejectSignIn);
    await google.click();
    const composerFeedback = page.locator("[data-composer-field]");
    await composerFeedback.getByRole("alert").filter({
      hasText: "Не удалось войти. Попробуйте ещё раз.",
    }).waitFor();
    assert.equal(await composerFeedback.getByText(/связк.*ключей|macOS/i).count(), 0);
    await composerFeedback.screenshot({
      path: path.join(shots, "chat-sign-in-error-light-ru.png"),
      animations: "disabled",
    });
    await page.unroute("**/api/accounts/manage", rejectSignIn);
    await google.click();
    const inlineLogin = page.locator("[data-antigravity-sign-in-flow]");
    await inlineLogin.waitFor();
    await inlineLogin
      .getByRole("textbox", {
        name: "Код входа Google или URL обратного вызова",
      })
      .waitFor();
    await page.screenshot({
      path: path.join(shots, "chat-sign-in-inline-ru.png"),
      animations: "disabled",
    });
    await inlineLogin
      .getByRole("textbox", {
        name: "Код входа Google или URL обратного вызова",
      })
      .fill("fixture-code");
    await inlineLogin
      .getByRole("button", { name: "Продолжить", exact: true })
      .click();
    await inlineLogin.waitFor({ state: "detached" });
    let completedSignIn;
    for (let attempt = 0; attempt < 30; attempt++) {
      completedSignIn = await post(preview.url, "accounts/manage", {
        provider: "antigravity",
        action: "pending-sign-in",
      });
      if (
        completedSignIn.phase === "signed-in" ||
        completedSignIn.phase === "failed"
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.equal(
      completedSignIn.phase,
      "signed-in",
      JSON.stringify(completedSignIn),
    );
    await page.locator(".shell-status").waitFor();
    await page
      .getByRole("button", { name: "Использование", exact: true })
      .locator('[data-provider="antigravity"]').getByText(/^67%/).first()
      .waitFor();
    await post(preview.url, "settings/set", {
      patch: { themeMode: "dark", uiLanguage: "en" },
    });
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.getByPlaceholder("Search models…").fill("small");
    const signedInModel = page.getByRole("option", {
      name: "Gemini 4 Carbon",
      exact: true,
    });
    await signedInModel.waitFor();
    assert.equal(await signedInModel.getAttribute("data-value"), "small");
    await page.keyboard.press("Escape");
    await post(preview.url, "settings/set", {
      patch: { themeMode: "dark", uiLanguage: "ru" },
    });
    await page.goto(
      preview.url + "/#screen=settings&sec=accounts&target=antigravity",
    );
    const signedInAccounts = page.locator("section#antigravity");
    await signedInAccounts.waitFor();
    await signedInAccounts
      .getByText("saved@antigravity.example.test", { exact: true })
      .waitFor();
    assert.equal(
      await signedInAccounts
        .getByText("saved@antigravity.example.test", { exact: true })
        .count(),
      1,
    );
    assert.equal(
      await signedInAccounts
        .getByText("Вход не выполнен", { exact: true })
        .count(),
      0,
    );
    assert.equal(
      await signedInAccounts.locator('[aria-pressed="true"]').count(),
      1,
    );
    await page.setViewportSize({ width: 1440, height: 1100 });
    const savedAccountBounds = await signedInAccounts.boundingBox();
    await page.screenshot({
      path: path.join(shots, "accounts-saved-active-ru.png"),
      animations: "disabled",
      clip: {
        x: Math.max(0, savedAccountBounds.x - 12),
        y: Math.max(0, savedAccountBounds.y - 12),
        width: savedAccountBounds.width + 24,
        height: savedAccountBounds.height + 24,
      },
    });
    await post(preview.url, "settings/set", {
      patch: { themeMode: "dark", uiLanguage: "en" },
    });
    await page.goto(route);
    await fs.rm(path.join(dir, "fixture-account"));
    await fs.rm(
      path.join(dir, ".gemini", "antigravity-cli", "antigravity-oauth-token"),
    );
    await page.reload();
    await signIn.waitFor();
    await page.goto(preview.url + "/#screen=settings&sec=agents");
    const summary = page.locator(".provider-summary").filter({hasText:"Antigravity"});
    await summary.click();
    await page.getByRole("heading", { name: agent.name, level: 1, exact: true }).waitFor();
    await page.locator("section#antigravity").getByRole("heading", { name: "Sign-in methods" }).waitFor();
    assert.equal(await page.locator('.settings-dialog img[alt="Antigravity"]').count(), 1);
    const refreshAccounts = page.getByRole("button", { name: "Refresh accounts", exact: true });
    await refreshAccounts.click();
    await refreshAccounts.locator("svg.animate-spin").waitFor();
    assert.equal(await refreshAccounts.getAttribute("aria-busy"), "true");
    assert.equal(await refreshAccounts.isDisabled(), true);
    assert.equal(await refreshAccounts.locator("svg").evaluate((icon) => getComputedStyle(icon).animationName), "spin");
    await refreshAccounts.locator("svg.animate-spin").waitFor({ state: "detached" });
    assert.equal(await refreshAccounts.isEnabled(), true);
    const row = page.locator('[data-agent-row="antigravity"]').getByRole("button", { name: agent.name, exact: true });
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await page.getByRole("button", { name: "Sign-in options" }).waitFor();
    await fs.writeFile(
      path.join(dir, "fixture-account"),
      "signed in from the CLI",
    );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page
      .getByText("Sign in required", { exact: true })
      .waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Close settings" }).click();
    await page
      .getByRole("button", { name: "Usage", exact: true })
      .locator('[data-provider="antigravity"]').getByText(/^67%/).first()
      .waitFor();
    await page.goto(preview.url + "/#screen=settings&sec=agents");
    await summary.click();
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    const discoveryRefresh = page
      .getByRole("button", { name: /^Refresh(ing…)?$/ })
      .first();
    await discoveryRefresh.click();
    await discoveryRefresh.locator("svg.animate-spin").waitFor();
    assert.equal(await discoveryRefresh.getAttribute("aria-busy"), "true");
    assert.equal(
      await discoveryRefresh
        .locator("svg")
        .evaluate((icon) => getComputedStyle(icon).animationName),
      "spin",
    );
    await discoveryRefresh.screenshot({
      path: path.join(shots, "agent-refresh.png"),
    });
    await discoveryRefresh
      .locator("svg.animate-spin")
      .waitFor({ state: "detached" });
    const card = page.locator('[data-agent-row="antigravity"]');
    await card.screenshot({ path: path.join(shots, "settings.png") });
    const permissionSaved = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/settings/set") &&
        response.request().postDataJSON().patch.agentPermissionOverrides?.[
          agent.id
        ] === "own",
    );
    await card
      .getByRole("button", {
        name: "Remove --dangerously-skip-permissions",
        exact: true,
      })
      .click();
    await card
      .getByRole("combobox", { name: "Permissions" })
      .getByText("Antigravity settings", { exact: true })
      .waitFor();
    assert.ok((await permissionSaved).ok());
    assert.equal(
      (await post(preview.url, "settings/get")).agentPermissionOverrides[
        agent.id
      ],
      "own",
    );
    await card.getByRole("combobox", { name: "Permissions" }).click();
    await page.getByRole("option", { name: /^Same as all agents/ }).click();
    await card
      .getByRole("button", {
        name: "Remove --dangerously-skip-permissions",
        exact: true,
      })
      .waitFor();
    for (const [label, text] of [
      ["Arguments", "--fixture-option"],
      ["Environment variables", "EDITOR_PROFILE=demo"],
    ]) {
      const field = card.getByRole("textbox", { name: label });
      await field.fill(text);
      await field.press("Enter");
      if (label === "Arguments")
        await card
          .getByRole("button", { name: "Remove " + text, exact: true })
          .waitFor();
      else
        await card
          .getByRole("button", { name: "Reset environment variables" })
          .waitFor();
    }
    await card.getByRole("combobox", { name: "Reasoning effort" }).click();
    await page.getByRole("option", { name: "High", exact: true }).click();
    await card.getByRole("button", { name: "Remove --effort high" }).waitFor();
    await page.reload();
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await card
      .getByRole("button", { name: "Reset environment variables" })
      .waitFor();
    await page.goto(route);
    const modelButton = page.getByRole("button", {
      name: "Model",
      exact: true,
    });
    await modelButton.click();
    const largeModel = page.getByRole("option", {
      name: "Gemini 4 Neon",
      exact: true,
    });
    await largeModel.waitFor();
    assert.equal(
      await page.getByRole("option", { name: /^More models/ }).count(),
      0,
    );
    assert.equal(
      await page
        .getByRole("option", { name: "Orchestrator (Argon)", exact: true })
        .count(),
      1,
    );
    assert.equal(
      await page
        .getByRole("option", { name: "Gemini 4 Hydrogen", exact: true })
        .count(),
      1,
    );
    assert.equal(
      await page
        .getByRole("option", { name: "Claude Sonnet 5.5", exact: true })
        .count(),
      1,
    );
    await page.screenshot({
      path: path.join(shots, "model-picker.png"),
      animations: "disabled",
    });
    const search = page.getByPlaceholder("Search models");
    await search.fill("GPT-6.1 Terra");
    await page
      .getByText("No models match your search.", { exact: true })
      .waitFor();
    await search.fill("");
    await largeModel.waitFor();
    await page.evaluate(
      ({ repo, id }) => {
        localStorage.setItem(
          `agent-draft:${repo}:${id}`,
          JSON.stringify({
            prompt: "Review this workspace",
            route: { provider: "codex", model: "gpt-6.1-terra" },
          }),
        );
      },
      { repo: thread.repo, id: thread.id },
    );
    await page.reload();
    await composer
      .getByText("Review this workspace", { exact: true })
      .waitFor();
    await modelButton.click();
    await largeModel.waitFor();
    assert.match(await modelButton.innerText(), /^Gemini 4 Neon\b/);
    const effortGroup = page.getByRole("radiogroup", {
      name: "Reasoning effort",
    });
    await effortGroup
      .getByRole("radio", { name: "Extra high", exact: true })
      .waitFor();
    assert.deepEqual(await effortGroup.getByRole("radio").allTextContents(), [
      "Low",
      "Med",
      "High",
      "XHigh",
    ]);
    await effortGroup
      .getByRole("radio", { name: "Extra high", exact: true })
      .click();
    await composer.fill("Review this workspace");
    await composer.press("Enter");
    await page
      .getByRole("region", { name: "Approval request" })
      .getByRole("button", { name: /^Allow(?:\s|$)/ })
      .click();
    await page
      .locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", {
        hasText: "Permission granted for large",
      })
      .waitFor();
    const saved = JSON.parse(
      await fs.readFile(path.join(dir, "turn-options.json"), "utf8"),
    );
    assert.deepEqual(Object.fromEntries(saved.options), {
      model: "large",
      mode: "default",
      reasoning: "xhigh",
    });
    assert.equal(saved.environment, "demo");
    assert.ok(saved.args.includes("--fixture-option"));
    assert.equal(
      (await post(preview.url, "thread/get", { id: thread.id })).thread
        .provider,
      agent.id,
    );
    const warmLogin = path.join(dir, "keep-acp-login");
    await fs.writeFile(warmLogin, "");
    await fs.rm(path.join(dir, "fixture-account"));
    await composer.fill("Continue in the open ACP session");
    await composer.press("Enter");
    await page
      .getByRole("region", { name: "Approval request" })
      .getByRole("button", { name: /^Allow(?:\s|$)/ })
      .click();
    await page
      .locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", {
        hasText: "Permission granted for large",
      })
      .nth(1)
      .waitFor();
    const refreshUsage = page.getByRole("button", { name: "Refresh usage", exact: true });
    await refreshUsage.click();
    await signIn.waitFor();
    assert.equal(await page.getByText("Error: Sign in to Antigravity to read usage").count(), 0);
    assert.equal((await post(preview.url, "usage/read", { provider: agent.id })).signInRequired, true);
    await fs.rm(warmLogin);
    await fs.writeFile(path.join(dir, "fixture-account"), "signed in from the CLI");
    await refreshUsage.click();
    await signIn.waitFor({ state: "hidden" });
    await fs.rm(path.join(dir, "fixture-account"));
    await composer.fill("Continue after sign-out");
    await composer.press("Enter");
    await page.getByText("Antigravity is not signed in.", { exact: true }).waitFor();
    assert.equal(await page.getByText(/"code":-32000/).count(), 0);
    const failed = await post(preview.url, "thread/get", { id: thread.id });
    const failure = failed.items.findLast((item) => item.kind === "error");
    assert.equal(failure.payload.code, "auth_required");
    assert.equal(failure.payload.failureKind, "notSignedIn");
    await signIn.waitFor();
    await page.locator("[data-composer-field]").screenshot({
      path: path.join(shots, "chat-sign-in-required-dark.png"),
      animations: "disabled",
    });
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("heading", { name: "Antigravity", exact: true }).waitFor();
    assert.match(page.url(), /sec=accounts&target=antigravity/);
    await fs.writeFile(path.join(dir, "fixture-account"), "signed in from the CLI");
    await page.goBack();
    await page.getByRole("tab", { name: thread.title, exact: true, selected: true }).waitFor();
    await signIn.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page
      .getByRole("option", { name: "Claude Sonnet 5.5", exact: true })
      .click();
    assert.deepEqual(await effortGroup.getByRole("radio").allTextContents(), [
      "Low",
      "Med",
      "High",
      "XHigh",
    ]);
    await effortGroup
      .getByRole("radio", { name: "Extra high", exact: true })
      .click();
    await composer.fill("Continue with Sonnet");
    await composer.press("Enter");
    await page
      .getByRole("region", { name: "Approval request" })
      .getByRole("button", { name: /^Allow(?:\s|$)/ })
      .click();
    await page
      .locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", {
        hasText: "Permission granted for sonnet:xhigh",
      })
      .waitFor();
    const sonnet = JSON.parse(
      await fs.readFile(path.join(dir, "turn-options.json"), "utf8"),
    );
    assert.deepEqual(Object.fromEntries(sonnet.options), {
      model: "sonnet:xhigh",
      mode: "default",
    });
    const status = page.getByLabel("Status bar", { exact: true });
    await status.waitFor();
    const usage = status.getByRole("button", { name: "Usage", exact: true });
    await usage.click();
    const menu = page.getByRole("menu", { name: "Usage", exact: true });
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).waitFor();
    await menu.getByText("· Pro Lite", { exact: false }).waitFor();
    await menu.screenshot({ path: path.join(shots, "usage.png") });
    const agyRow = menu.getByRole("menuitem", { name: "Antigravity usage" });
    const panel = page.getByRole("menu", {
      name: "Antigravity usage",
      exact: true,
    });
    const weekly = panel.getByRole("meter", {
      name: "Gemini · Weekly",
      exact: true,
    });
    await agyRow.hover();
    await weekly.waitFor();
    assert.equal(await weekly.getAttribute("aria-valuenow"), "67");
    assert.deepEqual(
      await panel
        .getByRole("meter")
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))),
      [
        "Gemini · Weekly",
        "Gemini · 5h",
        "Claude/GPT · Weekly",
        "Claude/GPT · 5h",
      ],
    );
    await panel.getByText("Updated just now", { exact: true }).waitFor();
    assert.equal(await panel.getByText(/Resets now/).count(), 2);
    await panel.evaluate((el) =>
      Promise.all(el.getAnimations().map((anim) => anim.finished)),
    );
    const parentBox = await menu.boundingBox();
    const panelBox = await panel.boundingBox();
    assert.equal(Math.round(panelBox.width), 440);
    assert.ok(panelBox.x >= parentBox.x + parentBox.width - 1);
    const left = Math.floor(parentBox.x),
      top = Math.floor(Math.min(parentBox.y, panelBox.y));
    await page.screenshot({
      path: path.join(shots, "usage-hover.png"),
      animations: "disabled",
      clip: {
        x: left,
        y: top,
        width: Math.ceil(panelBox.x + panelBox.width - left),
        height: Math.ceil(
          Math.max(
            parentBox.y + parentBox.height,
            panelBox.y + panelBox.height,
          ) - top,
        ),
      },
    });
    const toggle = panel.getByRole("menuitem", {
      name: "Switch quota display",
    });
    await toggle.click();
    assert.equal(await weekly.getAttribute("aria-valuenow"), "33");
    await toggle.click();
    await menu.getByRole("menuitem", { name: "Codex usage" }).click();
    await page
      .getByRole("menu", { name: "Codex usage", exact: true })
      .getByRole("meter", { name: "Weekly" })
      .waitFor();
    await agyRow.focus();
    await page.keyboard.press("ArrowRight");
    await weekly.waitFor();
    await page.keyboard.press("ArrowLeft");
    const compactHeight = (await menu.boundingBox()).height;
    await menu.getByRole("radio", { name: "Detailed", exact: true }).click();
    const windows = menu.getByRole("group", {
      name: "Antigravity quota windows",
    });
    await windows
      .getByText("Gemini models · Five hour limit", { exact: true })
      .waitFor();
    assert.ok((await menu.boundingBox()).height > compactHeight);
    await menu.screenshot({ path: path.join(shots, "usage-detailed.png") });
    await status.click({ position: { x: 2, y: 12 } });
    await menu.waitFor({ state: "detached" });
    await usage.getByText("28% 6d 19h", { exact: true }).waitFor();
    const agySegment = usage.locator('[data-provider="antigravity"]');
    assert.deepEqual(
      await agySegment.locator("[data-quota-group]").allTextContents(),
      ["Gemini", "Claude/GPT"],
    );
    assert.match(
      await agySegment.innerText(),
      /Gemini\s*0% 5h\s*·\s*67% wk\s*Claude\/GPT\s*0% 5h\s*·\s*0% wk/,
    );
    const bars = usage.locator(".usage-footer-meter");
    assert.deepEqual(
      await bars.evaluateAll((els) =>
        els.map((el) => [el.clientWidth, el.clientHeight]),
      ),
      [
        [52, 4],
        [52, 4],
        [52, 4],
      ],
    );
    await page.mouse.move(800, 360);
    await status.screenshot({ path: path.join(shots, "footer-detailed.png") });
    await page.setViewportSize({ width: 620, height: 820 });
    await page.waitForFunction(() => {
      const usage = document.querySelector('button[aria-label="Usage"]');
      const right = document.querySelector(".shell-status-right");
      return usage && right && usage.getBoundingClientRect().right <= right.getBoundingClientRect().left;
    });
    await usage.click();
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).hover();
    await weekly.waitFor();
    await page.keyboard.press("Escape");
    if (await menu.isVisible()) await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 820 });
    await usage.getByText("28% 6d 19h", { exact: true }).waitFor();
    await page.reload();
    await usage.click();
    assert.equal(
      await menu
        .getByRole("radio", { name: "Detailed" })
        .getAttribute("aria-checked"),
      "true",
    );
    await menu
      .getByText("Gemini models · Weekly", { exact: false })
      .first()
      .waitFor();
    await menu.getByRole("radio", { name: "Compact", exact: true }).click();
    await menu.getByRole("menuitem", { name: "Switch quota display" }).click();
    await menu.getByText("33%", { exact: true }).waitFor();
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).hover();
    await page
      .locator('[data-slot="dropdown-menu-sub-content"]')
      .getByRole("meter", { name: "Gemini · Weekly" })
      .waitFor();
    await page.keyboard.press("Escape");
    if (await menu.isVisible()) await page.keyboard.press("Escape");
    const refresh = status.getByRole("button", { name: "Refresh usage" });
    await refresh.click();
    const spinning = refresh.locator("svg.animate-spin");
    await spinning.waitFor();
    assert.equal(await refresh.isDisabled(), true);
    assert.equal(
      await spinning.evaluate((el) => getComputedStyle(el).animationName),
      "spin",
    );
    await status.screenshot({ path: path.join(shots, "refresh.png") });
    await spinning.waitFor({ state: "detached" });
    assert.equal(await refresh.isEnabled(), true);
    const stats = await post(preview.url, "stats/read", {
      days: 7,
      provider: "antigravity",
    });
    assert.equal(stats.windows[0].usedPercent, 67);
    await usage.click();
    await menu
      .getByRole("menuitem", { name: "Usage details & history" })
      .click();
    await page
      .getByRole("heading", { name: "Stats & Usage", exact: true })
      .waitFor();
    await page.getByRole("button", { name: "Close settings" }).click();
    await usage.click();
    await menu.getByRole("menuitem", { name: "Manage Accounts…" }).click();
    await page
      .getByRole("heading", { name: "AI Provider Accounts", exact: true })
      .waitFor();
    await page.getByRole("button", { name: "Close settings" }).click();
    let profileSignIn = await post(preview.url, "accounts/manage", {
      provider: "antigravity",
      action: "add-and-sign-in",
      name: "Personal",
    });
    assert.equal(profileSignIn.phase, "waiting");
    for (let attempt = 0; attempt < 30 && !profileSignIn.url; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      profileSignIn = await post(preview.url, "accounts/manage", {
        provider: "antigravity",
        action: "sign-in-status",
        id: profileSignIn.id,
      });
    }
    assert.ok(profileSignIn.url);
    await post(preview.url, "accounts/manage", {
      provider: "antigravity",
      action: "sign-in-answer",
      id: profileSignIn.id,
      text: "fixture-code",
    });
    for (let attempt = 0; attempt < 30; attempt++) {
      profileSignIn = await post(preview.url, "accounts/manage", {
        provider: "antigravity",
        action: "sign-in-status",
        id: profileSignIn.id,
      });
      if (
        profileSignIn.phase === "signed-in" ||
        profileSignIn.phase === "failed"
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.equal(
      profileSignIn.phase,
      "signed-in",
      JSON.stringify(profileSignIn),
    );
    const accountList = await post(preview.url, "accounts/manage", {
      provider: "antigravity",
      action: "list",
    });
    const managed = accountList.accounts.find(
      (account) => account.id === profileSignIn.accountId,
    );
    assert.ok(managed, JSON.stringify(accountList));
    assert.equal(managed.name, "Personal");
    assert.equal(accountList.active.antigravity, managed.id);
    const loginCommand = await post(preview.url, "accounts/manage", {
      provider: "antigravity",
      action: "login-command",
      id: managed.id,
    });
    assert.match(loginCommand, /AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true/);
    await page.reload();
    await usage.click();
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).hover();
    await page.getByRole("menuitem", { name: "Personal", exact: true }).click();
    const login = await post(preview.url, "agent/browser-sign-in", {
      provider: agent.id,
      authMethod: "test",
    });
    assert.ok(login.ok);
    assert.ok(
      (
        await post(preview.url, "usage/read", {
          provider: "antigravity",
          action: "refresh",
        })
      ).windows.some((w) => w.usedPercent === 20),
    );
    await fs.rm(path.join(dir, "turn-options.json"));
    await fs.rm(path.join(dir, "agy-login-subject.log"), { force: true });
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, new URL(route).hash);
    await page
      .getByRole("tab", { name: "Smoke review", exact: true, selected: true })
      .waitFor();
    await page
      .locator(
        '[data-native-chat-prompt-editor][contenteditable="true"]:not([data-parked] *, .chat-layer[inert] *):visible',
      )
      .waitFor();
    await composer.fill("Continue the original conversation");
    await composer.press("Enter");
    await page
      .getByRole("region", { name: "Approval request" })
      .getByRole("button", { name: /^Allow(?:\s|$)/ })
      .click();
    assert.equal(
      JSON.parse(await fs.readFile(path.join(dir, "turn-options.json"), "utf8"))
        .environment,
      "demo",
    );
    assert.equal(
      (
        await fs.readFile(path.join(dir, "agy-login-subject.log"), "utf8")
      ).trim(),
      "personal-agy-subject",
    );
    await usage.click();
    await menu.getByRole("menuitem", { name: "Antigravity usage" }).hover();
    await page
      .locator('[data-slot="dropdown-menu-sub-content"]')
      .getByRole("menuitem", { name: "System default" })
      .click();
    const original = await post(preview.url, "usage/read", {
      provider: "antigravity",
      action: "refresh",
    });
    assert.equal(original.account, "");
    assert.equal(original.windows[0].usedPercent, 67);
    await usage.click();
    await agyRow.hover();
    await panel.getByRole("menuitem", { name: "Disable usage" }).click();
    await agySegment.waitFor({ state: "detached" });
    await page.reload();
    await usage.getByText(/^72%/).first().waitFor();
    assert.equal(await agySegment.count(), 0);
    assert.ok(
      (await post(preview.url, "settings/get")).hiddenStatusSegments.includes(
        "antigravity",
      ),
    );

    await post(preview.url, "settings/set", { patch: { uiLanguage: "ru" } });
    await openWorkspaceChat(page, preview.url, workspace, {
      title: "Antigravity",
      provider: agent.id,
      model: "large",
    });
    await page.reload();
    const localizedModel = page.getByRole("button", {
      name: "Модель",
      exact: true,
    });
    await localizedModel.click();
    await page.getByRole("radio", { name: "Средняя", exact: true }).click();
    await localizedModel.click();
    await page.getByPlaceholder("Найти модель…").waitFor();
    await page
      .getByRole("radio", { name: "Средняя", exact: true, checked: true })
      .waitFor();
    await page.screenshot({
      path: path.join(shots, "model-picker-ru.png"),
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    const localizedComposer = page.locator(
      "[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible",
    );
    await localizedComposer.fill("Hit the quota");
    await localizedComposer.press("Enter");
    const limitTitle = page.getByText("Antigravity достиг лимита", {
      exact: true,
    });
    await limitTitle.waitFor();
    await page.getByText(/^Авто(?: в|: [а-я]{2},?) \d{1,2}:\d{2}$/i).waitFor();
    assert.equal(
      await page
        .locator("[data-native-chat-message-author='agent']:not([data-parked] *, .chat-layer[inert] *):visible", {
          hasText: "Individual quota reached",
        })
        .count(),
      0,
    );
    await page
      .getByRole("button", {
        name: "Действия при достижении лимита",
        exact: true,
      })
      .click();
    for (const item of [
      "Передать агенту",
      "Показать подробности",
      "Копировать ошибку",
      "Настройки автопродолжения…",
    ])
      await page.getByRole("menuitem", { name: item, exact: true }).waitFor();
    await page.screenshot({
      path: path.join(shots, "usage-limit-menu-ru.png"),
      animations: "disabled",
    });
    await page
      .getByRole("menuitem", { name: "Передать агенту", exact: true })
      .click();
    const handoff = page.getByRole("dialog", {
      name: "Передать другому агенту",
    });
    await handoff
      .getByText("От Antigravity · Antigravity · оригинал не меняется", {
        exact: true,
      })
      .waitFor();
    await handoff
      .getByRole("button", { name: "Агент", exact: true })
      .getByText(/\(Чат\)/)
      .waitFor();
    await handoff
      .getByRole("combobox", { name: "Контекст" })
      .getByText("Последнее состояние (рекомендуется)")
      .waitFor();
    await handoff.getByRole("combobox", { name: "Контекст" }).click();
    await page.getByRole("option", { name: "Полная расшифровка" }).click();
    await handoff
      .getByText("Медленнее и расходует больше лимита тарифа или кредитов API.")
      .waitFor();
    await handoff
      .getByRole("button", { name: "Начать сессию", exact: true })
      .waitFor();
    await page.screenshot({
      path: path.join(shots, "handoff-ru.png"),
      animations: "disabled",
    });
    await handoff.getByRole("button", { name: "Отмена", exact: true }).click();
    await handoff.waitFor({ state: "detached" });
    await page
      .getByRole("button", {
        name: "Действия при достижении лимита",
        exact: true,
      })
      .click();
    await page
      .getByRole("menuitem", { name: "Показать подробности", exact: true })
      .click();
    await page
      .getByText(/Individual quota reached\. .*Resets in 2h45m28s\./)
      .waitFor();
    await page.screenshot({
      path: path.join(shots, "usage-limit-details-ru.png"),
      animations: "disabled",
    });

    await post(preview.url, "settings/set", { patch: { uiLanguage: "en" } });
    await checkPendingCatalog(browser, preview.url, workspace);
    console.log(
      "Antigravity discovery, authentication, chat, approval, quotas and refresh animation passed",
    );
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
