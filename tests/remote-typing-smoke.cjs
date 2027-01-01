const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const { startTempPreview, buildFixture } = require("./lib/temp-preview.cjs");
const decode = require("./lib/remote-qr.cjs");
const { chooseLevel } = require("./lib/remote-grants.cjs");
const { chromium, webkit } = require(
  process.env.PLAYWRIGHT_MODULE || "playwright",
);
const shots = process.env.SMOKE_SHOTS;
const keyboardHeight = 336;

async function run() {
  const preview = await startTempPreview("remote-typing-", {
    ...process.env,
    SOVIFF_SMOKE_PAIRING: "1",
  });
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  });
  try {
    const desk = await browser.newPage({
      locale: "en",
      viewport: { width: 1150, height: 1000 },
    });
    const post = async (route, data = {}) => {
      const response = await desk.request.post(preview.url + "/api/" + route, {
        data,
      });
      assert(response.ok(), route);
      return response.json();
    };
    const binary = path.join(preview.dir, "fakeagent");
    buildFixture("fakeagent", binary);
    const scenario = path.join(preview.dir, "scenario.jsonl");
    await fs.writeFile(
      scenario,
      Array.from({ length: 30 }, (_, i) =>
        [
          JSON.stringify({ op: "text_delta", text: `Reply line ${i}.\n\n` }),
          JSON.stringify({ op: "sleep", ms: 120 }),
        ].join("\n"),
      ).join("\n") + "\n",
    );
    await post("agent/configure", {
      agent: {
        providers: [
          {
            id: "fake",
            kind: "fake",
            binary,
            scenario,
            name: "Test agent",
            model: "model-one",
          },
        ],
      },
    });
    await post("settings/set", {
      patch: {
        uiLanguage: "en",
        onboarding: { done: true },
        agentWorkspaceTrustEnabled: true,
        turnUndo: false,
        provider: "fake",
        automaticAgent: false,
      },
    });
    const repo = path.join(preview.dir, "Sample");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    const project = await post("project/add", { path: repo });
    const [workspace] = await post("workspaces/list", {
      projectId: project.id,
    });
    const chat = await post("chat/create", {
      workspaceId: workspace.id,
      title: "Long chat",
      provider: "fake",
    });
    await desk.goto(preview.url + "/#screen=settings&sec=remote");
    const group = desk
      .locator(".settings-group")
      .filter({ hasText: /Cloudflare/ });
    await group.getByRole("button", { name: "Show QR code" }).click();
    const phone = await browser.newPage({
      ignoreHTTPSErrors: true,
      locale: "en",
      isMobile: true,
      hasTouch: true,
      viewport: { width: 390, height: 760 },
    });
    phone.setDefaultTimeout(10000);
    const errors = [];
    phone.on("pageerror", (error) => errors.push(error.message));
    await phone.addInitScript((size) => {
      const view = new EventTarget();
      let open = false;
      let shift = 0;
      Object.defineProperties(view, {
        height: { get: () => innerHeight - (open ? size : 0) },
        width: { get: () => innerWidth },
        offsetTop: { get: () => shift },
        scale: { value: 1 },
      });
      Object.defineProperty(window, "visualViewport", { value: view });
      window.keyboard = (visible, offset = 0) => {
        open = visible;
        shift = offset;
        view.dispatchEvent(new Event("resize"));
        view.dispatchEvent(new Event("scroll"));
      };
    }, keyboardHeight);
    await phone.goto((await decode(group)).href);
    await group.getByRole("radio").first().waitFor();
    await chooseLevel(group, "agents");
    await group.getByRole("button", { name: "Approve" }).click();
    await phone
      .locator(".chat-row")
      .filter({ hasText: "Long chat" })
      .click();
    const field = phone.locator(".composer textarea");
    const send = phone.locator(".composer .primary").last();
    await field.fill("First task");
    await send.click();
    await phone.locator("[data-pending], .question").first().waitFor();
    assert.equal(await field.inputValue(), "");
    assert.equal(
      await phone.evaluate(() => document.activeElement?.tagName),
      "TEXTAREA",
    );
    await phone.getByText("Reply line 8.").waitFor();
    await phone.evaluate(() => window.keyboard(true, 180));
    await phone.waitForFunction(
      (size) => {
        const box = document.querySelector(".shell").getBoundingClientRect();
        return box.top === 180 && box.height === innerHeight - size;
      },
      keyboardHeight,
    );
    await phone.evaluate(() => window.keyboard(true));
    await phone.evaluate(() => {
      window.samples = [];
      const text = document.querySelector(".composer textarea");
      const list = document.querySelector(".transcript");
      const sample = () => {
        window.samples.push({
          same:
            document.querySelector(".composer textarea") === text &&
            document.querySelector(".transcript") === list,
          focused: document.activeElement === text,
          distance: list.scrollHeight - list.clientHeight - list.scrollTop,
          bottom: text.getBoundingClientRect().bottom,
        });
        window.sampling = requestAnimationFrame(sample);
      };
      sample();
    });
    const draft = "A long message typed while the agent is still replying to me";
    await field.pressSequentially(draft, { delay: 45 });
    const samples = await phone.evaluate(() => {
      cancelAnimationFrame(window.sampling);
      return window.samples.slice(5);
    });
    assert.equal(await field.inputValue(), draft);
    assert(samples.length > 20);
    assert(samples.every((frame) => frame.same && frame.focused));
    assert(
      samples.every((frame) => frame.distance < 60),
      "The chat jumped while typing",
    );
    assert(samples.every((frame) => frame.bottom <= 760 - keyboardHeight));
    if (shots) {
      await fs.mkdir(shots, { recursive: true });
      await phone.screenshot({ path: path.join(shots, "typing.png") });
    }
    await phone.evaluate(() => window.keyboard(false));
    await phone.locator(".model-button").click();
    const sheet = phone.locator("[role=dialog]");
    await sheet.locator("[data-option=fake-pro]").waitFor();
    await phone.waitForTimeout(3500);
    await sheet.locator("[data-option=fake-pro]").click();
    await phone.waitForTimeout(3500);
    assert.equal(
      await sheet
        .locator("[data-option=fake-pro]")
        .getAttribute("aria-checked"),
      "true",
    );
    await sheet.getByRole("button", { name: "Close" }).click();
    const settled = async (turns) => {
      const deadline = Date.now() + 15000;
      for (;;) {
        const saved = await post("chat/read", { id: chat.id });
        if (saved.turns.length === turns && saved.thread.status === "completed")
          return saved;
        assert(Date.now() < deadline, "The chat did not finish");
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    };
    await settled(1);
    await phone.locator('.state[data-state="completed"]').waitFor();
    await send.click();
    const saved = await settled(2);
    assert.equal(saved.thread.model, "fake-pro");
    assert.equal(
      saved.items.filter((item) => item.kind === "user_message").at(-1).payload
        .text,
      draft,
    );
    await phone.locator(".back").click();
    await phone.locator(".new-chat").click();
    await phone.locator(".prompt").fill("Draft for later");
    await phone.evaluate(() => window.keyboard(true));
    await phone.waitForFunction(
      () =>
        document.querySelector(".start .primary").getBoundingClientRect()
          .bottom <= visualViewport.height,
    );
    await phone.locator(".back").click();
    await phone.locator(".new-chat").click();
    assert.equal(
      await phone.locator(".prompt").inputValue(),
      "Draft for later",
    );
    assert.deepEqual(errors, []);
    console.log(
      "Typing during a reply, keyboard shift, model choice and drafts passed",
    );
  } finally {
    await browser.close();
    await preview.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
