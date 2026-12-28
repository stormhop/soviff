import { expect, test } from "vitest";
import { freeLook, lookOwner } from "./space-look";
import { spaceColors, spaceIcons } from "../ui/SpaceIcon";
import type { Space } from "../../session/model/generated";

const space = (id: string, icon: string, color: string): Space => ({ id, name: id, icon, color });

test("every new space gets a look nobody has", () => {
  const spaces: Space[] = [space("first", "layers", "neutral")];
  for (let i = 0; i < 31; i++) {
    const look = freeLook(spaces);
    expect(lookOwner(spaces, look)).toBeUndefined();
    expect(spaceIcons[look.icon]).toBeDefined();
    expect(spaceColors[look.color]).toBeDefined();
    spaces.push(space("space-" + i, look.icon, look.color));
  }
  expect(new Set(spaces.slice(0, 12).map((item) => item.icon)).size).toBe(12);
});

test("only the same icon in the same color counts as taken", () => {
  const spaces = [space("work", "code", "blue")];
  expect(lookOwner(spaces, { icon: "code", color: "blue" })?.id).toBe("work");
  expect(lookOwner(spaces, { icon: "code", color: "green" })).toBeUndefined();
  expect(lookOwner([space("old", "", "")], { icon: "layers", color: "neutral" })?.id).toBe("old");
});
