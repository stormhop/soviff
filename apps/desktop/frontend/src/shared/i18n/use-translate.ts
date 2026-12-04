export type Translate = (key: string, defaultValue: string, values?: Record<string, unknown>) => string;

export const t: Translate = (_key, defaultValue, values = {}) => {
  const template = values.count === 1 && typeof values.defaultValue_one === "string"
    ? values.defaultValue_one : defaultValue;
  return template.replace(/{{\s*(\w+)\s*}}/g, (original, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : original);
};

const translation = { t };
export function useTranslate() {
  return translation;
}
