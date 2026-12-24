import { msg } from "../../../../shared/i18n/use-translate";

const reviewPrefix = "Review · ";

export function shortTaskTitle(title?: string): string {
  const text = (title || "").replace(/^\s*#\s*Task:\s*/i, "").trim();
  if (text === "Final review") return msg("Final review");
  if (text.startsWith(reviewPrefix))
    return msg("Review · {{title}}", { title: shortTaskTitle(text.slice(reviewPrefix.length)) });
  return text;
}
