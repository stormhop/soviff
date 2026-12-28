// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AvatarImage, TaskImage } from "./TaskImage";

describe("Task images", () => {
  it("keeps initials until the selected profile has a usable image", () => {
    const view = render(<AvatarImage src="/avatar-a" initials="KN" />);
    expect(view.container.textContent).toBe("KN");
    fireEvent.load(view.container.querySelector("img")!);
    expect(view.container.textContent).toBe("");
    view.rerender(<AvatarImage src="/avatar-b" initials="AM" />);
    expect(view.container.textContent).toBe("AM");
    fireEvent.error(view.container.querySelector("img")!);
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.textContent).toBe("AM");
  });
  it("tries the fallback once and switches back to the primary image for another account", () => {
    const view = render(<AvatarImage src="/jira-a" fallback="/gravatar" initials="KN" />);
    const image = () => view.container.querySelector("img")!;
    expect(image().getAttribute("src")).toBe("/jira-a");
    fireEvent.error(image());
    expect(image().getAttribute("src")).toBe("/gravatar");
    fireEvent.load(image());
    expect(view.container.textContent).toBe("");
    view.rerender(<AvatarImage src="/jira-b" fallback="/gravatar" initials="KN" />);
    expect(image().getAttribute("src")).toBe("/jira-b");
    fireEvent.error(image());
    fireEvent.error(image());
    expect(image()).toBeNull();
    expect(view.container.textContent).toBe("KN");
  });
  it("retries a failed source and reloads when the source changes", () => {
    const image = render(<TaskImage src="/api/jira/attachment?siteId=site-a&key=APP-1&id=7" alt="diagram.png" />);
    const first = screen.getByRole("img", { name: "diagram.png" });
    expect(first.getAttribute("referrerpolicy")).toBe("no-referrer");
    fireEvent.error(first);
    expect(screen.getByRole("group", { name: "diagram.png" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry attachment" }));
    expect(screen.getByRole("img", { name: "diagram.png" }).getAttribute("src")).toContain("site-a");
    fireEvent.error(screen.getByRole("img", { name: "diagram.png" }));
    image.rerender(<TaskImage src="/api/jira/attachment?siteId=site-b&key=APP-1&id=8" alt="diagram.png" />);
    expect(screen.getByRole("img", { name: "diagram.png" }).getAttribute("src")).toContain("site-b");
  });

  it("uses a useful alternative label when attachment metadata has no filename", () => {
    render(<TaskImage src="/api/jira/attachment?siteId=site-a&key=APP-1&id=7" alt="" />);
    expect(screen.getByRole("img", { name: "Image attachment" })).toBeTruthy();
  });
});
