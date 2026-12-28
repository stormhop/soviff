import type { ReactNode } from "react";
import type { Space } from "../../session/model/generated";
import { msg } from "../../../shared/i18n/use-translate";
import { cn } from "../../../shared/lib/utils";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { freeLook, lookOwner } from "../model/space-look";
import { spaceName, useSpaces } from "../model/spaces";
import { spaceColors, SpaceIcon, spaceIcons } from "./SpaceIcon";

const iconLabels: Record<string, () => string> = {
  layers: () => msg("Layers"),
  briefcase: () => msg("Briefcase"),
  study: () => msg("Graduation cap"),
  home: () => msg("House"),
  code: () => msg("Code"),
  rocket: () => msg("Rocket"),
  book: () => msg("Book"),
  flask: () => msg("Flask"),
  globe: () => msg("Globe"),
  game: () => msg("Gamepad"),
  heart: () => msg("Heart"),
  star: () => msg("Star"),
  building: () => msg("Building"),
  users: () => msg("People"),
  chart: () => msg("Chart"),
  wallet: () => msg("Wallet"),
  cart: () => msg("Cart"),
  shield: () => msg("Shield"),
  terminal: () => msg("Terminal"),
  database: () => msg("Database"),
  cloud: () => msg("Cloud"),
  bot: () => msg("Robot"),
  cpu: () => msg("Processor"),
  wrench: () => msg("Wrench"),
  palette: () => msg("Palette"),
  camera: () => msg("Camera"),
  music: () => msg("Music"),
  film: () => msg("Clapperboard"),
  pen: () => msg("Pen"),
  puzzle: () => msg("Puzzle"),
  trophy: () => msg("Trophy"),
  sport: () => msg("Dumbbell"),
  coffee: () => msg("Coffee"),
  leaf: () => msg("Leaf"),
  plane: () => msg("Plane"),
  car: () => msg("Car"),
};
const colorLabels: Record<string, () => string> = {
  neutral: () => msg("Neutral"),
  amber: () => msg("Amber"),
  green: () => msg("Green"),
  sand: () => msg("Sand"),
  blue: () => msg("Blue"),
  violet: () => msg("Violet"),
  rose: () => msg("Rose"),
  orange: () => msg("Orange"),
  lime: () => msg("Lime"),
  teal: () => msg("Teal"),
  cyan: () => msg("Cyan"),
  magenta: () => msg("Magenta"),
};

export function newSpace(spaces: Space[]): Space {
  return { id: crypto.randomUUID(), name: "", ...freeLook(spaces) };
}

function Option({ label, owner, selected, className, onSelect, children }: {
  label: string;
  owner?: Space;
  selected: boolean;
  className?: string;
  onSelect: () => void;
  children: ReactNode;
}) {
  const taken = owner && !selected ? msg("Taken by “{{space}}”", { space: spaceName(owner) }) : "";
  return (
    <Hint label={taken}>
      <button
        type="button"
        className={cn(
          "grid size-7 place-items-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          "aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-ring aria-disabled:opacity-25 aria-disabled:hover:bg-transparent",
          className,
        )}
        aria-label={[label, taken].filter(Boolean).join(". ")}
        aria-pressed={selected}
        aria-disabled={!!taken || undefined}
        onClick={() => { if (!taken) onSelect(); }}
      >
        {children}
      </button>
    </Hint>
  );
}

export function SpaceLook({ space, name, change }: { space: Space; name: string; change: (patch: Partial<Space>) => void }) {
  const others = useSpaces().filter((item) => item.id !== space.id);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon-sm" aria-label={msg("Icon and color of {{space}}", { space: name })}>
          <SpaceIcon space={space} className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" tone="menu" className="p-2" aria-label={msg("Icon and color of {{space}}", { space: name })}>
        <div className="grid grid-cols-6 gap-1" role="group" aria-label={msg("Icon")}>
          {Object.keys(spaceIcons).map((icon) => (
            <Option key={icon} label={iconLabels[icon]()} owner={lookOwner(others, { icon, color: space.color })} selected={space.icon === icon} onSelect={() => change({ icon })}>
              <SpaceIcon space={{ icon, color: space.color }} className="size-4" />
            </Option>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-6 gap-1 border-t border-border pt-2" role="group" aria-label={msg("Color")}>
          {Object.entries(spaceColors).map(([color, value]) => (
            <Option key={color} label={colorLabels[color]()} owner={lookOwner(others, { icon: space.icon, color })} selected={space.color === color} className="h-6" onSelect={() => change({ color })}>
              <span className="size-3 rounded-full" style={{ background: value }} />
            </Option>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
