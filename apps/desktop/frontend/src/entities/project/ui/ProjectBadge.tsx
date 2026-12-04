import type { Project } from "../../workspace/model/generated-workspace";

export function projectInitials(name: string) {
  const words = name
    .trim()
    .split(/[-_\s]+/)
    .filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0]?.slice(0, 2) ?? "")).toUpperCase();
}

export function ProjectBadge({ project, className = "size-4 rounded-sm text-2xs" }: { project: Project; className?: string }) {
  return (
    <span
      className={"inline-grid shrink-0 place-items-center overflow-hidden " + className}
      style={{
        backgroundColor: `color-mix(in srgb, ${project.badgeColor} 22%, var(--worktree-sidebar))`,
        color: `color-mix(in srgb, ${project.badgeColor} 70%, var(--foreground))`,
      }}
    >
      {project.icon?.type === "image" && /^data:image\/(png|jpeg|webp);base64,/.test(project.icon.src || "") ? (
        <img src={project.icon.src} width={16} height={16} alt="" />
      ) : (
        project.icon?.emoji || project.icon?.text || projectInitials(project.displayName)
      )}
    </span>
  );
}
