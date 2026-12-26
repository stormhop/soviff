import type { Space } from "../../session/model/generated";
import { statusColors } from "../../workspace/ui/WorkspaceStatusIcon";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { SpaceIcon, spaceIcons } from "./SpaceIcon";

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
};
const colorLabels: Record<string, () => string> = {
  neutral: () => msg("Neutral"),
  amber: () => msg("Amber"),
  green: () => msg("Green"),
  sand: () => msg("Sand"),
  blue: () => msg("Blue"),
  violet: () => msg("Violet"),
  rose: () => msg("Rose"),
};
const newColors = ["blue", "green", "violet", "amber", "rose", "sand"];
const newIcons = ["briefcase", "study", "home", "code", "rocket", "star"];

export function newSpace(count: number): Space {
  return {
    id: crypto.randomUUID(),
    name: "",
    color: newColors[count % newColors.length],
    icon: newIcons[count % newIcons.length],
  };
}

const option =
  "grid size-7 place-items-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-ring";

export function SpaceLook({ space, name, change }: { space: Space; name: string; change: (patch: Partial<Space>) => void }) {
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
            <button key={icon} type="button" className={option} aria-label={iconLabels[icon]()} aria-pressed={space.icon === icon} onClick={() => change({ icon })}>
              <SpaceIcon space={{ icon, color: space.color }} className="size-4" />
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-1 border-t border-border pt-2" role="group" aria-label={msg("Color")}>
          {Object.entries(statusColors).map(([color, value]) => (
            <button key={color} type="button" className={option + " size-6"} aria-label={colorLabels[color]()} aria-pressed={space.color === color} onClick={() => change({ color })}>
              <span className="size-3 rounded-full" style={{ background: value }} />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
