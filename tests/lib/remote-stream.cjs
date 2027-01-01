const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { buildFixture } = require("./temp-preview.cjs");

async function prepareStream(preview, post, repo, project) {
  const binary = path.join(
    preview.dir,
    process.platform === "win32" ? "fakeagent.exe" : "fakeagent",
  );
  buildFixture("fakeagent", binary);
  const scenario = path.join(preview.dir, "remote.jsonl");
  const parts = Array.from(
    { length: 18 },
    (_, i) => i + "·" + "Ответ🙂".repeat(220) + "\n",
  );
  const steps = parts.flatMap((text) => [
    { op: "text_delta", text },
    { op: "sleep", ms: 180 },
  ]);
  await fs.writeFile(
    scenario,
    steps.map((step) => JSON.stringify(step)).join("\n") + "\n",
  );
  await post("agent/configure", {
    agent: {
      providers: [
        {
          id: "fake",
          name: "Test agent",
          kind: "fake",
          binary,
          scenario,
          model: "test-model",
        },
      ],
    },
  });
  const [ws] = await post("workspaces/list", { projectId: project.id });
  return async (phone, suspend) => {
    const chat = await post("chat/create", {
      workspaceId: ws.id,
      title: suspend ? "Stream while hidden" : "Stream after reconnect",
      provider: "fake",
    });
    await phone
      .getByRole("button", {
        name: suspend ? /Stream while hidden/ : /Stream after reconnect/,
      })
      .click();
    await phone.locator(".transcript").waitFor();
    await phone.evaluate(
      async ({ project, thread }) => {
        const { subscribeChat, applyFrame } = await import("/stream.js");
        const initial = {
          threadId: thread,
          session: "test",
          seq: 1,
          items: [{ id: "item", kind: "assistant_message", text: "A" }],
        };
        const event = {
          type: "item.delta",
          seq: 7,
          itemId: "item",
          data: { delta: "B" },
        };
        const frame = {
          threadId: thread,
          session: "test",
          base: 1,
          seq: 7,
          events: [event, event],
        };
        const next = applyFrame(initial, frame);
        if (
          applyFrame(next, frame).items[0].text !== "AB" ||
          initial.items[0].text !== "A"
        )
          throw Error("Duplicate delta");
        let rejected = false;
        try {
          applyFrame(initial, { ...frame, session: "another" });
        } catch {
          rejected = true;
        }
        if (!rejected) throw Error("Session changed");
        window.updates = [];
        window.connections = [];
        window.frames = [];
        window.WebSocket = class extends WebSocket {
          constructor(url) {
            super(url);
            if (this.url.includes("/v2/stream")) {
              window.active = this;
              this.addEventListener("message", (e) =>
                window.frames.push(
                  e.data instanceof ArrayBuffer &&
                    !new TextDecoder().decode(e.data).includes("item.delta"),
                ),
              );
            }
          }
        };
        window.unsubscribe = subscribeChat(
          project,
          thread,
          (value) => window.updates.push(value),
          (state) => window.connections.push(state),
        );
      },
      { project: project.id, thread: chat.id },
    );
    await phone.waitForFunction(() => window.connections.includes("connected"));
    await post("thread/send", {
      repo,
      id: chat.id,
      provider: "fake",
      prompt: "Stream synthetic test",
      settings: { mode: "auto" },
    });
    await phone.waitForFunction(
      () =>
        window.frames.length > 1 &&
        window.frames.every(Boolean) &&
        window.updates.some((u) =>
          u.items.some(
            (i) =>
              i.kind === "assistant_message" &&
              i.text.length > 0 &&
              i.status === "in_progress",
          ),
        ),
    );
    const pane = phone.locator(".transcript");
    await phone.waitForFunction(() => {
      const node = document.querySelector(".transcript");
      return node.scrollHeight > node.clientHeight * 2;
    });
    await pane.evaluate((el) => (el.scrollTop = 25));
    await phone.locator(".latest").waitFor();
    if (suspend) {
      await phone.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      const deadline = Date.now() + 15000;
      while (
        (await post("chat/read", { id: chat.id })).thread.status !== "completed"
      ) {
        if (Date.now() > deadline) throw Error("Desktop did not finish");
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      await phone.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    } else {
      await phone.evaluate(() => window.active.close());
    }
    await phone.waitForFunction(
      () =>
        window.updates.at(-1)?.status === "completed" &&
        window.connections.filter((s) => s === "connected").length >= 2,
    );
    await phone.locator('.state[data-state="completed"]').waitFor();
    assert(
      Math.abs((await pane.evaluate((el) => el.scrollTop)) - 25) < 3,
      "Stream jumped",
    );
    await phone.locator(".latest").click();
    const saved = await post("chat/read", { id: chat.id });
    const expected = saved.items.find(
      (item) => item.kind === "assistant_message",
    ).payload.text;
    const actual = await phone.evaluate(() => {
      window.unsubscribe();
      return window.updates
        .at(-1)
        .items.find((item) => item.kind === "assistant_message").text;
    });
    assert.equal(expected.length, parts.join("").length);
    const visible = await pane.locator(".answer p").allTextContents();
    assert.equal(visible.join("\n").trim().length, expected.trim().length);
    assert(actual === expected, "Mobile and desktop answers differ");
    console.log(
      "Matched",
      Buffer.byteLength(expected),
      "bytes after",
      suspend ? "page suspension" : "WebSocket reconnect",
    );
  };
}
module.exports = { prepareStream };
