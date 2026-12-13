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

export function ProjectBadge({ project, className, compact }: { project: Project; className?: string; compact?: boolean }) {
  const icon = project.icon;
  const image = icon?.type === "image" && /^data:image\/(png|jpeg|webp);base64,/.test(icon.src ?? "")
    ? icon.src
    : undefined;
  const emoji = icon?.emoji;
  const initials = projectInitials(project.displayName);
  const text = image || emoji ? "" : monogramText(icon?.text ?? "") || (compact ? Array.from(initials)[0] : initials);

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-row text-2xs leading-none",
        text && "font-semibold [container-type:size]",
        className,
      )}
      style={image ? undefined : {
        backgroundColor: `color-mix(in srgb, ${project.badgeColor} 22%, var(--worktree-sidebar))`,
        color: `color-mix(in srgb, ${project.badgeColor} 70%, var(--foreground))`,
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
