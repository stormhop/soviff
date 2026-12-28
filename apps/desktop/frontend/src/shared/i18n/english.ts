import type { Translate } from "./use-translate";

export function formatMessage(template: string, values?: Record<string, unknown>) {
  return values
    ? template.replace(/{{\s*(\w+)\s*}}/g, (original, name) =>
        Object.hasOwn(values, name) ? String(values[name]) : original,
      )
    : template;
}

export const t: Translate = (_, fallback, values) =>
  formatMessage(
    values?.count === 1 && typeof values.defaultValue_one === "string" ? values.defaultValue_one : fallback,
    values,
  );

export function msg(source: string, values?: Record<string, unknown>) {
  return t(source, source, values);
}
