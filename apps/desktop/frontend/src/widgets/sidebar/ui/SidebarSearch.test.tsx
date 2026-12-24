// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../shared/commands";
import { useNavigationPalette } from "../../../shared/commands/navigation-palette";
import { SidebarSearch } from "./SidebarSearch";

beforeEach(() => useNavigationPalette.setState({ mode: null }));
afterEach(cleanup);

it("opens the jump palette", () => {
  render(<SidebarSearch />);
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(useNavigationPalette.getState().mode).toBe("jump");
});
