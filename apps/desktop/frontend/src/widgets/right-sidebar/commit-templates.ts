import type { WorkspaceAttachment } from "../../entities/workspace/model/generated-workspace";

export type CommitTemplateMode = "replace" | "prefix";

export type CommitTemplate = {
  id: string;
  scope: string;
  label: string;
  text: string;
  mode: CommitTemplateMode;
  pinned: boolean;
  sortOrder: number;
};

export type CommitTemplateContext = {
  branch?: string;
  projectName?: string;
  linkedItems?: WorkspaceAttachment[];
};

const TICKET_PATTERN = /(?:^|[/_\s])([A-Za-z][A-Za-z0-9]{1,9}-\d+)(?=$|[/_\s-])/;

export function extractCommitTicket(ctx: CommitTemplateContext): string {
  for (const item of ctx.linkedItems ?? []) {
    const id = item.identifier?.trim();
    if (id) return id;
    if (typeof item.number === "number" && item.number > 0) return `#${item.number}`;
  }
  const branch = ctx.branch?.trim();
  if (!branch) return "";
  const match = TICKET_PATTERN.exec(branch);
  return match ? match[1].toUpperCase() : "";
}

export function branchTail(branch: string | undefined): string {
  return branch?.trim().split("/").at(-1) ?? "";
}

const BRANCH_TAIL = "{{branch-tail}}";

export function templateFromMessage(message: string, ctx: CommitTemplateContext): string {
  const tail = branchTail(ctx.branch);
  const at = tail ? message.indexOf(`[${tail}]`) : -1;
  if (at < 0) return message;
  const end = at + tail.length + 2;
  const start = message.slice(0, at);
  if (/^(?:\w+(?:\([^)]*\))?!?: )?$/.test(start)) return `${start}[${BRANCH_TAIL}] `;
  return `${start}[${BRANCH_TAIL}]${message.slice(end)}`;
}

export function resolveCommitTemplate(text: string, ctx: CommitTemplateContext): string {
  const ticket = extractCommitTicket(ctx);
  const branch = ctx.branch?.trim() ?? "";
  const project = ctx.projectName?.trim() ?? "";
  return text
    .replaceAll("{{ticket}}", ticket || "{{ticket}}")
    .replaceAll(BRANCH_TAIL, branchTail(branch) || BRANCH_TAIL)
    .replaceAll("{{branch}}", branch || "{{branch}}")
    .replaceAll("{{project}}", project || "{{project}}");
}

export function applyCommitTemplate(
  current: string,
  template: CommitTemplate,
  allTemplates: CommitTemplate[],
  ctx: CommitTemplateContext,
): string {
  const resolved = resolveCommitTemplate(template.text, ctx);
  if (template.mode !== "prefix" || !current.trim() || current.startsWith("/")) {
    return resolved;
  }
  const prefixes = allTemplates
    .filter((item) => item.mode === "prefix")
    .map((item) => resolveCommitTemplate(item.text, ctx))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const matched = prefixes.find((prefix) => current.startsWith(prefix));
  if (matched) {
    return resolved + current.slice(matched.length);
  }
  return resolved + current;
}

export function isCommitMessageSaved(
  message: string,
  templates: CommitTemplate[],
  ctx: CommitTemplateContext,
): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  const generalized = templateFromMessage(message, ctx).trim();
  return templates.some(
    (item) =>
      item.text.trim() === trimmed ||
      item.text.trim() === generalized ||
      resolveCommitTemplate(item.text, ctx).trim() === trimmed,
  );
}

export function suggestTemplateLabel(text: string): string {
  const firstLine =
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? "";
  if (firstLine.length <= 28) return firstLine;
  return firstLine.slice(0, 27).trimEnd() + "…";
}

export function inferTemplateMode(text: string): CommitTemplateMode {
  if (text.includes("\n")) return "replace";
  if (/(?:: |\] | - |\()$/.test(text)) return "prefix";
  return "replace";
}

export function filterCommitTemplates(
  templates: CommitTemplate[],
  query: string,
): CommitTemplate[] {
  const q = query.trim().toLowerCase();
  if (!q) return templates;
  return templates.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.text.toLowerCase().includes(q),
  );
}
