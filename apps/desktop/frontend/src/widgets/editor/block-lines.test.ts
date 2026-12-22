// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, expect, it } from "vitest";
import { blockLines } from "./block-lines";

let editor: Editor;
afterEach(() => editor.destroy());

it("follows the source lines of repeated, nested and multi-line blocks", () => {
  const content = "# Same\n\nSame\n\nSame\n\n- one\n- two\n  - three\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nEnd";
  editor = new Editor({ extensions: [StarterKit, Markdown, TableKit], content, contentType: "markdown" });
  expect(blockLines(editor).map(({ startLine, endLine }) => [startLine, endLine])).toEqual([
    [1, 1], [3, 3], [5, 5], [7, 9], [11, 15], [17, 17],
  ]);
  editor.commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "New" }] });
  expect(blockLines(editor)[1]).toMatchObject({ startLine: 3, endLine: 3 });
});
