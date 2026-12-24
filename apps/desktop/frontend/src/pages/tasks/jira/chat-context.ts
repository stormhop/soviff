import type { JiraComment, JiraIssue } from "./types";

export type JiraContextPart = "description" | "comments" | "fields" | "epic";

const LIMIT = 44_000;
const size = (text: string) => new TextEncoder().encode(text).length;

function cut(text: string, bytes: number) {
  if (size(text) <= bytes) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (size(text.slice(0, middle)) <= bytes) low = middle;
    else high = middle - 1;
  }
  return text.slice(0, low).trimEnd() + "\n[truncated]";
}

export function jiraChatContext(issue: JiraIssue, comments: readonly JiraComment[], parts: ReadonlySet<JiraContextPart>, limit = LIMIT) {
  const sections = [`# ${issue.key}: ${issue.title}\n${issue.url}`];
  if (parts.has("fields"))
    sections.push([
      `Type: ${issue.issueType.name}`,
      `Status: ${issue.status.name}`,
      issue.priority && `Priority: ${issue.priority.name}`,
      issue.components?.length && `Components: ${issue.components.join(", ")}`,
      issue.labels.length && `Labels: ${issue.labels.join(", ")}`,
      issue.fixVersions?.length && `Fix versions: ${issue.fixVersions.join(", ")}`,
      issue.parent && `Parent: ${issue.parent.key} ${issue.parent.title}`,
    ].filter(Boolean).join("\n"));
  if (parts.has("epic") && issue.epic) sections.push(`Epic: ${issue.epic.key} ${issue.epic.title}`);
  const description = parts.has("description") && issue.description?.trim();
  if (description) sections.push("## Description\n\n" + cut(description, Math.floor(limit * 0.7)));
  const notes: string[] = [];
  if (parts.has("comments")) {
    let room = limit - size(sections.join("\n\n")) - 200;
    for (const comment of [...comments].reverse()) {
      const note = `**${comment.user?.displayName ?? "Unknown"}, ${comment.createdAt.slice(0, 10)}**\n${comment.body.trim()}`;
      room -= size(note) + 2;
      if (room < 0) {
        notes.unshift("[earlier comments omitted]");
        break;
      }
      notes.unshift(note);
    }
  }
  if (notes.length) sections.push("## Comments\n\n" + notes.join("\n\n"));
  return sections.join("\n\n");
}
