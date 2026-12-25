const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { startTempPreview } = require("./lib/temp-preview.cjs");
const { openChat, openWorkspaceChat, post } = require("./lib/workspace-smoke.cjs");

const opus = "claude-opus-5-5";
const haiku = "claude-haiku-4-5";
const terra = "gpt-6.1-terra";
const archive = "gpt-5.6-terra";
const unavailable = "gpt-6.2-astra";
const unavailableMessage = `The '${unavailable}' model is not supported when using Codex with a ChatGPT account.`;

async function writeAgents(dir) {
  const codex = path.join(dir, "codex");
  const claude = path.join(dir, "claude");
  await fs.writeFile(codex, `#!${process.execPath}
const fs = require("node:fs");
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n");
if (process.argv[2] === "--version") console.log("codex-cli 0.173.0");
else if (process.argv[2] === "login") {
  const marker = ${JSON.stringify(path.join(dir, "codex-signed-out"))};
  if (process.argv[3] === "status" && fs.existsSync(marker)) {
    console.error("Not logged in");
    process.exit(1);
  }
  if (!process.argv[3]) fs.rmSync(marker, {force:true});
  console.log("Logged in");
}
else if (process.argv[2] === "app-server") {
  const effort = (reasoningEffort) => ({reasoningEffort});
  const data = [
    {id: "${terra}", displayName: "GPT-6.1 Terra", isDefault: true, supportedReasoningEfforts: ["ultra", "low", "xhigh", "medium", "high"].map(effort), defaultReasoningEffort: "medium", serviceTiers: [{id:"priority", name:"Fast"}]},
    {id: "${unavailable}", displayName: "GPT-6.2 Astra", supportedReasoningEfforts: ["low", "medium", "high"].map(effort)},
    {id: "gpt-6.3-astra", displayName: "GPT-6.3-Astra", description: "For large projects with long conversations and many files across several workspaces.", supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"].map(effort), defaultReasoningEffort: "medium", serviceTiers: [{id:"priority", name:"Fast"}]},
    {id: "${archive}", displayName: "GPT-5.6 Terra", supportedReasoningEfforts: ["low", "medium"].map(effort), defaultReasoningEffort: "low"},
  ];
  require("node:readline").createInterface({input: process.stdin}).on("line", (line) => {
    const {id, method, params} = JSON.parse(line);
    if (id === undefined) return;
    if (method === "model/list" && fs.existsSync(${JSON.stringify(path.join(dir, "codex-signed-out"))})) return send({id, error:{message:"Sign in required"}});
    if (method === "model/list") return send({id, result:{data}});
    if (method === "config/read") return send({id, result:{config:{model:"gpt-9.9-obsolete", service_tier:"", model_reasoning_effort:"low"}}});
    if (method === "thread/start" || method === "thread/resume") return send({id, result:{thread:{id:"codex-thread"}}});
    if (method === "turn/start") {
      fs.writeFileSync(${JSON.stringify(path.join(dir, "codex-turn.json"))}, JSON.stringify(params));
      if (params.model === "${unavailable}" && !fs.existsSync(${JSON.stringify(path.join(dir, "codex-unavailable-consumed"))})) {
        fs.writeFileSync(${JSON.stringify(path.join(dir, "codex-unavailable-consumed"))}, "1");
        const error = {message:${JSON.stringify(unavailableMessage)}, codexErrorInfo:"modelNotFound"};
        const turn = {id:"codex-turn", status:"failed", error};
        send({id, result:{turn:{id:"codex-turn", status:"inProgress"}}});
        send({method:"error", params:{willRetry:false, error, threadId:"codex-thread", turnId:turn.id}});
        return send({method:"turn/completed", params:{threadId:"codex-thread", turn}});
      }
      const turn = {id:"codex-turn", status:"completed"};
      send({id, result:{turn}});
      send({method:"item/completed", params:{threadId:"codex-thread", turnId:turn.id, item:{id:"answer", type:"agentMessage", text:"Codex finished"}}});
      return send({method:"turn/completed", params:{threadId:"codex-thread", turn}});
    }
    send({id, result:{}});
  });
}
`, { mode: 0o700 });
  await fs.writeFile(claude, `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const models = [
  {value:"default", resolvedModel:"${opus}"},
  {value:"opus", displayName:"Opus 5.5", resolvedModel:"${opus}", description:"For complex tasks", supportsEffort:true, supportedEffortLevels:["max","high","low","medium","xhigh"], supportsFastMode:true},
  {value:"opusplan", displayName:"Opus Plan", resolvedModel:"${opus}"},
  {value:"haiku", displayName:"Haiku 4.5", resolvedModel:"${haiku}", supportsEffort:false},
  {value:"update-required", disabled:true}
];
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n");
if (args.includes("--version")) console.log("2.1.190 (Claude Code)");
else if (args[0] === "auth") {
  const marker = ${JSON.stringify(path.join(dir, "claude-signed-out"))};
  if (args[1] === "login") fs.rmSync(marker, {force:true});
  console.log(JSON.stringify({loggedIn:!fs.existsSync(marker)}));
}
else if (args.includes("--help")) console.log("--permission-mode \\"auto\\"");
else require("node:readline").createInterface({input: process.stdin}).on("line", (line) => {
  const message = JSON.parse(line);
  if (fs.existsSync(${JSON.stringify(path.join(dir, "claude-signed-out"))})) {
    send({type:"control_response", response:{subtype:"error", request_id:message.request_id}});
  } else if (message.request?.subtype === "list_models") {
    send({type:"control_response", response:{subtype:"success", request_id:message.request_id, response:{models}}});
  } else if (message.type === "user") {
    fs.writeFileSync(${JSON.stringify(path.join(dir, "claude-turn.json"))}, JSON.stringify(args));
    send({type:"result", subtype:"success", result:"Finished", session_id:"11111111-2222-4333-8444-555555555555", usage:{}});
  }
});
`, { mode: 0o700 });
  return { codex, claude };
}

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soviff-model-picker-"));
  const repo = path.join(dir, "Project");
  const useWebKit = process.env.REVIEW_BROWSER === "webkit";
  const shots = process.env.REVIEW_SCREENSHOTS || path.resolve("reports", "model-picker", useWebKit ? "webkit" : "chromium");
  let preview, browser;
  try {
    await fs.mkdir(shots, { recursive: true });
    const binaries = await writeAgents(dir);
    for (const id of Object.keys(binaries)) await fs.writeFile(path.join(dir, id + "-signed-out"), "");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    execFileSync("git", ["-C", repo, "-c", "user.email=test@example.invalid", "-c", "user.name=Test", "commit", "-q", "--allow-empty", "-m", "Initial"]);
    preview = await startTempPreview("soviff-model-picker-preview-", { ...process.env, HOME: dir, GEMINI_HOME: path.join(dir, ".gemini"), AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true" });
    await post(preview.url, "agent/configure", {
      agent: { providers: Object.entries(binaries).map(([id, binary]) => ({
        id, kind: id, name: id === "codex" ? "Codex" : "Claude Code", binary,
        ...(id === "claude" ? { extraArgs: ["--settings", '{"alwaysThinkingEnabled":true}'] } : {}),
      })) },
    });
    await post(preview.url, "settings/set", { patch: { themeMode: "dark", uiLanguage: "en" } });
    browser = await (useWebKit ? webkit : chromium).launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(12000);
    const model = page.getByRole("button", { name: "Model", exact: true });
    const picker = page.getByPlaceholder("Search models…");
    const option = (name) => page.getByRole("option", { name, exact: true });
    const effort = page.getByRole("radiogroup", { name: "Reasoning effort" });
    const level = (name) => effort.getByRole("radio", { name, exact: true });
    const fast = page.getByRole("button", { name: "Fast", exact: true });

    async function checkColdCatalog(id, label) {
      await post(preview.url, "settings/set", {patch: {uiLanguage: "ru"}});
      await page.reload();
      const composer = page.locator("[data-composer-field]").filter({has: page.getByRole("button", {name: "Войти", exact: true})});
      const login = composer.getByRole("button", {name: "Войти", exact: true});
      const models = composer.getByRole("button", {name: "Модель", exact: true});
      await login.waitFor();
      await models.click();
      if (id === "codex") {
        await page.getByText("Войдите в Codex, чтобы загрузить модели.", {exact:true}).waitFor();
        assert.equal(await page.getByRole("option").count(),0);
      } else {
        await option(label).waitFor();
      }
      await page.keyboard.press("Escape");
      await composer.getByText(/^Войдите в /).click();
      await composer.screenshot({path: path.join(shots, id + "-signed-out-ru.png"), animations: "disabled"});
      await models.click();
      if (id === "codex") {
        await page.getByText("Войдите в Codex, чтобы загрузить модели.", {exact:true}).waitFor();
      } else {
        await option(label).waitFor();
      }
      await page.locator(".session-model-picker").screenshot({path: path.join(shots, id + "-models-ru.png"), animations: "disabled"});
      await page.keyboard.press("Escape");
      await post(preview.url, "settings/set", {patch: {themeMode: "light"}});
      await page.reload();
      await login.waitFor();
      if (id === "codex") {
        await models.getByText("Выбрать модель", {exact:true}).waitFor();
      } else {
        await models.getByText(/Opus 5.5/).first().waitFor();
      }
      await composer.screenshot({path: path.join(shots, id + "-signed-out-light-ru.png"), animations: "disabled"});
      await login.click();
      await login.waitFor({state: "detached"});
      await post(preview.url, "settings/set", {patch: {uiLanguage: "en", themeMode: "dark"}});
      await page.reload();
    }

    async function checkSignIn(id, label) {
      await fs.writeFile(path.join(dir, id + "-signed-out"), "");
      await page.reload();
      const login = page.locator("[data-composer-field]").getByRole("button", {name: "Sign in", exact: true});
      await login.waitFor();
      await model.click();
      if (id === "codex") {
        await page.getByText("Saved models", {exact:true}).waitFor();
        const cached = page.getByRole("option", {name: label}).first();
        await cached.waitFor();
        assert.equal(await cached.isDisabled(),true);
        await page.locator(".session-model-picker").screenshot({path: path.join(shots, "codex-saved.png"),animations:"disabled"});
        await page.getByRole("button", {name:"Refresh models",exact:true}).waitFor();
      } else {
        await page.getByRole("option", {name: label}).first().waitFor();
      }
      await page.keyboard.press("Escape");
      await login.click();
      await login.waitFor({state: "detached"});
    }

    const codexChat = await openChat(page, preview.url, repo, { provider: "codex", settings: { mode: "full-access" } });
    await checkColdCatalog("codex");
    const codexProvider = (await post(preview.url, "agent/providers")).find((item) => item.id === "codex");
    const freshCatalog = await post(preview.url, "agent/models", {agent:{providers:[codexProvider],cwd:repo}});
    assert.deepEqual(freshCatalog.models.includes(terra),true);
    assert.deepEqual(freshCatalog.models.includes(unavailable),true);
    assert.equal(freshCatalog.models.includes("gpt-9.9-obsolete"),false);
    assert.equal(freshCatalog.defaultModel,terra);
    await model.click();
    await option("More models (2)").waitFor();
    assert.equal(await option("GPT-5.6 Terra").count(), 0);
    const panel = page.locator(".session-model-picker");
    await panel.getByText("Codex", { exact: true }).waitFor();
    assert.ok(await panel.evaluate((el) => el.offsetWidth <= 304));
    assert.equal(await option("GPT-6.1 Terra").evaluate((el) => getComputedStyle(el).fontSize), "11px");
    const beforeSearch = await panel.evaluate((el) => el.offsetHeight);
    await picker.fill("does-not-exist");
    await panel.getByText("No models match your search.").waitFor();
    assert.equal(await panel.evaluate((el) => el.offsetHeight), beforeSearch);
    await panel.getByRole("button", { name: "Clear search" }).click();
    assert.ok(await picker.evaluate((el) => el === document.activeElement));
    await picker.fill("several workspaces");
    await option("GPT-6.3-Astra").waitFor();
    await picker.press("Enter");
    await level("Persistent").waitFor();
    await page.keyboard.press("Escape");
    await post(preview.url, "settings/set", {patch: {uiLanguage: "ru"}});
    await page.reload();
    await page.getByRole("button", {name: "Модель", exact: true}).click();
    await panel.getByRole("radio", {name: "Постоянная"}).waitFor();
    const radios = panel.getByRole("radio");
    assert.equal(await radios.count(), 7);
    assert.ok(await radios.evaluateAll((items) => items.every((el) =>
      el.offsetHeight <= 24 && el.innerText.trim() && !el.querySelector("svg, img, [aria-hidden=true]"),
    )));
    for (const width of [1280, 369]) {
      await page.setViewportSize({width, height: 640});
      await page.waitForFunction(() => document.querySelector(".session-model-picker").offsetWidth < innerWidth);
      await panel.screenshot({path: path.join(shots, "effort-" + width + ".png"), animations: "disabled"});
      const positions = await radios.evaluateAll((items) => items.map((el) => ({
        y: el.offsetTop,
        fits: el.lastElementChild.scrollWidth <= el.lastElementChild.clientWidth &&
          el.getBoundingClientRect().right <= innerWidth,
      })));
      assert.ok(positions.every((p) => p.fits), JSON.stringify(positions));
      if (width === 1280) assert.equal(new Set(positions.map((p) => p.y)).size, 1);
    }
    await page.keyboard.press("Escape");
    await page.setViewportSize({width: 1280, height: 820});
    await post(preview.url, "settings/set", {patch: {uiLanguage: "en"}});
    await page.reload();
    await model.click();
    await level("Persistent").waitFor();
    await page.screenshot({ path: path.join(shots, "codex.png"), animations: "disabled" });
    await picker.fill("gpt-5.6 terra");
    await option("GPT-5.6 Terra").click();
    await picker.waitFor();
    assert.equal(await option("GPT-5.6 Terra").getAttribute("aria-current"), "true");
    assert.deepEqual(await effort.getByRole("radio").allTextContents(), ["Low", "Med"]);
    assert.equal(await fast.count(), 0);
    await picker.fill("");
    await option("GPT-6.1 Terra").click();
    assert.deepEqual(await effort.getByRole("radio").allTextContents(), ["Low", "Med", "High", "XHigh", "Ultra"]);
    await fast.click();
    assert.equal(await fast.getAttribute("aria-pressed"), "true");
    await level("Ultra").click();
    await picker.waitFor({ state: "hidden" });
    await codexChat.composer.fill("Check Codex model options");
    await codexChat.composer.press("Enter");
    await page.getByText("Codex finished", { exact: true }).waitFor().catch(async (error) => {
      const snap = await post(preview.url, "thread/get", { id: codexChat.thread.id });
      throw new Error(error.message + "\n" + JSON.stringify(snap));
    });
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
    const codexTurn = JSON.parse(await fs.readFile(path.join(dir, "codex-turn.json")));
    assert.equal(codexTurn.model, terra);
    assert.equal(codexTurn.effort, "ultra");
    assert.equal(codexTurn.serviceTier, "priority");

    await page.reload();
    await model.click();
    await picker.fill(unavailable);
    await option("GPT-6.2 Astra").waitFor();
    await option("GPT-6.2 Astra").click();
    await page.keyboard.press("Escape");
    await codexChat.composer.fill("Try a model unavailable to this account");
    await codexChat.composer.press("Enter");
    const unavailableText = "Codex couldn't use gpt-6.2-astra. Pick another model and send again.";
    const notice = page.locator('[data-native-chat-notice="error"]').filter({hasText:unavailableText});
    await notice.waitFor();
    assert.equal(await page.locator('[data-native-chat-notice="error"]').count(), 1);
    await page.screenshot({path: path.join(shots, "codex-unavailable.png"), animations: "disabled"});
    await notice.getByText("Details", {exact:true}).click();
    await notice.getByText(unavailableMessage,{exact:true}).waitFor();
    const failed = await post(preview.url,"thread/get",{id:codexChat.thread.id});
    const modelErrors = failed.items.filter((item) => item.kind === "error" && item.payload?.code === "model_unavailable");
    assert.equal(failed.items.filter((item) => item.kind === "error").length, 1, JSON.stringify(failed.items));
    assert.equal(modelErrors.length,1,JSON.stringify(failed.items));
    assert.equal(modelErrors[0].payload.message,unavailableMessage);
    const failureId = modelErrors[0].id.replaceAll("'", "''");
    execFileSync("sqlite3", [path.join(preview.state, "soviff.db")], {
      input: `.timeout 3000
        PRAGMA trusted_schema=ON; BEGIN;
        UPDATE items SET payload_json=json_remove(json_set(payload_json,'$.code','modelNotFound'),'$.failureKind') WHERE id='${failureId}';
        INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
        SELECT 'legacy-duplicate',thread_id,turn_id,seq_order+1,kind,status,
          json_set(payload_json,'$.code','provider_error','$.failureKind','providerResponseFailed') FROM items WHERE id='${failureId}';
        COMMIT;`,
    });
    const legacy = await post(preview.url, "thread/get", {id: codexChat.thread.id});
    assert.equal(legacy.items.filter((item) => item.kind === "error").length, 2);
    await post(preview.url,"settings/set",{patch:{uiLanguage:"ru",themeMode:"light"}});
    await page.reload();
    const oldNotice = page.locator('[data-native-chat-notice="error"]');
    await oldNotice.filter({hasText: "Выберите другую модель"}).waitFor();
    assert.equal(await oldNotice.count(), 1);
    await oldNotice.screenshot({path: path.join(shots, "codex-legacy-ru.png"), animations: "disabled"});
    const ruButton=page.getByRole("button",{name:"Модель", exact:true});
    await ruButton.click();
    await panel.getByText(/Модель gpt-6.2-astra недоступна/).waitFor();
    await panel.screenshot({path:path.join(shots,"codex-reselect-ru.png"),animations:"disabled"});
    await page.keyboard.press("Escape");
    await post(preview.url,"settings/set",{patch:{uiLanguage:"en",themeMode:"dark"}});
    await page.reload();
    await notice.waitFor();
    await page.locator('[data-native-chat-prompt-editor][contenteditable="true"]:not([data-parked] *, .chat-layer[inert] *):visible').waitFor();
    await codexChat.composer.fill("Retry with an available model");
    await codexChat.composer.press("Enter");
    await picker.waitFor();
    assert.match(await codexChat.composer.textContent(), /Retry with an available model/);
    await panel.screenshot({path:path.join(shots,"codex-reselect.png"),animations:"disabled"});
    await picker.fill(unavailable);
    assert.equal(await option("GPT-6.2 Astra").count(),0);
    await picker.fill("");
    await option("GPT-6.1 Terra").click();
    await page.keyboard.press("Escape");
    await codexChat.composer.press("Enter");
    await page.getByText("Codex finished", {exact:true}).nth(1).waitFor();
    const recovered = JSON.parse(await fs.readFile(path.join(dir,"codex-turn.json")));
    assert.equal(recovered.model,terra);

    await checkSignIn("codex", "GPT-6.1 Terra");
    const claudeChat = await openWorkspaceChat(page, preview.url, codexChat.workspace, {
      provider: "claude", title: "Claude picker", settings: { mode: "full-access" },
    });
    await checkColdCatalog("claude", "Fable 5.2");
    await model.click();
    await panel.getByText("Claude Code", { exact: true }).waitFor();
    await option("More models (1)").waitFor();
    assert.equal(await option("Opus Plan").count(), 0);
    assert.equal(await option("update-required").count(), 0);
    await level("High").waitFor();
    assert.equal(await level("High").getAttribute("aria-checked"), "true");
    await page.screenshot({ path: path.join(shots, "claude.png"), animations: "disabled" });
    await option("More models (1)").click();
    await option("Opus Plan").waitFor();
    await option("Haiku 4.5").click();
    await picker.waitFor();
    assert.equal(await effort.count(), 0);
    assert.equal(await fast.count(), 0);
    await picker.fill("opus 5-5");
    await page.getByRole("option", { name: /^Opus 5\.5/ }).first().click();
    await fast.click();
    await level("Extra high").click();
    await picker.waitFor({ state: "hidden" });
    await claudeChat.composer.fill("Check Claude model options");
    await claudeChat.composer.press("Enter");
    await page.getByText("Finished", { exact: true }).waitFor();
    const claudeArgs = JSON.parse(await fs.readFile(path.join(dir, "claude-turn.json")));
    assert.equal(claudeArgs[claudeArgs.indexOf("--model") + 1], opus);
    assert.equal(claudeArgs[claudeArgs.indexOf("--effort") + 1], "xhigh");
    assert.deepEqual(JSON.parse(claudeArgs[claudeArgs.indexOf("--settings") + 1]), { alwaysThinkingEnabled: true, fastMode: true });
    await checkSignIn("claude", /^Opus 5.5/);
    console.log("Codex and Claude sign-in, model pickers, effort and Fast passed");
  } finally {
    await browser?.close();
    await preview?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
