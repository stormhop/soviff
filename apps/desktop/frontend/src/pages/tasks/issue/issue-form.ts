import type { Choice } from "../gitlab/OptionPicker";

export type IssueOption = { label: string; required?: boolean };
export type IssueField = {
  type: string;
  id: string;
  label?: string;
  description?: string;
  placeholder?: string;
  value?: string;
  render?: string;
  multiple?: boolean;
  required?: boolean;
  default?: number;
  options?: IssueOption[];
};
export type IssueTemplate = {
  file: string;
  name: string;
  description?: string;
  title?: string;
  labels?: string[];
  assignees?: string[];
  body?: string;
  fields?: IssueField[];
};
export type IssueForm = {
  templates: IssueTemplate[];
  links: { name: string; url: string; about?: string }[];
  invalid?: string[];
  securityUrl?: string;
  blank: boolean;
  maintainer?: boolean;
  triage: boolean;
  body?: string;
};
export type FieldValue = string | number[];
export type IssueDraft = {
  file: string;
  title: string;
  body: string;
  values: Record<string, FieldValue>;
  labels: { name: string; color?: string }[];
  assignees: string[];
  milestone: Choice;
};

const picks = (field: IssueField) => field.type === "dropdown" || field.type === "checkboxes";

export function draftFrom(template?: IssueTemplate, body = ""): IssueDraft {
  return {
    file: template?.file ?? "",
    title: template?.title ?? "",
    body: template ? (template.body ?? "") : body,
    values: Object.fromEntries(
      (template?.fields ?? [])
        .filter((field) => field.type !== "markdown")
        .map((field) => [
          field.id,
          picks(field)
            ? field.default !== undefined && field.options?.[field.default] ? [field.default] : []
            : (field.value ?? ""),
        ]),
    ),
    labels: (template?.labels ?? []).map((name) => ({ name })),
    assignees: template?.assignees ?? [],
    milestone: { id: 0, name: "" },
  };
}

export function missingField(field: IssueField, value: FieldValue | undefined) {
  if (field.type === "markdown") return false;
  if (field.type === "checkboxes")
    return !!field.options?.some((option, index) => option.required && !(Array.isArray(value) && value.includes(index)));
  if (!field.required) return false;
  return Array.isArray(value) ? !value.length : !value?.trim();
}

function fence(text: string) {
  const longest = Math.max(0, ...[...text.matchAll(/`{3,}/g)].map((match) => match[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

function answer(field: IssueField, value: FieldValue | undefined) {
  if (field.type === "checkboxes")
    return (field.options ?? [])
      .map((option, index) => `- [${Array.isArray(value) && value.includes(index) ? "x" : " "}] ${option.label}`)
      .join("\n");
  if (Array.isArray(value))
    return [...value].sort((a, b) => a - b).map((index) => field.options?.[index]?.label).filter(Boolean).join(", ") || "_No response_";
  const text = value?.trim();
  if (!text) return "_No response_";
  if (!field.render) return text;
  const mark = fence(text);
  return mark + field.render + "\n" + text + "\n" + mark;
}

export function issueBody(template: IssueTemplate | undefined, draft: IssueDraft) {
  if (!template?.fields) return draft.body;
  return template.fields
    .filter((field) => field.type !== "markdown")
    .map((field) => "### " + field.label + "\n\n" + answer(field, draft.values[field.id]))
    .join("\n\n");
}

const sorted = (draft: IssueDraft) =>
  JSON.stringify([draft.title, draft.body, draft.values, draft.labels.map((label) => label.name), draft.assignees, draft.milestone.name]);

export const draftChanged = (draft: IssueDraft, initial: IssueDraft) => sorted(draft) !== sorted(initial);
