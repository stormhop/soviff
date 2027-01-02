const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { post } = require("./lib/workspace-smoke.cjs");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const profile = await fs.mkdtemp(
    path.join(os.tmpdir(), "soviff-menu-profile-"),
  );
  const preview = await startTempPreview("soviff-menu-bounds-", {
    ...process.env,
    HOME: profile,
    CODEX_HOME: path.join(profile, ".codex"),
    CLAUDE_CONFIG_DIR: path.join(profile, ".claude"),
  });
  const { dir, state, url } = preview;
  let browser, page;
  const snapshot = async (name) => {
    if (!process.env.REVIEW_SCREENSHOTS || !page) return;
    await fs.mkdir(process.env.REVIEW_SCREENSHOTS, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.REVIEW_SCREENSHOTS, name + ".png"),
      animations: "disabled",
    });
  };
  try {
    const binary = path.join(dir, "fakeagent");
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], {
      cwd: "apps/desktop",
    });
    await post(url, "agent/configure", {
      agent: {
        providers: [
          { id: "fake", kind: "fake", name: "Test", binary, model: "fake-pro" },
        ],
      },
    });
    await post(url, "settings/set", {
      patch: {
        provider: "fake",
        automaticAgent: false,
        onboarding: { done: true },
        generatedChatTitles: false,
        uiLanguage: "en",
        themeMode: "system",
      },
    });
    const projects = [];
    for (let i = 0; i < 42; i++) {
      const name =
        i === 9
          ? "Product-" + "x".repeat(115)
          : "Workspace " + String(i + 1).padStart(2, "0");
      const directory = path.join(dir, name);
      await fs.mkdir(directory);
      if (i === 0) {
        execFileSync("git", ["init", "-q", "-b", "main", directory]);
        execFileSync("git", [
          "-C",
          directory,
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.invalid",
          "commit",
          "-q",
          "--allow-empty",
          "-m",
          "Fixture",
        ]);
      }
      const project = await post(url, "project/add", { path: directory });
      const [workspace] = await post(url, "workspaces/list", {
        projectId: project.id,
      });
      projects.push({ name, workspace });
    }
    const primary = projects[0].workspace;
    const inserts = [];
    for (let i = 0; i < 22; i++) {
      const branch = "topic-" + String(i).padStart(2, "0");
      const folder = path.join(dir, branch);
      execFileSync("git", [
        "-C",
        primary.path,
        "worktree",
        "add",
        "-q",
        "-b",
        branch,
        folder,
      ]);
      const row = {
        ...primary,
        id: branch,
        kind: "worktree",
        isMain: false,
        path: await fs.realpath(folder),
        branch,
        displayName: branch,
      };
      inserts.push(
        "INSERT INTO workspaces(id,data) VALUES ('" +
          branch +
          "','" +
          JSON.stringify(row).replaceAll("'", "''") +
          "');",
      );
    }
    execFileSync("sqlite3", [path.join(state, "soviff.db")], {
      input:
        "PRAGMA trusted_schema=ON; BEGIN;" + inserts.join("\n") + "COMMIT;",
    });

    browser =
      await playwright[process.env.REVIEW_BROWSER || "chromium"].launch();
    page = await browser.newPage({
      viewport: { width: 1200, height: 760 },
      locale: "en-US",
      reducedMotion: "reduce",
      colorScheme: "light",
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const home = page.locator("[data-welcome-workspace]");
    const trigger = home.locator(".home-context-trigger").first();
    const status = page.locator(".shell-status:visible");
    const menu = page.getByRole("menu");
    const close = async (popup) => {
      await page.keyboard.press("Escape");
      await popup.waitFor({ state: "hidden" });
    };
    const checkBounds = async (popup, scroller = popup) => {
      await popup.waitFor();
      await popup.evaluate(async (el) => {
        await Promise.allSettled(
          el.getAnimations().map((animation) => animation.finished),
        );
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      });
      const rect = await popup.boundingBox();
      const bounds = await page.locator(".hk-window > .cols").boundingBox();
      const viewport = page.viewportSize();
      const stats = await scroller.evaluate((el) => ({
        height: el.clientHeight,
        scroll: el.scrollHeight,
        overscroll: getComputedStyle(el).overscrollBehaviorY,
      }));
      const detail = JSON.stringify({ rect, bounds, viewport, stats });
      assert.ok(
        await popup.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        detail,
      );
      assert.ok(rect && rect.width > 0 && rect.height > 0, detail);
      assert.ok(rect.x >= 7 && rect.y >= 7, detail);
      assert.ok(rect.x + rect.width <= viewport.width - 7, detail);
      assert.ok(rect.y + rect.height <= bounds.y + bounds.height - 7, detail);
      assert.equal(stats.overscroll, "none", detail);
      console.log(detail);
      return { rect, viewport, stats, detail };
    };
    const check = async (popup, scroller) => {
      const { rect, viewport, stats, detail } = await checkBounds(popup, scroller);
      assert.ok(rect.height <= Math.min(320, viewport.height / 2) + 1, detail);
      assert.ok(stats.scroll > stats.height && stats.height > 0, detail);
    };
    await page.goto(url + "/#/welcome?ws=" + primary.id);
    await status.waitFor();
    await trigger.click();
    await check(menu);
    await snapshot("01-projects");
    const rows = menu.getByRole("menuitem");
    assert.equal(await rows.count(), projects.length);
    await rows.first().hover();
    await page.mouse.wheel(0, 320);
    await page.waitForFunction(
      () =>
        document.querySelector('[data-slot="dropdown-menu-content"]')
          ?.scrollTop > 0,
    );
    await page.mouse.move(8, 8);
    await rows.first().focus();
    await page.keyboard.press("End");
    await page.waitForFunction(() => {
      const menu = document.querySelector(
        '[data-slot="dropdown-menu-content"]',
      );
      const last = menu.querySelectorAll('[role="menuitem"]');
      const item = last[last.length - 1];
      return (
        item === document.activeElement &&
        item.getBoundingClientRect().bottom <=
          menu.getBoundingClientRect().bottom + 1
      );
    });
    await snapshot("02-end");
    await close(menu);
    await trigger.click();
    await menu
      .getByRole("menuitem", { name: projects[1].name, exact: true })
      .click();
    await page
      .locator('[data-welcome-workspace="' + projects[1].workspace.id + '"]')
      .waitFor();
    await trigger.click();
    await menu
      .getByRole("menuitem", { name: projects[0].name, exact: true })
      .click();
    await home
      .getByRole("button", { name: "Choose workspace for new chat" })
      .click();
    await check(menu);
    await snapshot("03-workspaces");
    await menu.getByRole("menuitem", { name: "topic-21", exact: true }).click();
    await page.locator('[data-welcome-workspace="topic-21"]').waitFor();

    const chat = await post(url, "chat/create", {
      workspaceId: primary.id,
      provider: "fake",
      title: "Test menus",
    });
    await page.goto(
      url + "/#screen=workspaces&ws=" + primary.id + "&tab=chat:" + chat.id,
    );
    const header = page.locator(".workspace-tab-bar:visible").first();
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await header.getByRole("button", { name: "Switch project" }).click();
    const search = page.getByPlaceholder("Find project");
    await search.waitFor();
    const projectsPopup = page
      .locator('[data-slot="popover-content"]')
      .filter({ has: search });
    await check(projectsPopup, projectsPopup.getByRole("listbox"));
    await snapshot("04-project-search");
    await search.fill("Workspace 39");
    await projectsPopup.getByRole("option", { name: /Workspace 39/ }).waitFor();
    await close(projectsPopup);
    await header.getByRole("button", { name: "Switch workspace" }).click();
    await check(menu);
    await close(menu);
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await page.goto(url + "/#screen=settings&sec=general");
    const scope = page.getByRole("combobox", { name: "Settings scope" });
    const scopeWidth = (await scope.boundingBox()).width;
    await scope.click();
    const list = page.locator('[data-slot="select-content"]');
    const viewport = list.locator("[data-radix-select-viewport]");
    await check(list, viewport);
    assert.ok(Math.abs((await list.boundingBox()).width - scopeWidth) <= 1);
    await snapshot("04-settings");
    const settled = await viewport.evaluate((element) => {
      element.scrollTop = 0;
      return { bar: getComputedStyle(element, "::-webkit-scrollbar").display, spare: element.scrollHeight - element.clientHeight };
    });
    assert.ok(settled.spare > 0 && settled.bar === "block", "a long list has a scrollbar: " + JSON.stringify(settled));
    const edge = await list.boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height - 10);
    await page.mouse.move(edge.x + edge.width / 2 + 3, edge.y + edge.height - 8, { steps: 3 });
    await page.waitForTimeout(400);
    assert.equal(await viewport.evaluate((element) => element.scrollTop), 0, "the list must not scroll by itself");
    await page.keyboard.press("End");
    await page.waitForFunction(
      () =>
        document.querySelector("[data-radix-select-viewport]")?.scrollTop > 0,
    );
    await close(list);

    await post(url, "settings/set", { patch: { uiLanguage: "ru" } });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(url + "/#/welcome?ws=" + primary.id);
    await page.reload();
    await home
      .getByRole("button", { name: "Выбрать проект для нового чата" })
      .click();
    for (const size of [
      { width: 830, height: 530 },
      { width: 390, height: 390 },
      { width: 1280, height: 820 },
    ]) {
      await page.setViewportSize(size);
      await check(menu);
      const area = await home.locator(".chat-start").boundingBox();
      const bounds = await menu.boundingBox();
      assert.ok(
        bounds.x >= area.x + 7 &&
          bounds.x + bounds.width <= area.x + area.width - 7,
      );
      await snapshot("05-projects-ru-" + size.width);
    }
    await close(menu);

    await page.goto(
      url + "/#screen=workspaces&ws=" + primary.id + "&tab=chat:" + chat.id,
    );
    const filter = page.locator(".ws-filter");
    const filters = page.locator(".ws-filter-menu");
    const checkFilters = async () => {
      await filter.click();
      const { stats, detail } = await checkBounds(filters);
      assert.equal(stats.scroll, stats.height, detail);
      assert.equal(await filters.getByRole("menuitem", { name: /^(Свернуть|Развернуть) всё$/ }).count(), 1, detail);
    };
    await checkFilters();
    await snapshot("06-sidebar-filters");
    await filters.getByRole("menuitem", { name: "Проекты", exact: true }).hover();
    await check(page.locator('[data-slot="dropdown-menu-sub-content"]'));
    await close(filters);
    await filter.click();
    await filters.getByRole("menuitemcheckbox", { name: "Только проекты с сессиями" }).click();
    await checkFilters();
    await filters.getByRole("menuitemcheckbox", { name: "Подробный вид" }).click();
    await checkFilters();
    await page.setViewportSize({ width: 830, height: 340 });
    const small = await checkBounds(filters);
    assert.ok(small.stats.scroll > small.stats.height, small.detail);
    await filters.getByRole("menuitemcheckbox", { name: "Открытые сессии" }).hover();
    await page.mouse.wheel(0, 400);
    await page.waitForFunction(() => {
      const menu = document.querySelector(".ws-filter-menu");
      return menu.scrollTop > 0 && menu.lastElementChild.getBoundingClientRect().bottom <= menu.getBoundingClientRect().bottom;
    });
    await snapshot("07-sidebar-filters-small");
    await close(filters);
    assert.deepEqual(errors, []);
  } catch (error) {
    await snapshot("failure");
    throw error;
  } finally {
    await browser?.close();
    await preview.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
