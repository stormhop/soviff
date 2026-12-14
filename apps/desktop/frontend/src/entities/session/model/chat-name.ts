import { msg } from "../../../shared/i18n/use-translate";

export function chatNameError(name: string) {
  const title = name.trim();
  if (!title) return msg("A chat name can't be empty");
  if (Array.from(title).length > 200) return msg("Use up to 200 characters for the chat name.");
  return "";
}
