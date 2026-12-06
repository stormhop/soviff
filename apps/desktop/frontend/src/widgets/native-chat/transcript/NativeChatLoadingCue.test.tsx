// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NativeChatLoadingCue } from "./NativeChatLoadingCue";

describe("NativeChatLoadingCue", () => {
  it("fades a bare spinner in after a delay so fast history reads paint nothing", () => {
    render(<NativeChatLoadingCue />);
    const cue = screen.getByRole("status", { name: "Loading chat" });
    expect(cue.className).toContain("delay-250");
    expect(cue.className).toContain("fade-in");
    expect(cue.className).toContain("[--tw-animation-fill-mode:backwards]");
    expect(cue.textContent).toBe("");
  });
});
