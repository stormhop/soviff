const assert = require("node:assert/strict");

async function post(url, method, data = {}) {
  const response = await fetch(url + "/api/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await response.text();
  assert.equal(response.status, 200, method + ": " + result);
  return JSON.parse(result);
}

async function openChat(page, url, repo, options = {}) {
  await post(url, "settings/set", { patch: { onboarding: { done: true }, generatedChatTitles: false } });
  const project = await post(url, "project/add", { path: repo });
  const workspaces = await post(url, "workspaces/list", { projectId: project.id });
  const workspace = workspaces.find(item => item.isMain);
  return openWorkspaceChat(page, url, workspace, options);
}

async function openWorkspaceChat(page, url, workspace, options) {
  const thread = await post(url, "chat/create", {
    title: "Smoke review",
    ...options,
    workspaceId: workspace.id,
  });
  const route = url + "/#screen=workspaces&ws=" + workspace.id + "&tab=chat:" + thread.id;
  await page.goto(route);
  await page.getByRole("tab", { name: thread.title, exact: true, selected: true }).waitFor();
  const composer = page.locator("[data-native-chat-prompt-editor]:not([data-parked] *, .chat-layer[inert] *):visible");
  await composer.waitFor();
  return { workspace, thread, composer, route };
}

module.exports = { openChat, openWorkspaceChat, post };
