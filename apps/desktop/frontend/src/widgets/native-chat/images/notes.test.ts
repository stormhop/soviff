import { expect, it } from "vitest";
import { formatMediaTime, markedFileName, markFromDrag, noteFrames, notesText, type MediaNote } from "./notes";

const note = (text: string, time?: number): MediaNote => ({ id: text, x: 0.5, y: 0.5, width: 0, height: 0, text, time });

it("turns a click into a pin and a drag in any direction into a box inside the media", () => {
  const size = { width: 200, height: 100 };
  expect(markFromDrag({ x: 100, y: 50 }, { x: 102, y: 51 }, size)).toEqual({ x: 0.5, y: 0.5, width: 0, height: 0 });
  expect(markFromDrag({ x: 100, y: 50 }, { x: 50, y: 150 }, size)).toEqual({ x: 0.25, y: 0.5, width: 0.25, height: 0.5 });
});

it("numbers image notes and flattens line breaks", () => {
  expect(notesText("chart.png", [note("Wrong\n label"), note("Move this")])).toBe(
    "Notes on chart.png (numbered marks in the attached image):\n1. Wrong label\n2. Move this",
  );
  expect(notesText("chart.png", [note("Wrong")], false)).toBe("Notes on chart.png:\n1. Wrong");
});

it("groups video notes by frame in playback order and keeps their numbers", () => {
  const notes = [note("late", 65.5), note("early", 3), note("late too", 65.5)];
  expect(noteFrames(notes).map(frame => frame.notes.map(entry => entry.number))).toEqual([[2], [1, 3]]);
  expect(notesText("demo.mp4", notes)).toBe([
    "Notes on demo.mp4:",
    "At 0:03 (demo-0-03-notes.png):",
    "2. early",
    "At 1:05.50 (demo-1-05-50-notes.png):",
    "1. late",
    "3. late too",
  ].join("\n"));
});

it("formats media times and marked file names", () => {
  expect(formatMediaTime(59.999, true)).toBe("1:00");
  expect(formatMediaTime(3.05, true)).toBe("0:03.05");
  expect(formatMediaTime(NaN)).toBe("0:00");
  expect(markedFileName("shot.final.png")).toBe("shot.final-notes.png");
});
