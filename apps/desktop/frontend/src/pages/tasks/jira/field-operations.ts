import type { JiraCreateField } from "./types";

export type EditableField = Omit<JiraCreateField, "key"> & {
  current?: unknown;
  operations?: string[];
  editable?: boolean;
  readOnlyReason?: string;
};

export function fieldChoiceValue(
  option: string | { accountId?: string; id?: string; name?: string; value?: string },
  many: boolean,
  itemType?: string,
  user = false,
) {
  if (typeof option === "string") return option;
  if (user && !option.accountId) return { name: option.name };
  if (many && itemType === "string") return option.value ?? option.name ?? option.id ?? "";
  if (option.accountId) return { accountId: option.accountId };
  if (option.id) return { id: option.id };
  if (option.name) return { name: option.name };
  return { value: option.value };
}

export function fieldReference(value: unknown): string {
  if (!value || typeof value !== "object") return String(value ?? "");
  const field = value as Record<string, unknown>;
  return String(field.accountId ?? field.id ?? field.key ?? field.name ?? field.value ?? "");
}

export function splitFieldChanges(fields: Record<string, EditableField>, changes: Record<string, unknown>) {
  const setFields: Record<string, unknown> = {};
  const fieldOperations: Record<string, { add?: unknown[]; remove?: unknown[] }> = {};
  for (const [key, value] of Object.entries(changes)) {
    const field = fields[key];
    if (!field || field.editable === false) continue;
    const operations = field.operations ?? ["set"];
    if (operations.includes("set")) {
      setFields[key] = value;
      continue;
    }
    if (field.schema?.type !== "array") continue;
    const before = Array.isArray(field.current) ? field.current : [];
    const after = Array.isArray(value) ? value : [];
    const contains = (list: unknown[], selected: unknown) =>
      list.some((item) => fieldReference(item) === fieldReference(selected));
    const add = operations.includes("add") ? after.filter((item) => !contains(before, item)) : [];
    const remove = operations.includes("remove") ? before.filter((item) => !contains(after, item)) : [];
    if (add.length || remove.length) fieldOperations[key] = { add, remove };
  }
  return Object.keys(fieldOperations).length ? { fields: setFields, fieldOperations } : { fields: setFields };
}
