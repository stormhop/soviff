// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { MarkdownContent } from "../MarkdownContent";

const words = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-word]")];

it("wraps only new words and keeps their elements while text arrives", () => {
  const first = "Settled words then new ones";
  const view = render(<MarkdownContent text={first} streaming fading={8} />);
  expect(words(view.container).map((el) => el.textContent)).toEqual(["new", "ones"]);
  const ones = words(view.container)[1];
  const next = first + " with `code` and **bold";
  view.rerender(<MarkdownContent text={next} streaming fading={next.length - first.length + 4} />);
  expect(words(view.container).map((el) => el.textContent)).toEqual(["ones", "with", "and", "bold"]);
  expect(words(view.container)[0]).toBe(ones);
  expect(view.container.querySelector("strong")?.textContent).toBe("bold");
  expect(view.container.textContent).toBe("Settled words then new ones with code and bold");
  view.rerender(<MarkdownContent text={next + "**"} />);
  expect(words(view.container)).toHaveLength(0);
});
