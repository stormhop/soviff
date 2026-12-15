import { cn } from "../../../shared/lib/utils";
import type { Project } from "../../workspace/model/generated-workspace";

const glyphWidths: Record<string, number> = {
  I: 0.3,
  J: 0.52,
  L: 0.56,
  F: 0.58,
  E: 0.6,
  T: 0.62,
  Z: 0.62,
  S: 0.63,
  P: 0.64,
  Y: 0.64,
  B: 0.66,
  R: 0.66,
  X: 0.66,
  K: 0.67,
  V: 0.67,
  A: 0.68,
  C: 0.7,
  D: 0.72,
  U: 0.72,
  G: 0.73,
  H: 0.73,
  N: 0.74,
  O: 0.76,
  Q: 0.76,
  M: 0.86,
  W: 0.96,
};

function monogramText(value: string) {
  return value.normalize("NFC").match(/[\p{L}\p{N}]/gu)?.slice(0, 2).join("") ?? "";
}

export function projectInitials(name: string) {
  const [first = "", second] = name.normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = second
    ? (Array.from(first)[0] ?? "") + (Array.from(second)[0] ?? "")
    : first;
  return monogramText(initials.toUpperCase()) || "?";
}

function monogramFontSize(text: string) {
  const width = Array.from(text.toUpperCase()).reduce((total, character) => (
    total + (glyphWidths[character] ?? (/\p{N}/u.test(character) ? 0.62 : 1))
  ), 0);
  const height = Array.from(text).length > 1 ? 0.74 : 0.72;
  return `${(Math.min(height, 0.8 / width) * 100).toFixed(1)}cqh`;
}

const monogramColors = [
  "#14b8a6", "#6389f4", "#f06b80", "#a474ed", "#28af76",
  "#ef8742", "#db65b3", "#608de1", "#d4a533", "#2ba6c5",
];

function monogramColor(project: Project) {
  if (project.badgeColor && project.badgeColor !== "#737373") return project.badgeColor;
  let hash = 0;
  for (const letter of project.displayName) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return monogramColors[hash % monogramColors.length];
}

export function ProjectBadge({ project, className, compact, sidebar }: {
  project: Project;
  className?: string;
  compact?: boolean;
  sidebar?: boolean;
}) {
  const icon = project.icon;
  const image = icon?.type === "image" && /^data:image\/(png|jpeg|webp);base64,/.test(icon.src ?? "")
    ? icon.src
    : undefined;
  const emoji = icon?.emoji;
  const initials = projectInitials(project.displayName);
  const text = image || emoji ? "" : monogramText(icon?.text ?? "") || (compact ? Array.from(initials)[0] : initials);
  const color = sidebar && !icon?.text && !emoji ? monogramColor(project) : project.badgeColor;

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-row text-2xs leading-none",
        text && "font-semibold [container-type:size]",
        className,
      )}
      style={image ? undefined : {
        backgroundColor: `color-mix(in srgb, ${color} 22%, var(--worktree-sidebar))`,
        color: `color-mix(in srgb, ${color} ${sidebar ? 45 : 70}%, var(--foreground))`,
      }}
    >
      {image ? (
        <img
          src={image}
          className={icon?.source === "github" || icon?.source === "gitlab" ? "size-full object-cover" : "size-full object-contain"}
          alt=""
        />
      ) : emoji || (
        <span className="whitespace-nowrap" style={{ fontSize: monogramFontSize(text) }}>
          {text}
        </span>
      )}
    </span>
  );
}
