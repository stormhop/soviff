import { describe, expect, it } from "vitest";
import { parseReply, replyPrompt } from "./reply";

describe("replyPrompt", () => {
  it("quotes an agent message before the user's text", () => {
    expect(replyPrompt("Please fix it", { id: "m1", author: "agent", text: "First line\nSecond line" }, "Claude Code"))
      .toBe("> Replying to the earlier message from Claude Code:\n> First line\n> Second line\n\nPlease fix it");
  });

  it("marks an empty excerpt and quotes the user's own message", () => {
    expect(replyPrompt("More", { id: "m2", author: "user", text: "" }, "Codex"))
      .toBe("> Replying to my earlier message:\n>\n\nMore");
  });
});

it("restores the original author and keeps nested replies compact", () => {
  const request = replyPrompt("New answer", { author: "agent", text: "One\n\nTwo", agentLabel: "First" }, "Second");
  const { body, reply } = parseReply(request);
  expect(body).toBe("New answer");
  expect(reply).toEqual({ author: "agent", agentLabel: "First", text: "One\n\nTwo" });
  expect(replyPrompt(body, reply!, "Second")).toBe(request);
  expect(parseReply("> Replying to my earlier message:\nplain text").reply).toBeUndefined();
});
