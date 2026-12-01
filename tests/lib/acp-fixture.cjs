const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const state = process.argv[2];
const account = path.join(state, "fixture-account");
const configOptions = [{ type: "select", id: "model", category: "model", name: "Model", currentValue: "small", options: ["small", "large"].map((value) => ({ value, name: value })) }];
let prompt;
let model;
function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (method === "initialize") return send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [{ id: "test", name: "Sign in to fixture" }] } });
  if (method === "authenticate" && params.methodId === "test") {
    fs.writeFileSync(account, "connected");
    return send({ id, result: {} });
  }
  if (method === "session/new" || method === "session/load") {
    if (!fs.existsSync(account)) return send({ id, error: { code: -32000, message: "Sign in required" } });
    return send({ id, result: { sessionId: params.sessionId || "fixture-session", configOptions } });
  }
  if (method === "session/set_config_option") {
    model = params.value;
    return send({ id, result: { configOptions } });
  }
  if (method === "session/prompt") {
    prompt = id;
    return send({ id: "ask", method: "session/request_permission", params: {
      sessionId: "fixture-session", toolCall: { toolCallId: "review", title: "Check fixture permission" },
      options: [{ kind: "allow_once", optionId: "yes", name: "Allow" }, { kind: "reject_once", optionId: "no", name: "Deny" }],
    } });
  }
  if (!method && id === "ask") {
    const text = result?.outcome?.optionId === "yes" ? "Permission granted for " + model : "Permission declined";
    send({ method: "session/update", params: { sessionId: "fixture-session", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
    return send({ id: prompt, result: { stopReason: "end_turn" } });
  }
  if (id !== undefined) send({ id, error: { code: -32601, message: "Unknown method" } });
});
