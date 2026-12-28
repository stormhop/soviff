import type { Space } from "../../session/model/generated";

type Look = Pick<Space, "icon" | "color">;

const colors = ["blue", "green", "violet", "amber", "rose", "teal", "orange", "magenta", "lime", "cyan", "sand", "neutral"];
const icons = ["briefcase", "study", "home", "code", "rocket", "star", "building", "palette", "flask", "globe", "game", "book"];

const lookKey = (look: Look) => (look.icon || "layers") + " " + (look.color || "neutral");

export const lookOwner = (spaces: readonly Space[], look: Look) =>
  spaces.find((space) => lookKey(space) === lookKey(look));

function leastUsed(options: string[], used: string[]) {
  const count = (option: string) => used.filter((item) => item === option).length;
  return [...options].sort((a, b) => count(a) - count(b));
}

export function freeLook(spaces: readonly Space[]): Look {
  const freeColors = leastUsed(colors, spaces.map((space) => space.color));
  const freeIcons = leastUsed(icons, spaces.map((space) => space.icon));
  for (const icon of freeIcons)
    for (const color of freeColors)
      if (!lookOwner(spaces, { icon, color })) return { icon, color };
  return { icon: freeIcons[0], color: freeColors[0] };
}
