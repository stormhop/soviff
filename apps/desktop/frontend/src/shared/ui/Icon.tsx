import {
  AlertTriangle,
  Archive,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUp,
  ArrowUpFromLine,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  Diff,
  ExternalLink,
  Eye,
  File,
  FileText,
  Folder,
  Gauge,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  Hand,
  Inbox,
  Keyboard,
  Layers,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  Maximize2,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Palette,
  PanelLeft,
  PanelRight,
  Paperclip,
  Pencil,
  Pin,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  SlidersHorizontal,
  Square,
  SquarePen,
  Sun,
  Terminal,
  Trash2,
  Undo2,
  WrapText,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";

const ICON_MAP = {
  panelLeft: PanelLeft,
  panelRight: PanelRight,
  compose: SquarePen,
  plus: Plus,
  search: Search,
  branch: GitBranch,
  commit: GitCommitHorizontal,
  folder: Folder,
  file: File,
  chevDown: ChevronDown,
  chevRight: ChevronRight,
  chevUp: ChevronUp,
  arrowLeft: ArrowLeft,
  check: Check,
  x: X,
  arrowUp: ArrowUp,
  stop: Square,
  settings: Settings,
  sun: Sun,
  moon: Moon,
  expand: Maximize2,
  terminal: Terminal,
  bulb: Lightbulb,
  tool: Wrench,
  eye: Eye,
  message: MessageSquare,
  copy: Copy,
  push: ArrowUpFromLine,
  pull: ArrowDownToLine,
  refresh: RefreshCw,
  layers: Layers,
  shield: Shield,
  gauge: Gauge,
  clock: Clock,
  paperclip: Paperclip,
  more: MoreHorizontal,
  pencil: Pencil,
  undo: Undo2,
  alert: AlertTriangle,
  code: Code2,
  listChecks: ListChecks,
  zap: Zap,
  hand: Hand,
  keyboard: Keyboard,
  palette: Palette,
  plug: Plug,
  sliders: SlidersHorizontal,
  inbox: Inbox,
  diff: Diff,
  trash: Trash2,
  archive: Archive,
  pin: Pin,
  fork: GitFork,
  doc: FileText,
  server: Server,
  wrap: WrapText,
  external: ExternalLink,
  bell: Bell,
  grid: LayoutGrid,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICON_MAP;

type IconProps = {
  name: IconName;
  size?: 12 | 14 | 16 | 18;
  className?: string;
};

export function Icon({ name, size = 16, className = "" }: IconProps) {
  const Component = ICON_MAP[name];
  const sizeClass = size === 16 ? "" : `s${size}`;
  const filled = name === "stop";
  return (
    <Component
      size={size}
      strokeWidth={1.75}
      fill={filled ? "currentColor" : "none"}
      className={`i ${sizeClass} ${className}`.trim()}
      aria-hidden="true"
    />
  );
}

export function HunkloMark({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <img
      src="/hunklo.png"
      alt="Hunklo"
      width={size}
      height={size}
      className={[`app-mark ${className}`.trim(), "brand-image"].filter(Boolean).join(" ")} style={{ width: size, height: size, borderRadius: size >= 32 ? 10 : 5 }}
      draggable={false}
    />
  );
}
