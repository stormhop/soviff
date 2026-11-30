const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
(async () => {
  const fixture = await fs.mkdtemp(
    path.join(os.tmpdir(), "hunklo-smoke-"),
  );
  const git = (...args) =>
    execFileSync("git", ["-C", fixture, ...args], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Review Tests");
  git("config", "user.email", "test@example.invalid");
  await fs.mkdir(path.join(fixture, "src"));
  await fs.writeFile(
    path.join(fixture, "src/review.ts"),
    Array.from({ length: 20 }, (_, i) => `export const line${i} = ${i}`).join(
      "\n",
    ) + "\n",
  );
  git("add", ".");
  git("commit", "-m", "Initial fixture");
  const initial = git("rev-parse", "HEAD").toString().trim();
  await fs.writeFile(path.join(fixture, "history.txt"), "historical content\n");
  git("add", "history.txt");
  git("commit", "-m", "Add history fixture");
  git("tag", "review-fixture");
  await fs.appendFile(
    path.join(fixture, "src/review.ts"),
    "export const added = true\n",
  );
  await fs.writeFile(path.join(fixture, "README.md"), "# Review\n");
  const engine = process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium;
  const browser = await engine.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1512, height: 982 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.REVIEW_URL || "http://127.0.0.1:7421");
  await page.locator(".branch, .modal").first().waitFor();
  if (!(await page.getByRole("dialog").count()))
    await page.locator(".repo-picker").click();
  await page.getByLabel("Repository path", { exact: true }).fill(fixture);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Open repository", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Workspace tabs" })
    .getByRole("button", { name: /Changes/ })
    .click();
  await page.getByRole("button", { name: /review.ts src/ }).click();
  await page.getByLabel("Comment on new line 20", { exact: true }).click();
  await page
    .getByLabel("Comment", { exact: true })
    .fill(
      "Keep repository paths canonical before saving the review. This avoids duplicate sessions for the same folder.",
    );
  await page.getByRole("button", { name: "Add comment", exact: true }).click();
  await page
    .getByLabel("Review summary", { exact: true })
    .fill(
      "The review flow looks good. One small improvement to repository handling before we ship.",
    );
  await page.getByRole("button", { name: "Mark viewed", exact: true }).click();
  await page.getByText("Saved locally", { exact: true }).waitFor();
  await page.screenshot({ path: "/private/tmp/hunklo-split.png" });
  await page.reload();
  await page
    .getByRole("navigation", { name: "Workspace tabs" })
    .getByRole("button", { name: /Changes/ })
    .click();
  await page.getByRole("button", { name: /review.ts src/ }).click();
  await page
    .getByText(
      "Keep repository paths canonical before saving the review. This avoids duplicate sessions for the same folder.",
      { exact: true },
    )
    .waitFor();
  await page.getByRole("button", { name: "Viewed", exact: true }).waitFor();
  if (
    (await page.getByLabel("Review summary").inputValue()) !==
    "The review flow looks good. One small improvement to repository handling before we ship."
  )
    throw Error("Summary did not survive restart");
  await page.getByRole("button", { name: "Unified diff", exact: true }).click();
  await page
    .getByRole("button", { name: "Resolve comment", exact: true })
    .click();
  await page.getByText("Resolved", { exact: true }).waitFor();
  await page
    .getByRole("button", { name: "Reopen comment", exact: true })
    .click();
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export review as Markdown", exact: true })
    .click();
  const download = await downloadPromise;
  await download.saveAs("/private/tmp/hunklo-export.md");
  if (
    !(
      await fs.readFile("/private/tmp/hunklo-export.md", "utf8")
    ).includes("Keep repository paths canonical")
  )
    throw Error("Export lost comment");
  await page.getByLabel("Filter files").fill("missing-file");
  await page.getByText("No matching files").waitFor();
  await page.getByLabel("Filter files").fill("");
  await page.getByLabel("Comparison", { exact: true }).selectOption("staged");
  await page
    .getByText("No changes in this comparison", { exact: true })
    .waitFor();
  await page.getByLabel("Comparison", { exact: true }).selectOption("working");
  await page.getByRole("button", { name: /review.ts src/ }).click();
  await page.locator(".diff-table").waitFor();
  await page.getByRole("button", { name: "Toggle theme", exact: true }).click();
  await page.screenshot({ path: "/private/tmp/hunklo-light.png" });
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.screenshot({ path: "/private/tmp/hunklo-small.png" });
  await page.getByLabel("Comparison", { exact: true }).selectOption("commit");
  await page.getByRole("button", { name: /Initial fixture/ }).click();
  await page
    .locator(".diff-table")
    .getByText("line0", { exact: false })
    .first()
    .waitFor();
  if (
    !(await page.locator(".revision-picker").innerText()).includes(
      initial.slice(0, 8),
    )
  )
    throw Error("Wrong root commit selected");
  await page.getByLabel("Choose Git revisions").click();
  await page
    .getByRole("button", { name: "Compare revisions", exact: true })
    .click();
  await page.getByLabel("From revision").fill(initial);
  await page.getByLabel("To revision").fill("missing-ref");
  await page.locator(".history-modal form button").click();
  await page.locator(".history-modal .modal-error").waitFor();
  await page.getByLabel("To revision").fill("review-fixture");
  await page.locator(".history-modal form button").click();
  await page.locator(".history-modal").waitFor({ state: "hidden" });
  await page.locator(".diff-table").getByText("historical content").waitFor();
  const reviewPanel = page.getByRole("button", { name: "Toggle review panel" });
  if ((await reviewPanel.getAttribute("aria-expanded")) !== "false")
    throw Error("Empty review panel should start collapsed in a compact window");
  await reviewPanel.click();
  if (await page.getByLabel("Review summary").inputValue())
    throw Error("Working-tree notes appeared in a commit comparison");
  await page.getByLabel("Review summary").fill("Reviewed this commit range");
  await page.getByText("Saved locally", { exact: true }).waitFor();
  await fs.writeFile(path.join(fixture, "stages.txt"), "staged version\n");
  git("add", "stages.txt");
  await fs.appendFile(path.join(fixture, "stages.txt"), "worktree version\n");
  await page.getByLabel("Comparison", { exact: true }).selectOption("staged");
  await page.locator(".diff-table").getByText("staged version").waitFor();
  if (
    (await page.locator(".diff-table").innerText()).includes("worktree version")
  )
    throw Error("Unstaged edit leaked into staged comparison");
  await page.getByLabel("Comparison", { exact: true }).selectOption("unstaged");
  await page.locator(".file-item").filter({ hasText: "stages.txt" }).click();
  await page.locator(".diff-table").getByText("worktree version").waitFor();
  await page.locator(".file-item").filter({ hasText: "README.md" }).click();
  await page.locator(".diff-table").getByText("# Review").waitFor();
  await fs.writeFile(
    path.join(fixture, "long.txt"),
    Array.from({ length: 520 }, (_, i) => `row-${i}`).join("\n"),
  );
  await page.getByRole("button", { name: /Refresh changes/ }).click();
  await page.locator(".file-item").filter({ hasText: "long.txt" }).click();
  await page.getByLabel("Next diff page").click();
  await page.getByLabel("Next diff page").click();
  await page
    .locator(".diff-table")
    .getByText("row-519", { exact: true })
    .waitFor();
  await page.getByLabel("Comparison", { exact: true }).selectOption("working");
  await page.locator(".file-item").filter({ hasText: "review.ts" }).click();
  await page.getByRole("button", { name: "Viewed", exact: true }).waitFor();
  const handle = page.getByRole("separator", { name: "Resize file list" });
  await handle.focus();
  const widthBefore = await page
    .locator(".workspace .sidebar")
    .evaluate((el) => el.clientWidth);
  await handle.press("ArrowRight");
  const widthAfter = await page
    .locator(".workspace .sidebar")
    .evaluate((el) => el.clientWidth);
  if (widthAfter <= widthBefore) throw Error("File list could not be resized");
  await fs.writeFile(
    path.join(fixture, "src/review.ts"),
    Array.from(
      { length: 20 },
      (_, i) => `export const line${i} = ${i === 0 || i === 19 ? -1 : i}`,
    ).join("\n") + "\n",
  );
  await page.getByRole("button", { name: /Refresh changes/ }).click();
  await page.getByLabel("Jump to hunk").selectOption({ label: "Hunk 2 of 2" });
  await page.getByRole("button", { name: "Changed · review again" }).waitFor();
  git("mv", "history.txt", "archived.txt");
  await page.getByLabel("Comparison", { exact: true }).selectOption("staged");
  await page.locator(".file-item").filter({ hasText: "archived.txt" }).click();
  await page
    .locator(".patch-metadata")
    .getByText("rename from history.txt")
    .waitFor();
  if (await page.locator("[title]").count())
    throw Error("Native tooltips present");
  if (errors.length) throw Error(errors.join("\n"));
  console.log(
    "PASS: real Git diff, line comments, persistence after reload, summary, viewed state, resolve/reopen, Markdown export, filtering, staged/unstaged isolation, root and ranged commit reviews, large diff pagination, theme, responsive layout. No browser errors.",
  );
  await browser.close();
  await fs.rm(fixture, { recursive: true, force: true });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
