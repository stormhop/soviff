// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SettingRow } from "./SettingRow";

afterEach(cleanup);

it("preserves the next edit when the previous save arrives during typing", () => {
  const save = vi.fn(async () => true);
  const row = (value: string) => (
    <SettingRow name="Sparse checkout presets" value={value} multiline onSave={save} />
  );
  const view = render(row(""));
  const input = view.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "app = src" } });
  fireEvent.blur(input);
  fireEvent.change(input, { target: { value: "docs = docs" } });
  view.rerender(row("app = src"));
  expect(input.value).toBe("docs = docs");
  fireEvent.blur(input);
  expect(save.mock.calls).toEqual([["app = src"], ["docs = docs"]]);
  view.rerender(row("docs = docs"));
  view.rerender(row(""));
  expect(input.value).toBe("");
});

it("saves a quick clear before the previous update reaches the field", () => {
  const save = vi.fn(async () => true);
  const view = render(<SettingRow name="Display name" value="A" onSave={save} />);
  const input = view.getByRole("textbox");
  fireEvent.change(input, { target: { value: "B" } });
  fireEvent.blur(input);
  fireEvent.change(input, { target: { value: "A" } });
  fireEvent.blur(input);
  expect(save.mock.calls).toEqual([["B"], ["A"]]);
  fireEvent.change(input, { target: { value: "C" } });
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.blur(input);
  expect(save).toHaveBeenCalledTimes(2);
});
