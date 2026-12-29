import { expect, test } from "vitest";
import { slowHasSelectors } from "../../../scripts/slow-has-selectors.ts";

test.each([
  ".row:has(:is([data-pick] :focus-visible)) .icon",
  ".row:has(:where(.a > .b)) .icon",
  ".row:has(.a:not(.b .c))",
  ".row:has(:is(.a, .b + .c))",
  ".row:has(span) input",
  ".row:has(> span)",
  ".row:has(.a, .b div)",
  ".row:has(:is(span))",
])("reports %s", (selector) => {
  expect(slowHasSelectors(`@layer utilities { ${selector} { color: red } }`)).toEqual([selector]);
});

test.each([
  ".row:has([data-pick]:focus-visible) .icon",
  ".row:has(.a > span:not(:empty))",
  ".row:has(:is(.a, .b))",
  ".row:has(span.icon)",
  ".row:has(div > .a)",
  ".row:has(:not([title='a b']))",
  ".list .item:not(.list .item:has(input))",
])("allows %s", (selector) => {
  expect(slowHasSelectors(`${selector} { color: red }`)).toEqual([]);
});
