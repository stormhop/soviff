// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog, DialogTrigger, DialogContent, DialogTitle } from "./dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "./dropdown-menu";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem } from "./context-menu";

afterEach(cleanup);

it("returns focus to the dialog trigger on Escape", async () => {
  const user = userEvent.setup();
  render(<Dialog><DialogTrigger>Open</DialogTrigger>
    <DialogContent showCloseButton={false} aria-describedby={undefined}><DialogTitle>Project</DialogTitle><input /></DialogContent>
  </Dialog>);
  const trigger = screen.getByRole("button");
  trigger.focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("dialog");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it.each(["dropdown", "context"])("navigates the %s menu with arrows and Enter", async kind => {
  const user = userEvent.setup();
  const select = vi.fn();
  render(kind === "dropdown" ? <DropdownMenu><DropdownMenuTrigger>Options</DropdownMenuTrigger>
    <DropdownMenuContent><DropdownMenuItem>First</DropdownMenuItem><DropdownMenuItem onSelect={select}>Second</DropdownMenuItem></DropdownMenuContent>
  </DropdownMenu> : <ContextMenu><ContextMenuTrigger asChild><button>Options</button></ContextMenuTrigger>
    <ContextMenuContent><ContextMenuItem>First</ContextMenuItem><ContextMenuItem onSelect={select}>Second</ContextMenuItem></ContextMenuContent>
  </ContextMenu>);
  const trigger = screen.getByRole("button");
  async function open() {
    trigger.focus();
    if (kind === "dropdown") await user.keyboard("{ArrowDown}");
    else fireEvent.contextMenu(trigger);
    await screen.findByRole("menu");
  }
  await open();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await open();
  await user.keyboard("{Home}{ArrowDown}{Enter}");
  expect(select).toHaveBeenCalledOnce();
});
