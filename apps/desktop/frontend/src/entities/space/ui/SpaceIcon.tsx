import {
  BookOpen,
  Briefcase,
  Code,
  FlaskConical,
  Gamepad2,
  Globe,
  GraduationCap,
  Heart,
  House,
  Layers,
  Rocket,
  Star,
  type LucideIcon,
} from "lucide-react";
import type { Space } from "../../session/model/generated";
import { statusColors } from "../../workspace/ui/WorkspaceStatusIcon";
import { cn } from "../../../shared/lib/utils";

export const spaceIcons: Record<string, LucideIcon> = {
  layers: Layers,
  briefcase: Briefcase,
  study: GraduationCap,
  home: House,
  code: Code,
  rocket: Rocket,
  book: BookOpen,
  flask: FlaskConical,
  globe: Globe,
  game: Gamepad2,
  heart: Heart,
  star: Star,
};

export function SpaceIcon({ space, className }: { space?: Pick<Space, "icon" | "color">; className?: string }) {
  const Icon = spaceIcons[space?.icon ?? ""] ?? Layers;
  const color = statusColors[space?.color as keyof typeof statusColors] ?? statusColors.neutral;
  return <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", className)} style={{ color }} />;
}
