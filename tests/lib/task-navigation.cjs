async function chooseSource(page, source) {
  if (source === "gitlab-issues") {
    await page.evaluate(() => { location.hash = "#screen=tasks&source=GitLab&view=issues"; });
    return;
  }
  await page.locator('[data-task-source="' + source + '"]:visible').click();
}

async function splitReviews(page) {
  const toggle = page.locator(".gl-titlebar").getByLabel(/^(Split view|Просмотр рядом)$/);
  await toggle.waitFor();
  if ((await toggle.getAttribute("data-state")) !== "on") await toggle.click();
}

async function connectSpaces(url, accounts, others = []) {
  const post = async (method, data) => {
    const response = await fetch(url + "/api/" + method, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    if (!response.ok) throw new Error(method + ": " + (await response.text()));
    return response.json();
  };
  const { spaces } = await post("settings/get", {});
  await post("settings/set", { patch: { spaces: [...spaces.map((space) => ({ ...space, accounts })), ...others] } });
}

async function switchSpace(page, name) {
  await page.locator(".ws-space-switcher").click();
  await page.getByRole("menuitemradio", { name }).click();
  await page.getByRole("menu").waitFor({ state: "detached" });
}

async function pickFilter(page, field) {
  const input = page.locator(".gl-search input");
  await input.click();
  await page.getByRole("option", { name: field }).click();
  return input;
}

async function addFilter(page, field, text) {
  const input = await pickFilter(page, field);
  await input.fill(text);
  await input.press("Enter");
}

const emptyMergeCard = {
  reactions: [],
  members: {},
  participants: [],
  issues: [],
  estimate: 0,
  spent: 0,
  merge: { status: "mergeable", allowed: true, autoMerge: false, checks: [] },
  unavailable: [],
};

module.exports = { emptyMergeCard, addFilter, pickFilter, chooseSource, connectSpaces, splitReviews, switchSpace };
