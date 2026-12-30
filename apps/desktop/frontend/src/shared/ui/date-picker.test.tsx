// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnglishUI } from "../i18n/use-translate";
import { DatePicker } from "./date-picker";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
afterEach(cleanup);

function Harness({ start = "", report = () => {}, ...props }: { start?: string; report?: (value: string) => void; time?: boolean; min?: string; clearable?: boolean }) {
  const [value, set] = useState(start);
  return (
    <EnglishUI value>
      <DatePicker {...props} aria-label="Merge after" value={value} onChange={(next) => { set(next); report(next); }} />
    </EnglishUI>
  );
}

describe("DatePicker", () => {
  it("moves by keyboard and keeps the time", () => {
    const report = vi.fn();
    render(<Harness time start="2026-12-30T12:30" report={report} />);
    fireEvent.click(screen.getByRole("button", { name: "Merge after: 30 Dec 2026, 12:30" }));
    const grid = screen.getByRole("grid", { name: "December 2026" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "30 December 2026" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "6 January 2027" }));
    fireEvent.keyDown(document.activeElement!, { key: "PageUp" });
    fireEvent.click(document.activeElement!);
    expect(report).toHaveBeenLastCalledWith("2026-12-06T12:30");
    expect(grid.isConnected).toBe(true);
    const time = screen.getByRole("textbox", { name: "Time" });
    fireEvent.change(time, { target: { value: "25:00" } });
    expect(time.getAttribute("aria-invalid")).toBe("true");
    expect(report).toHaveBeenCalledTimes(1);
    fireEvent.change(time, { target: { value: "18:05" } });
    expect(report).toHaveBeenLastCalledWith("2026-12-06T18:05");
    fireEvent.keyDown(time, { key: "Enter" });
    expect(screen.queryByRole("grid")).toBeNull();
  });
  it("clears the value", () => {
    const report = vi.fn();
    render(<Harness start="2026-12-30" report={report} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear: Merge after" }));
    expect(report).toHaveBeenLastCalledWith("");
    expect(screen.getByRole("button", { name: "Merge after" }).textContent).toBe("Choose a date");
  });
  it("closes after a date and respects the minimum", () => {
    const report = vi.fn();
    render(<Harness start="2026-12-30" min="2026-12-28" clearable={false} report={report} />);
    fireEvent.click(screen.getByRole("button", { name: "Merge after: 30 Dec 2026" }));
    expect((screen.getByRole("button", { name: "27 December 2026" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "31 December 2026" }));
    expect(report).toHaveBeenLastCalledWith("2026-12-31");
    expect(screen.queryByRole("grid")).toBeNull();
  });
});
