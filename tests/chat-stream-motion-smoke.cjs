const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, post } = require("./lib/workspace-smoke.cjs");

const paragraph = "The registry shows the state of every row, and the colour depends on its code. ".repeat(4).trim();
const rows = Array.from({ length: 14 }, (_, i) =>
  `| Field ${i + 1} | \`x-header-${i + 1}\` | ${i % 3 ? "Short note" : "A longer explanation that wraps to another line in a narrow column of the table"} |`,
);
const answer = [
  ...Array.from({ length: 5 }, (_, i) => `Paragraph ${i + 1}. ${paragraph}`),
  "The list follows:\n- first item\n- second item",
  "1. `loose` item one\n\n2. loose item two\n\n3. loose item three",
  ["| Field | Header | Source |", "| --- | --- | --- |", ...rows].join("\n"),
  ...Array.from({ length: 3 }, (_, i) => `Closing ${i + 1}. ${paragraph}`),
  "MOTION_END",
].join("\n\n");

async function smoke() {
  const preview = await startTempPreview("soviff-chat-motion-");
  const { dir, url } = preview;
  const repo = path.join(dir, "motion-fixture");
  const binary = path.join(dir, "fakeagent");
  const scenario = path.join(dir, "scenario.jsonl");
  let browser;
  try {
    await fs.mkdir(repo);
    execFileSync("git", ["init", "-qb", "main", repo]);
    execFileSync("go", ["build", "-o", binary, "./cmd/fakeagent"], { cwd: "apps/desktop" });
    const steps = [];
    for (let i = 0; i < answer.length; i += 23) {
      steps.push({ op: "text_delta", text: answer.slice(i, i + 23) }, { op: "sleep", ms: 45 });
    }
    await fs.writeFile(scenario, steps.map((step) => JSON.stringify(step)).join("\n") + "\n");
    await post(url, "agent/configure", {
      agent: { providers: [{ id: "fake", kind: "fake", name: "Test", binary, scenario, model: "fake-pro" }] },
    });
    await post(url, "settings/set", { patch: { uiLanguage: "en" } });
    browser = await playwright[process.env.REVIEW_BROWSER === "chromium" ? "chromium" : "webkit"].launch();
    const page = await browser.newPage({ viewport: { width: 1100, height: 640 } });
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const { composer } = await openChat(page, url, repo, { provider: "fake" });
    await page.evaluate(() => {
      window.motion = [];
      let previous;
      const shown = new Map();
      const alphaOf = (el, root) => {
        const color = getComputedStyle(el).color.match(/(?:rgba\(.*,|\/)\s*([\d.]+)\)$/);
        let alpha = color ? Number(color[1]) : 1;
        for (; el && el !== root; el = el.parentElement) alpha *= Number(getComputedStyle(el).opacity);
        return alpha;
      };
      const dimmedAgain = (root) => {
        const dimmed = [];
        if (!root) return dimmed;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let offset = 0;
        while (walker.nextNode()) {
          const text = walker.currentNode.textContent.replace(/\s+/g, "");
          if (!text) continue;
          const alpha = alphaOf(walker.currentNode.parentElement, root);
          const last = offset + text.length - 1;
          for (const at of [offset, last]) {
            if (alpha < (shown.get(at) ?? 0) - 0.3) dimmed.push(text.slice(0, 24));
            shown.set(at, Math.max(alpha, shown.get(at) ?? 0));
          }
          offset += text.length;
        }
        return dimmed;
      };
      const tick = () => {
        const feed = [...document.querySelectorAll("[data-native-chat-scroll]")].find((el) => el.clientHeight);
        const blocks = feed?.querySelectorAll(".native-chat-markdown p");
        const anchor = blocks?.[0];
        if (anchor) {
          const top = anchor.getBoundingClientRect().top;
          if (previous?.anchor === anchor) {
            window.motion.push({
              move: top - previous.top,
              width: feed.clientWidth,
              pipes: [...blocks].some((el) => /^\s*\|/.test(el.textContent)),
              headings: feed.querySelectorAll(".native-chat-markdown :is(h1, h2)").length,
              fading: [...feed.querySelectorAll("[data-word]")].filter((el) => {
                const alpha = getComputedStyle(el).color.match(/(?:rgba\(.*,|\/)\s*([\d.]+)\)$/);
                return alpha && Number(alpha[1]) > 0 && Number(alpha[1]) < 1;
              }).length,
              dimmed: dimmedAgain([...feed.querySelectorAll(".native-chat-markdown")].at(-1)),
              at: performance.now(),
              jump: !!document.querySelector('[data-native-chat-jump-latest][data-shown="true"]'),
            });
          }
          previous = { anchor, top };
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await composer.fill("Stream a table");
    await composer.press("Enter");
    if (process.env.CHAT_MOTION_SCREENSHOT) {
      await page.locator("[data-native-chat-scroll] td").nth(12).waitFor();
      await page.screenshot({ path: process.env.CHAT_MOTION_SCREENSHOT });
    }
    await page.getByText("MOTION_END").waitFor();
    await page.waitForTimeout(900);
    const frames = await page.evaluate(() => window.motion);
    const end = await page.locator("[data-native-chat-scroll]:not([data-parked] *, .chat-layer[inert] *):visible").last()
      .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    const wordsLeft = await page.locator("[data-word]").count();
    const report = {
      frames: frames.length,
      travelled: Math.round(frames.reduce((sum, frame) => sum - frame.move, 0)),
      largest: Math.round(Math.max(...frames.map((frame) => -frame.move))),
      over12: frames.filter((frame) => -frame.move > 12).length,
      backwards: frames.filter((frame) => frame.move > 1).length,
      largestBack: Math.round(Math.max(...frames.map((frame) => frame.move))),
      rawTable: frames.filter((frame) => frame.pipes).length,
      headings: frames.filter((frame) => frame.headings).length,
      jumpShown: frames.filter((frame) => frame.jump).length,
      fading: frames.filter((frame) => frame.fading).length,
      mostFading: Math.max(...frames.map((frame) => frame.fading)),
      slowest: Math.round(Math.max(...frames.slice(1).map((frame, i) => frame.at - frames[i].at))),
      dimmedAgain: [...new Set(frames.flatMap((frame) => frame.dimmed))].slice(0, 12),
      wordsLeft,
      end: Math.round(end),
    };
    console.log(JSON.stringify(report));
    assert.equal(new Set(frames.map((frame) => frame.width)).size, 1, "the scrollbar changed the reading width");
    assert.ok(report.travelled > 500);
    assert.ok(report.largest <= 16, "the feed moved by more than 16 px in one frame");
    assert.equal(report.backwards, 0, "the feed moved backwards");
    assert.equal(report.rawTable, 0, "table source was visible");
    assert.equal(report.headings, 0, "a list marker flashed as a heading");
    assert.equal(report.jumpShown, 0, "the jump button flashed");
    assert.ok(report.fading > report.frames / 4, "new words did not fade in");
    assert.deepEqual(report.dimmedAgain, [], "text that was already shown faded in again");
    assert.equal(report.wordsLeft, 0, "word wrappers stayed after the answer");
    assert.ok(report.end <= 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await preview.close();
  }
}

smoke().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
