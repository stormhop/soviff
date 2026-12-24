const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const browsers = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");

async function smoke() {
  const preview = await startTempPreview("soviff-jump-");
  let browser;
  try {
    async function post(route, data = {}) {
      const response = await fetch(preview.url + "/api/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const value = await response.json();
      assert.equal(response.status, 200, JSON.stringify(value));
      return value;
    }
    const projects = [],
      workspaces = [];
    for (const name of ["Atlas", "Notebook"]) {
      const repo = path.join(preview.dir, name);
      execFileSync("git", ["init", "-q", "-b", "main", repo]);
      await fs.writeFile(path.join(repo, "README.md"), "# " + name);
      execFileSync("git", ["-C", repo, "add", "."]);
      execFileSync("git", [
        "-C",
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-qm",
        "Initial files",
      ]);
      const p = await post("project/add", { path: repo });
      projects.push(p);
      workspaces.push((await post("workspaces/list", { projectId: p.id }))[0]);
    }
    const [atlas, notebook] = workspaces,
      repo = projects[1].path;
    const fake = path.join(preview.dir, "fakeagent");
    execFileSync(
      process.env.GO_BIN || "go",
      ["build", "-o", fake, "./cmd/fakeagent"],
      { cwd: "apps/desktop" },
    );
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            name: "Test",
            kind: "fake",
            model: "test",
            binary: fake,
          },
        ],
      },
    });
    const needs = await post("chat/create", {
      workspaceId: atlas.id,
      title: "Review keyboard navigation",
      provider: "fake",
    });
    const target = await post("chat/create", {
      workspaceId: notebook.id,
      title: "Implement file ranking",
      provider: "fake",
    });
    await post("workspace/layout/set", {
      workspaceId: notebook.id,
      layout: {
        root: { type: "leaf", groupId: "main" },
        groups: [
          {
            id: "main",
            worktreeId: notebook.id,
            activeTabId: "guide",
            tabOrder: ["guide"],
          },
        ],
        activeGroupId: "main",
        tabs: [
          {
            id: "guide",
            entityId: "README.md",
            contentType: "editor",
            label: "Project guide",
            groupId: "main",
            worktreeId: notebook.id,
            createdAt: Date.now(),
            sortOrder: 0,
          },
        ],
      },
    });
    const db = path.join(preview.state, "soviff.db");
    const sql = (query) =>
      execFileSync("sqlite3", [db], { input: query, encoding: "utf8" });
    const columns = sql("select name from pragma_table_info('threads')")
      .trim()
      .split("\n");
    const values = columns.map(
      (c) =>
        ({
          id: "'load-'||n",
          title: "'Review module '||n",
          workspace_id: "'space-'||(n%198)",
        })[c] || 't."' + c + '"',
    );
    const escaped = JSON.stringify({
      ...atlas,
      kind: "folder",
      isMain: false,
    }).replaceAll("'", "''");
    sql(
      "BEGIN; WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<197) INSERT INTO workspaces(id,data) SELECT 'space-'||n,json_set('" +
        escaped +
        "','$.id','space-'||n,'$.path',json_extract('" +
        escaped +
        "','$.path')||'/space-'||n,'$.displayName','Workspace '||n) FROM seq; WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<497) INSERT INTO threads(" +
        columns.join(",") +
        ") SELECT " +
        values.join(",") +
        " FROM threads t,seq WHERE t.id='" +
        needs.id +
        "'; UPDATE threads SET status='waiting_approval' WHERE id='" +
        needs.id +
        "'; COMMIT;",
    );
    const paths = Array.from(
      { length: 49998 },
      (_, i) => "src/module-" + String(i).padStart(5, "0") + ".ts",
    );
    const blob = execFileSync(
      "git",
      ["-C", repo, "hash-object", "-w", "--stdin"],
      { input: "", encoding: "utf8" },
    ).trim();
    execFileSync("git", ["-C", repo, "update-index", "--index-info"], {
      input: paths.map((p) => "100644 " + blob + "\t" + p + "\n").join(""),
    });
    execFileSync(
      "git",
      ["-C", repo, "update-index", "--skip-worktree", "--stdin"],
      { input: paths.join("\n") + "\n" },
    );
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "Search index",
    ]);
    await fs.writeFile(
      path.join(repo, "PaletteSearch.ts"),
      Array.from(
        { length: 55 },
        (_, i) => "export const line" + i + " = " + i + ";",
      ).join("\n"),
    );
    assert.equal(
      (await post("fs/index", { workspaceId: notebook.id })).length,
      50000,
    );
    browser = await browsers[process.env.ENGINE || "chromium"].launch();
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.goto(preview.url + "/#screen=workspaces&ws=" + atlas.id);
    await page.locator("[data-workspace-layout]").waitFor();
    await page.getByRole("img", { name: "Needs you", exact: true }).first().waitFor();
    async function open(key) {
      const elapsed = await page.evaluate(
        (key) =>
          new Promise((resolve, reject) => {
            const timeout = setTimeout(
              () => reject(new Error("Palette did not show results")),
              10000,
            );
            let shellFrame;
            const start = performance.now(),
              observer = new MutationObserver(() => {
                if (
                  shellFrame === undefined &&
                  document.querySelector(".navigation-palette")
                ) {
                  shellFrame = null;
                  requestAnimationFrame(() => {
                    shellFrame = performance.now() - start;
                  });
                }
                if (
                  document.querySelector(".navigation-palette [role=option]")
                ) {
                  observer.disconnect();
                  clearTimeout(timeout);
                  requestAnimationFrame(() =>
                    resolve({
                      shell: shellFrame,
                      ready: performance.now() - start,
                    }),
                  );
                }
              });
            observer.observe(document.body, { subtree: true, childList: true });
            window.dispatchEvent(
              new KeyboardEvent("keydown", {
                key,
                metaKey: true,
                bubbles: true,
                cancelable: true,
              }),
            );
          }),
        key,
      );
      console.log(
        key +
          " shell " +
          elapsed.shell.toFixed(1) +
          " ms, results " +
          elapsed.ready.toFixed(1) +
          " ms",
      );
      return elapsed.ready;
    }
    const dialog = page.getByRole("dialog"),
      input = dialog.getByRole("combobox");
    const visiblePanes = (count) =>
      page.waitForFunction(
        (expected) =>
          [...document.querySelectorAll("[data-tab-pane]")].filter((pane) =>
            pane.checkVisibility(),
          ).length === expected,
        count,
      );
    async function shot(name) {
      if (!process.env.REVIEW_SCREENSHOTS) return;
      for (const [width, height] of [
        [1440, 900],
        [1180, 800],
      ]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["dark", "light"]) {
          await page.evaluate((t) => {
            document.documentElement.classList.toggle("dark", t === "dark");
            document.documentElement.dataset.theme = t;
          }, theme);
          await page.screenshot({
            path: path.join(
              process.env.REVIEW_SCREENSHOTS,
              name + "-" + theme + "-" + width + ".png",
            ),
            animations: "disabled",
          });
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    assert.ok((await open("j")) < 100, "Jump open budget");
    await shot("jump-empty");
    assert.deepEqual(await dialog.locator("h3").allTextContents(), [
      "Recent Chats & Terminals",
      "Recent Workspaces",
      "Projects & Groups",
      "Open Tabs",
      "Actions & Settings",
    ]);
    const recentTitles = () =>
      dialog
        .locator('[role="option"]')
        .evaluateAll((nodes) =>
          nodes
            .slice(0, 6)
            .map((el) => el.querySelector(".result-title").textContent),
        );
    const previous = await recentTitles();
    await input.fill("BrandNewWorktree");
    await dialog.getByRole("option", { name: /Search all chats/ }).waitFor();
    assert.equal(await dialog.getByRole("option", { name: /Create worktree/ }).count(), 0);
    await page.keyboard.press("Escape");
    await page.getByRole("navigation", { name: "App navigation" }).getByRole("button", { name: "Search", exact: true }).click();
    await input.waitFor();
    await post("thread/rename", {
      id: target.id,
      title: "Implement file ranking update",
    });
    await dialog
      .getByText("Implement file ranking update", { exact: true })
      .first()
      .waitFor();
    assert.deepEqual(
      await recentTitles(),
      previous.map((title) =>
        title === "Implement file ranking" ? title + " update" : title,
      ),
    );
    await input.press("Tab");
    await page.locator("[data-slot=popover-content]").getByRole("option", { name: /Notebook/ }).click();
    assert.ok(!(await recentTitles()).includes("Review keyboard navigation"));
    await dialog
      .getByRole("button", { name: "Remove filter Notebook" })
      .click();
    await input.fill("Implement file ranking");
    await dialog
      .getByRole("option", { name: /Implement file ranking/ })
      .first()
      .waitFor();
    await shot("jump-query");
    await input.press("Shift+Enter");
    await page.waitForURL(
      (u) =>
        u.hash.includes(notebook.id) &&
        decodeURIComponent(u.hash).includes(target.id),
    );
    await visiblePanes(2);
    await page.keyboard.press("Meta+1");
    await page.waitForURL((u) => decodeURIComponent(u.hash).includes(needs.id));
    await open("j");
    await input.fill("Implement file ranking");
    await input.press("Enter");
    await page.waitForURL((u) =>
      decodeURIComponent(u.hash).includes(target.id),
    );
    assert.ok((await open("p")) < 100, "Quick Open results budget");
    await shot("quick-empty");
    await fs.writeFile(
      path.join(repo, "CreatedWhileSearching.ts"),
      "export const fresh=true;",
    );
    await input.fill("CreatedWhileSearching");
    await dialog
      .getByRole("option", { name: /CreatedWhileSearching.ts/ })
      .waitFor();
    await input.fill("pltsrch:42");
    await dialog.getByRole("option", { name: /PaletteSearch.ts/ }).waitFor();
    await shot("quick-query");
    await input.press("Shift+Enter");
    await page.locator(".monaco-editor:visible").first().waitFor();
    await visiblePanes(3);
    await page.waitForFunction(async (id) => {
      const response = await fetch("/api/workspace/layout/get", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: id }),
      });
      const layout = await response.json();
      return layout?.tabs?.some(
        (t) => t.entityId === "PaletteSearch.ts" && t.location?.line === 42,
      );
    }, notebook.id);
    await open("k");
    await shot("command-empty");
    await input.fill("New Terminal Tab");
    await dialog.getByRole("option", { name: /New Terminal Tab/ }).waitFor();
    await shot("command-query");
    await input.press("Enter");
    await page.locator(".terminal-pane:visible").waitFor();
    assert.deepEqual(
      errors.filter((e) => !e.includes("ResizeObserver loop")),
      [],
    );
  } finally {
    await browser?.close();
    await preview.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
