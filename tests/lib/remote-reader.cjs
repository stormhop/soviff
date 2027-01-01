const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

async function readerFixture(preview, post, record) {
  const [workspace] = await post("workspaces/list", { projectId: record.id });
  const chats = [];
  for (const [title, status] of [
    ["Check the build", "completed"],
    ["Review database changes", "waiting_approval"],
    ["Update the documentation", "running"],
  ]) {
    const chat = await post("chat/create", {
      workspaceId: workspace.id,
      title,
      provider: "fake",
    });
    assert.match(chat.id, /^[a-zA-Z0-9-]+$/);
    chats.push(chat);
    execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
      input: `PRAGMA trusted_schema=ON; UPDATE threads SET status='${status}' WHERE id='${chat.id}';`,
    });
  }
  const id = chats[0].id;
  const prose = [
    "**Build complete.** All checks passed.",
    "",
    "~~~go",
    'fmt.Println("Ready")',
    "~~~",
    "",
    "[local](file:///private/file) ![remote](https://invalid.example/test.png)",
  ].join("\n");
  execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
    input: `PRAGMA trusted_schema=ON; BEGIN;
 INSERT INTO turns(id,thread_id,turn_index,status,started_at) VALUES('read-turn','${id}',1,'completed','2026-01-01T12:00:00Z');
 WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<115)
 INSERT INTO items SELECT 'reader-'||i,'${id}','read-turn',i,CASE i%2 WHEN 1 THEN 'user_message' ELSE 'assistant_message' END,'completed',json_object('text','Message '||i) FROM n;
 INSERT INTO items VALUES('request','${id}','read-turn',116,'user_message','completed',json_object('text','Run the build and show the result.'));
 INSERT INTO items VALUES('build','${id}','read-turn',117,'command','completed',json_object('command','hidden input','output','Build finished in 12s'));
 INSERT INTO items VALUES('result','${id}','read-turn',118,'assistant_message','completed',json_object('text','${prose}'));
 COMMIT;`,
  });
}

async function checkReader(phone, lang, shots, prefix) {
  const shot = async (name) => {
    if (shots)
      await phone.screenshot({
        path: path.join(shots, prefix + name + ".png"),
      });
  };
  await phone.setViewportSize({
    width: lang === "ru" ? 320 : 430,
    height: 760,
  });
  await phone.locator(".project").waitFor();
  await shot("projects");
  await phone.locator(".project").click();
  for (const state of ["completed", "running", "waiting_approval"])
    await phone
      .locator('.chat-row [data-state="' + state + '"]')
      .first()
      .waitFor();
  await shot("chats");
  await phone.getByRole("button", { name: /Check the build/ }).click();
  await phone
    .locator(".answer strong")
    .filter({ hasText: "Build complete." })
    .waitFor();
  assert.equal(await phone.locator(".answer a,.answer img").count(), 0);
  assert.equal(await phone.locator(".answer pre code").count(), 1);
  assert.equal(await phone.locator(".transcript [data-entry]").count(), 100);
  await phone.locator("summary").click();
  await phone.getByText("Build finished in 12s").waitFor();
  await phone.locator(".action").getByText("hidden input").waitFor();
  await shot("answer");
  await phone.context().setOffline(true);
  try {
    await phone
      .locator(".offline")
      .filter({ hasText: /Обновлено в|Last update/ })
      .waitFor();
    await shot("offline");
  } finally {
    await phone.context().setOffline(false);
  }
  await phone.locator(".offline").waitFor({ state: "detached" });
  await phone.getByText("Build finished in 12s").waitFor();
  await phone.locator("summary").click();
  const pane = phone.locator(".transcript");
  await pane.evaluate((el) => (el.scrollTop = 0));
  await phone.locator(".latest").waitFor();
  const first = phone.locator('[data-entry="reader-19"]');
  const y = (await first.boundingBox()).y;
  await phone.locator(".earlier").click();
  await phone.locator('[data-entry="reader-1"]').waitFor({ state: "attached" });
  assert(Math.abs((await first.boundingBox()).y - y) < 3, "History jumped");
  await phone.locator(".latest").click();
  await phone.waitForFunction(() => {
    const el = document.querySelector(".transcript");
    return el.scrollHeight - el.scrollTop - el.clientHeight < 4;
  });
  await phone.setViewportSize({ width: 760, height: 320 });
  assert(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await shot("landscape");
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.locator(".back").click();
  await phone.getByRole("button", { name: /Review database changes/ }).click();
  await phone.locator('.state[data-state="waiting_approval"]').waitFor();
  await phone.locator(".back").click();
  await phone.getByRole("button", { name: /Check the build/ }).click();
  await phone.locator(".answer strong").first().waitFor();
  await phone.locator(".back").click();
  console.log(
    "Projects, statuses, Markdown, tool output, history, rotation and chat switching passed",
  );
}
module.exports = { readerFixture, checkReader };
