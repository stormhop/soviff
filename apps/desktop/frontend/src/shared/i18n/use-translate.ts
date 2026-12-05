import messages from "./ru.json";
import { currentLanguage, useLanguage } from "./language";

export type Translate = (key: string, defaultValue: string, values?: Record<string, unknown>) => string;

const russian = new Map(Object.entries(messages));
const plural = new Intl.PluralRules("ru");

export const t: Translate = (key, defaultValue, values) => {
  const count = values?.count;
  let template = count === 1 && typeof values?.defaultValue_one === "string" ? values.defaultValue_one : defaultValue;
  if (currentLanguage() === "ru") {
    const form = typeof count === "number" ? plural.select(count) : "";
    template = (form && russian.get(key + "_" + form)) || russian.get(key) || russian.get(template) || template;
  }
  return values ? template.replace(/{{\s*(\w+)\s*}}/g, (original, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : original) : template;
};

export function msg(source: string, values?: Record<string, unknown>) {
  return t(source, source, values);
}

export function useTranslate() {
  useLanguage();
  return { t };
}
