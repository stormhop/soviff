export const appThemes = [
  { id: "light", scheme: "light", name: "Light" },
  { id: "github-light", scheme: "light", name: "GitHub Light" },
  { id: "catppuccin-latte", scheme: "light", name: "Catppuccin Latte" },
  { id: "flexoki-paper", scheme: "light", name: "Flexoki Paper" },
  { id: "dark", scheme: "dark", name: "Dark" },
  { id: "github-dimmed", scheme: "dark", name: "GitHub Dark Dimmed" },
  { id: "one-dark", scheme: "dark", name: "One Dark" },
  { id: "tokyo-night", scheme: "dark", name: "Tokyo Night" },
  { id: "graphite", scheme: "dark", name: "Graphite" },
  { id: "catppuccin-mocha", scheme: "dark", name: "Catppuccin Mocha" },
  { id: "nord", scheme: "dark", name: "Nord" },
  { id: "everforest", scheme: "dark", name: "Everforest" },
] as const;

type Theme = (typeof appThemes)[number];
export type AppTheme = Theme["id"];
export type LightTheme = Extract<Theme, { scheme: "light" }>["id"];
export type DarkTheme = Extract<Theme, { scheme: "dark" }>["id"];

export function knownTheme<Scheme extends "light" | "dark">(scheme: Scheme, id: string | undefined) {
  const match = appThemes.find((theme) => theme.scheme === scheme && theme.id === id);
  return (match?.id ?? scheme) as Scheme extends "light" ? LightTheme : DarkTheme;
}
