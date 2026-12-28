import { createContext, useContext } from "react";
import * as english from "./english";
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
  return english.formatMessage(template, values);
};

export function msg(source: string, values?: Record<string, unknown>) {
  return t(source, source, values);
}

export const EnglishUI = createContext(false);

export function useTranslate() {
  useLanguage();
  return useContext(EnglishUI) ? english : { t, msg };
}
