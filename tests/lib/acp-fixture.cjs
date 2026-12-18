const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const state = process.argv[2];
const account = path.join(state, "fixture-account");
const models = ["small", "large"];
const sonnetEfforts = ["low", "medium", "high", "xhigh"];
const agyModelNames = {
  large: "Gemini 4 Neon",
  small: "Gemini 4 Carbon",
  "gemini-hydrogen-high": "Gemini 4 Hydrogen (High)",
  "gemini-hydrogen-low": "Gemini 4 Hydrogen (Low)",
  "orchestrator-neon": "Orchestrator (Neon)",
  "orchestrator-carbon": "Orchestrator (Carbon)",
  "orchestrator-argon": "Orchestrator (Argon)",
  "claude-opus": "Claude Opus 5.5",
};
if (process.env.FIXTURE_AGY) {
  models.splice(
    0,
    models.length,
    ...Object.keys(agyModelNames),
    ...sonnetEfforts.map((value) => "sonnet:" + value),
  );
}
const configOptions = [
  {
    type: "select",
    id: "model",
    category: "model",
    name: "Model",
    currentValue: "small",
    options: models.map((value) => ({
      value,
      name:
        agyModelNames[value] ??
        value.replace(/^sonnet:(.+)$/, "Claude Sonnet 5.5 ($1)"),
    })),
  },
];
if (process.env.FIXTURE_AGY) {
  for (const [id, category, values] of [
    ["mode", "mode", ["default", "accept-edits", "auto", "plan"]],
    ["reasoning", "thought_level", ["low", "medium", "high"]],
  ]) {
    configOptions.push({
      type: "select",
      id,
      category,
      name: id,
      currentValue: values[0],
      options: values.map((value) => ({ value, name: value })),
    });
  }
}
let prompt;
let model;
function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (method === "initialize")
    return send({
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          ...(process.env.FIXTURE_AGY
            ? { sessionCapabilities: { list: {} } }
            : {}),
        },
        authMethods: process.env.FIXTURE_AGY
          ? [
              { id: "test", name: "Sign in with Google" },
              { id: "enterprise", name: "Log in with Gemini Enterprise" },
            ]
          : [{ id: "test", name: "Sign in to fixture" }],
      },
    });
  if (method === "authenticate" && params.methodId === "test") {
    fs.writeFileSync(account, "connected");
    return send({ id, result: {} });
  }
  if (method === "session/list" && process.env.FIXTURE_AGY) {
    return fs.existsSync(account)
      ? send({ id, result: { sessions: [] } })
      : send({
          id,
          error: { code: -32000, message: "Authentication required" },
        });
  }
  if (method === "session/new" || method === "session/load") {
    if (!fs.existsSync(account))
      return send({ id, error: { code: -32000, message: "Sign in required" } });
    return send({
      id,
      result: {
        sessionId: params.sessionId || "fixture-session",
        configOptions,
      },
    });
  }
  if (method === "session/set_config_option") {
    const option = configOptions.find(
      (option) => option.id === params.configId,
    );
    if (!option || !option.options.some(({ value }) => value === params.value))
      return send({ id, error: { code: -32602, message: "Unknown option" } });
    option.currentValue = params.value;
    if (option.id === "model") {
      model = params.value;
      if (process.env.FIXTURE_AGY) {
        const index = configOptions.findIndex(
          ({ category }) => category === "thought_level",
        );
        if (index >= 0) configOptions.splice(index, 1);
        if (!model.startsWith("sonnet:"))
          configOptions.push({
            type: "select",
            id: "reasoning",
            category: "thought_level",
            name: "Reasoning",
            currentValue: "low",
            options: (model === "large"
              ? [...sonnetEfforts].reverse()
              : sonnetEfforts.slice(0, 3)
            ).map((value) => ({ value, name: value })),
          });
      }
    }
    return send({ id, result: { configOptions } });
  }
  if (method === "session/prompt") {
    if (process.env.FIXTURE_AGY && !fs.existsSync(account) &&
        !fs.existsSync(path.join(state, "keep-acp-login")))
      return send({ id, error: { code: -32000, message: "Authentication required" } });
    if (process.env.AGY_LOGIN_SUBJECT_LOG && process.env.FIXTURE_AGY) {
      const tokenPath = path.join(
        state,
        ".gemini",
        "antigravity-cli",
        "antigravity-oauth-token",
      );
      if (fs.existsSync(tokenPath)) {
        const token = JSON.parse(fs.readFileSync(tokenPath, "utf8")).token
          .id_token;
        const subject = JSON.parse(
          Buffer.from(token.split(".")[1], "base64url").toString(),
        ).sub;
        fs.appendFileSync(
          process.env.AGY_LOGIN_SUBJECT_LOG,
          subject + String.fromCharCode(10),
        );
      }
    }
    if (process.env.FIXTURE_TEAMS) {
      const text = params.prompt.map((block) => block.text || "").join("\n");
      const dispatch = text.startsWith("You coordinate a Soviff team");
      if (dispatch) {
        require("node:assert/strict").equal(model, "large");
        if (text.includes("Test integrated team flow.")) {
          const assign = (role, title, ...args) =>
            JSON.parse(require("node:child_process").execFileSync(process.env.SOVIFF_CLI_COMMAND, [
              "orchestration", "worker-start", "--role", role, "--task-title", title, "--spec", title, ...args, "--json",
            ], { encoding: "utf8" })).result;
          const writer = assign("implementation", "Build export");
          const reader = assign("research", "Read export contract");
          assign("implementation", "Verify integration", "--deps", JSON.stringify([writer.taskId, reader.taskId]),
            "--complex", "--checks", "Run the integrated checks");
        }
        const tasks = text.includes("Test integrated team flow.") ? [] :
          text.includes("Compare both guides.") ? ["Audit CLI", "Audit settings"] : ["Export Markdown"];
        for (const title of tasks) {
          require("node:child_process").execFileSync(process.env.SOVIFF_CLI_COMMAND, [
            "orchestration", "worker-start", "--role", "implementation",
            "--spec", title, "--task-title", title,
          ]);
        }
      }
      send({
        method: "session/update",
        params: {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: dispatch ? "Delegated export." : "Received team report." },
          },
        },
      });
      return send({ id, result: { stopReason: "end_turn" } });
    }
    prompt = id;
    if (params.prompt.some((block) => block.text?.includes("Hit the quota"))) {
      send({
        method: "session/update",
        params: {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: {
              type: "text",
              text: "\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h45m28s.\n",
            },
          },
        },
      });
      return send({ id, result: { stopReason: "end_turn" } });
    }
    if (process.env.FIXTURE_AGY)
      fs.writeFileSync(
        path.join(state, "turn-options.json"),
        JSON.stringify({
          options: configOptions.map(({ id, currentValue }) => [
            id,
            currentValue,
          ]),
          environment: process.env.EDITOR_PROFILE,
          args: process.argv.slice(3),
        }),
      );
    return send({
      id: "ask",
      method: "session/request_permission",
      params: {
        sessionId: "fixture-session",
        toolCall: { toolCallId: "review", title: "Check fixture permission" },
        options: [
          { kind: "allow_once", optionId: "yes", name: "Allow" },
          { kind: "reject_once", optionId: "no", name: "Deny" },
        ],
      },
    });
  }
  if (!method && id === "ask") {
    const text =
      result?.outcome?.optionId === "yes"
        ? "Permission granted for " + model
        : "Permission declined";
    send({
      method: "session/update",
      params: {
        sessionId: "fixture-session",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text },
        },
      },
    });
    return send({ id: prompt, result: { stopReason: "end_turn" } });
  }
  if (id !== undefined)
    send({ id, error: { code: -32601, message: "Unknown method" } });
});
