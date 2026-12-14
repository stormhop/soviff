import type { ChatReply } from "../../../../entities/session/model/threads-store";

const ownHeader = "> Replying to my earlier message:";

export function parseReply(text: string): { reply?: ChatReply; body: string } {
  if (!text.startsWith("> Replying to ")) return { body: text };
  const [head, ...lines] = text.split(/\r?\n/);
  const agentLabel = head.match(/^> Replying to the earlier message from (.+):$/)?.[1];
  if (head !== ownHeader && !agentLabel) return { body: text };
  let end = 0;
  while (lines[end] === ">" || lines[end]?.startsWith("> ")) end++;
  if (!end || lines[end]) return { body: text };
  return {
    reply: {
      author: agentLabel ? "agent" : "user",
      agentLabel,
      text: lines.slice(0, end).map((line) => line.slice(2)).join("\n"),
    },
    body: lines.slice(end + 1).join("\n"),
  };
}

export function replyExcerpt(text: string) {
  const excerpt = text.trim();
  const characters = Array.from(excerpt);
  return characters.length <= 500 ? excerpt : `${characters.slice(0, 499).join("").trimEnd()}…`;
}

export function replyPrompt(text: string, reply: ChatReply, agent: string) {
  const head = reply.author === "user"
    ? ownHeader
    : `> Replying to the earlier message from ${reply.agentLabel || agent}:`;
  const quoted = replyExcerpt(reply.text)
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
  return text.trim() ? `${head}\n${quoted}\n\n${text}` : `${head}\n${quoted}`;
}
