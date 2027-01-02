// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../shared/commands";
import { useNavigationPalette } from "../../../shared/commands/navigation-palette";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { SidebarSearch } from "./SidebarSearch";

beforeEach(() => useNavigationPalette.setState({ mode: null }));
afterEach(cleanup);

it("opens the jump palette", () => {
  render(<TooltipProvider><SidebarSearch /></TooltipProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(useNavigationPalette.getState().mode).toBe("jump");
});
