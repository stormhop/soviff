const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat } = require("./lib/workspace-smoke.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function smoke() {
  const root = process.cwd();
  const desktop = path.join(root, "apps", "desktop");
  const preview = await startTempPreview("soviff-md-shiki-motion-");
  const { dir, url } = preview;
  const repo = path.join(dir, "repo");
  const screensDir = process.env.REVIEW_SCREENSHOTS || process.env.SCREENSHOT_DIR || path.join(dir, "screens");
  let browser;

  try {
    await Promise.all([
      fs.mkdir(repo, { recursive: true }),
      fs.mkdir(screensDir, { recursive: true }),
    ]);

    const git = (...args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "user.name", "Soviff Smoke");
    git("config", "user.email", "test@example.invalid");

    const sampleFile = path.join(repo, "worker.ts");
    await fs.writeFile(
      sampleFile,
      [
        "/*",
        " * Syntax worker pool",
        " * Keeps highlighting off the main thread",
        " */",
        "export interface HighlightJob {",
        "  readonly id: number;",
        "  readonly lang: string;",
        "}",
        "",
        "export function formatLabel(name: string): string {",
        '  const prefix = "lang";',
        "  return `${prefix}:${name.trim()}`;",
        "}",
        "",
      ].join("\n"),
    );
    git("add", ".");
    git("commit", "-m", "Initial");

    await fs.writeFile(
      sampleFile,
      [
        "/*",
        " * Syntax worker pool",
        " * Keeps Shiki tokenization off the main thread",
        " */",
        "export interface HighlightJob {",
        "  readonly id: number;",
        "  readonly lang: string;",
        "  readonly code: string;",
        "}",
        "",
        "export function formatLabel(name: string): string {",
        '  const prefix = "shiki";',
        "  return `${prefix}:${name.trim().toLowerCase()}`;",
        "}",
        "",
      ].join("\n"),
    );

    const goBin = process.env.GO_BIN || "/usr/local/go/bin/go";
    const fakeBin = path.join(dir, "fakeagent");
    execFileSync(goBin, ["build", "-o", fakeBin, "./cmd/fakeagent"], { cwd: desktop, stdio: "inherit" });

    const markdownReply = [
      "# Rendering Pipeline",
      "",
      "## Key Improvements",
      "",
      "1. Full GFM Markdown via `react-markdown` and `remark-gfm`.",
      "2. Grammar-accurate **Shiki** syntax highlighting in a Web Worker pool.",
      "3. Smooth animated height and View Transitions between screens.",
      "",
      "- [x] Headings, ordered lists, tables, links, blockquotes",
      "- [x] Copy button on fenced code blocks",
      "- [ ] Next roadmap milestone",
      "",
      "> Unified dark and light Shiki themes keep code blocks and diffs consistent. See [Soviff](https://soviff.dev).",
      "",
      "| Surface | Engine | Theme Pair |",
      "| --- | --- | --- |",
      "| Timeline code blocks | Shiki Worker | GitHub Dark / Light |",
      "| Inline code | `a|b` | ✅ |",
      "| Diff viewer | Shiki Worker | GitHub Dark / Light |",
      "",
      "### Example",
      "",
      "```typescript",
      "export async function highlight(code: string, lang: string) {",
      '  const target = lang || "text";',
      "  return { target, lines: code.split(\"\\n\").length };",
      "}",
      "```",
    ].join("\n");

    const delimiter = markdownReply.indexOf("| --- |") + 4;
    const codePipe = markdownReply.indexOf("a|b") + 2;
    const scenario = path.join(dir, "scenario.jsonl");
    await fs.writeFile(
      scenario,
      [
        { op: "reasoning_delta", text: "Checking markdown rendering, Shiki worker tokenization, and motion transitions." },
        { op: "command", command: "git status --short", output: " M worker.ts\n", exitCode: 0 },
        { op: "usage", input: 4200, output_tokens: 850, context: 28000, window: 200000 },
        { op: "text_delta", text: markdownReply.slice(0, 120) },
        { op: "sleep", ms: 40 },
        { op: "text_delta", text: markdownReply.slice(120, delimiter) },
        { op: "sleep", ms: 40 },
        { op: "text_delta", text: markdownReply.slice(delimiter, codePipe) },
        { op: "sleep", ms: 80 },
        { op: "text_delta", text: markdownReply.slice(codePipe) },
      ]
        .map((step) => JSON.stringify(step))
        .join("\n") + "\n",
    );

    browser = await (process.env.REVIEW_BROWSER === "webkit" ? webkit : chromium).launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
      permissions: process.env.REVIEW_BROWSER === "webkit" ? [] : ["clipboard-read", "clipboard-write"],
    });
    if (process.env.REVIEW_BROWSER === "webkit") {
      await context.addInitScript(() => {
        let copied = "";
        Object.defineProperty(navigator, "clipboard", {
          value: {
            write: async ([item]) => { copied = await (await item.getType("text/plain")).text(); },
            writeText: async text => { copied = text; },
            readText: async () => copied,
          },
        });
      });
    }
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    const post = async (route, data = {}) => {
      const response = await page.request.post(`${url}/api/${route}`, { data });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };

    await post("agent/configure", {
      agent: {
        providers: [{ id: "fake", name: "Fake agent", kind: "fake", binary: fakeBin, scenario, model: "fake-pro" }],
      },
    });
    await post("settings/set", { patch: { provider: "fake", mode: "auto", worktree: false, themeMode: "dark" } });

    const { composer } = await openChat(page, url, repo, { provider: "fake" });
    await composer.and(page.locator('[contenteditable="true"]')).waitFor();
    await composer.fill("Summarize the rendering pipeline");
    await composer.press("Enter");

    await page.locator(".native-chat-markdown h1", { hasText: "Rendering Pipeline" }).waitFor();
    await page.locator(".native-chat-markdown h2", { hasText: "Key Improvements" }).waitFor();
    await page.locator(".native-chat-markdown h3", { hasText: "Example" }).waitFor();
    await page.locator(".native-chat-markdown ol li").first().waitFor();
    assert.equal(await page.locator(".native-chat-markdown [role=checkbox][disabled]").count(), 3);
    await page.locator(".native-chat-markdown blockquote a[href='https://soviff.dev'][target='_blank']").waitFor();
    await page.locator(".native-chat-markdown table tbody tr").first().waitFor();
    const pipeRow = page.locator(".native-chat-markdown table tbody tr").filter({ hasText: "Inline code" });
    assert.equal(await pipeRow.locator("code").innerText(), "a|b");
    assert.equal(await pipeRow.locator("td").last().innerText(), "✅");

    await page.waitForFunction(() => {
      const toks = [...document.querySelectorAll("[data-native-chat-code-block] .shiki-tok")];
      return toks.length >= 5 && toks.some((el) => el.style.getPropertyValue("--shiki-dark") && el.style.getPropertyValue("--shiki-light"));
    });

    const copyBtn = page.getByRole("button", { name: "Copy code" });
    await copyBtn.click();
    await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
    const copiedText = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copiedText.includes("export async function highlight"), copiedText);

    const worked = page.getByRole("button", { name: /Worked for/ }).first();
    assert.equal(await worked.getAttribute("aria-expanded"), "false");
    await worked.click();
    assert.equal(await worked.getAttribute("aria-expanded"), "true");
    await worked.click();
    assert.equal(await worked.getAttribute("aria-expanded"), "false");
    const token = page.locator("[data-native-chat-code-content] .shiki-tok").first();
    const color = await token.evaluate(el => getComputedStyle(el).color);
    await page.screenshot({ path: path.join(screensDir, "timeline-markdown-dark.png") });
    await post("settings/set", { patch: { darkTheme: "catppuccin-mocha" } });
    await page.locator('html[data-theme="catppuccin-mocha"]').waitFor();
    await page.waitForFunction(el => getComputedStyle(el).color === "rgb(245, 194, 231)", await token.elementHandle());
    const mocha = await token.evaluate(el => getComputedStyle(el).color);
    assert.equal(mocha, "rgb(245, 194, 231)");
    assert.notEqual(mocha, color);
    await post("settings/set", { patch: { themeMode: "light" } });
    await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
    assert.notEqual(await token.evaluate(el => getComputedStyle(el).color), color);
    const side = page.getByRole("complementary", { name: "Right sidebar" });
    const toggle = page.getByRole("button", { name: "Toggle right sidebar" });
    await toggle.click();
    await side.waitFor({ state: "hidden" });
    await toggle.click();
    await side.getByRole("button", { name: "Git", exact: true }).click();
    await side.getByRole("button", { name: "worker.ts", exact: true }).click();
    await page.locator('.workspace-tab[data-kind="diff"]').getByRole("tab", { name: "worker.ts", exact: true }).waitFor();
    const diff = page.locator(".monaco-diff-editor:visible");
    await diff.locator(".modified .view-line").first().waitFor().catch(async error => { throw Error(error.message + "\n" + await page.locator("body").ariaSnapshot()); });
    assert.match(await diff.locator(".modified .view-lines:not(.line-delete)").innerText(), /formatLabel/);
    await page.screenshot({ path: path.join(screensDir, "diff-light.png") });
    await page.getByRole("tab", { name: "Smoke review" }).click();
    await page.getByRole("heading", { name: "Rendering Pipeline" }).waitFor();
    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
    console.log(`PASS: Markdown, Shiki token themes, clipboard, disclosures and Monaco diff.`);
  } finally {
    if (browser) await browser.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
