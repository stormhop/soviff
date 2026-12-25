// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { TooltipProvider } from "../../../../shared/ui/tooltip";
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

const filler = (name: string, count: number) => Array.from({ length: count }, (_, i) => name + i).join(" ");
const answer = [
  "### Stage four finds dependency between sizes",
  "| Page | Checks |\n| ---: | --- |\n| 100 | Baseline speed |\n| 500 | Early `slowdown` begins |\n| 2000 | Scaling |",
  "Also compare **complete exports** with `rows` and [guide](https://example.com/guide) afterwards.",
  "- profile **graph** output\n- `monitorDelay` values\n  - nested `heapValue` item\n- heap statistics",
  "1. loose alpha `firstCode`\n\n2. loose beta\n\n3. loose gamma",
  "```http\nGET /info\n```",
  filler("first", 90),
  filler("second", 90),
  "| Experiment | Excludes |\n| --- | --- |\n| Only `identifier` | Remaining fields |\n| Without references | Linked objects |",
  filler("third", 90),
  "Closing words follow here.",
].join("\n\n");

it.each([3, 17, 60])("never fades a shown word or block again with %i fresh characters", (fresh) => {
  const reply = (text: string) => (
    <TooltipProvider><MarkdownContent text={text} streaming fading={Math.min(text.length, fresh)} /></TooltipProvider>
  );
  const view = render(reply(""));
  const once = (word: string) => answer.split(word).length === 2;
  const shown = new Set<string>();
  const blocks = new Map<string, Element>();
  const repeated: string[] = [];
  let spans = new Set<Element>();
  for (let end = 1; end <= answer.length; end++) {
    if (end < answer.length && !/\s/.test(answer[end])) continue;
    view.rerender(reply(answer.slice(0, end)));
    const current = words(view.container);
    for (const span of current) {
      const word = span.textContent!;
      if (!spans.has(span) && shown.has(word) && once(word)) repeated.push(word);
    }
    spans = new Set(current);
    for (const span of current) shown.add(span.textContent!);
    for (const block of view.container.querySelectorAll("tr, :not(pre) > code, a, [data-native-chat-code-block]")) {
      const key = block.tagName + block.textContent;
      const previous = blocks.get(key);
      if (previous && previous !== block && !previous.isConnected) repeated.push(key);
      blocks.set(key, block);
    }
  }
  expect([...new Set(repeated)]).toEqual([]);
});
