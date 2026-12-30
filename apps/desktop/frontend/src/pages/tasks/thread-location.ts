import type { Thread } from "./ReviewDiscussion";

export function threadLocation(thread: Thread) {
  const match = /^(Old line|Line) (\d+)$/.exec(thread.context);
  const number = thread.line || (match ? Number(match[2]) * (match[1] === "Old line" ? -1 : 1) : 0);
  return {
    line: thread.path && number ? number : undefined,
    snippet: thread.path && !match ? thread.context : "",
  };
}
