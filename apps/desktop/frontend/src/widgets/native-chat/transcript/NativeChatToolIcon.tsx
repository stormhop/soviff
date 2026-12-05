import {
  Eye,
  Folder,
  Globe,
  Pencil,
  Plug,
  Search,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { toolCategoryIcon, type ToolCategory, type ToolIconName } from "./lib/tool-run-model";

const GLYPHS: Record<ToolIconName, LucideIcon> = {
  eye: Eye,
  search: Search,
  folder: Folder,
  "square-terminal": SquareTerminal,
  pencil: Pencil,
  globe: Globe,
  plug: Plug,
  wrench: Wrench,
};

function GlyphSlot({ glyph: Glyph, className }: { glyph: LucideIcon; className?: string }) {
  return (
    <span className={`flex size-4 shrink-0 items-center justify-center ${className || ""}`}>
      <Glyph aria-hidden className="size-3.5" />
    </span>
  );
}

export function NativeChatToolIcon({
  category,
  className,
}: {
  category: ToolCategory;
  className?: string;
}) {
  return <GlyphSlot glyph={GLYPHS[toolCategoryIcon(category)]} className={className} />;
}

export function NativeChatToolRunIcon({
  iconName,
  className,
}: {
  iconName: ToolIconName;
  className?: string;
}) {
  return <GlyphSlot glyph={GLYPHS[iconName]} className={className} />;
}
