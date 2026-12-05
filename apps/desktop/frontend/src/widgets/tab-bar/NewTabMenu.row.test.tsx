// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DropdownMenu,
  DropdownMenuContent,
} from "../../shared/ui/dropdown-menu";
import { TooltipProvider } from "../../shared/ui/tooltip";
import type { Provider } from "../../entities/provider/model/types";
import { NewTabMenu } from "./NewTabMenu";

vi.mock("../../shared/api/query-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared/api/query-client")>();
  return {
    ...actual,
    useProviderModelsQuery: () => ({ data: { models: ["gpt-5.4"] }, isFetching: false }),
  };
});

afterEach(cleanup);

const codex: Provider = {
  id: "codex",
  kind: "codex",
  name: "Codex",
  binary: "codex",
  model: "gpt-5.4",
  ready: true,
};

function renderMenu(newChat = vi.fn()) {
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <DropdownMenu open>
          <DropdownMenuContent>
            <NewTabMenu
              agents={[codex]}
              repo="/repo"
              newChat={newChat}
              newTerminal={vi.fn()}
              newBrowser={vi.fn()}
              newMarkdown={vi.fn()}
              openMarkdown={vi.fn()}
              openFile={vi.fn()}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { newChat };
}

describe("NewTabMenu agent split row", () => {
  it("only opens the model submenu when hovering the right chevron trigger", async () => {
    const { newChat } = renderMenu();
    const rowItem = screen.getByRole("menuitem", { name: /Codex$/ });
    const chevronTrigger = screen.getByRole("menuitem", { name: "Choose Codex model" });

    fireEvent.pointerMove(rowItem, { pointerType: "mouse" });
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(screen.queryByPlaceholderText("Search Codex models…")).toBeNull();

    fireEvent.pointerMove(chevronTrigger, { pointerType: "mouse" });
    await waitFor(() => {
      expect(screen.getByPlaceholderText("Search Codex models…")).toBeTruthy();
    });

    fireEvent.click(rowItem);
    expect(newChat).toHaveBeenCalledWith("codex", undefined);
  });
});
