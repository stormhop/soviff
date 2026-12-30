export type Replacement = { from: string; to: string };

const developerTerms: Record<string, string[]> = {
  ru: ["ребейз", "ребейзни", "пул реквест", "мерж реквест", "коммит", "закоммить", "запушь", "смержи", "ревью", "докер", "кубернетес", "линтер", "рефакторинг", "деплой", "бэкенд", "фронтенд", "эндпоинт"],
  uk: ["ребейз", "пул реквест", "коміт", "закоміть", "запуш", "докер", "кубернетес", "лінтер", "рефакторинг", "деплой"],
  en: ["rebase", "pull request", "commit", "Docker", "Kubernetes", "linter", "refactoring", "backend", "frontend", "endpoint"],
};

export function parseWords(source: string, language: string) {
  const replacements: Replacement[] = [];
  const terms: string[] = [];
  for (const line of source.split("\n")) {
    const at = line.indexOf("=");
    const from = (at < 0 ? line : line.slice(0, at)).trim();
    if (!from) continue;
    terms.push(from);
    if (at > 0) replacements.push({ from, to: line.slice(at + 1).trim() });
  }
  return { replacements, terms: [...new Set([...terms, ...(developerTerms[language] ?? [])])] };
}

export function applyReplacements(text: string, replacements: readonly Replacement[]) {
  if (!replacements.length) return text;
  const byText = new Map(replacements.map(({ from, to }) => [from.toLowerCase().replace(/\s+/g, " "), to]));
  const words = [...byText.keys()].sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words.join("|")})(?![\\p{L}\\p{N}_])`, "giu"),
    (word) => byText.get(word.toLowerCase().replace(/\s+/g, " ")) ?? word);
}
