import "monaco-editor/esm/nls.messages.ru.js";
import { currentLanguage, subscribeLanguage } from "../../shared/i18n/language";

const host = globalThis as typeof globalThis & {
  _VSCODE_NLS_MESSAGES?: string[];
  _VSCODE_NLS_LANGUAGE?: string;
};
const russianMessages = host._VSCODE_NLS_MESSAGES;

function applyLanguage() {
  const language = currentLanguage();
  host._VSCODE_NLS_LANGUAGE = language;
  host._VSCODE_NLS_MESSAGES = language === "ru" ? russianMessages : undefined;
}

applyLanguage();
subscribeLanguage(applyLanguage);
