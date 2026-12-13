export function ThemeLookCardPreview({ mode }: { mode: "light" | "dark" | "system" }) {
  return (
    <span className="ob-swatch" data-scheme={mode} aria-hidden="true">
      <i /><i /><i />
    </span>
  );
}
