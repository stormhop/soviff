// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppUpdatesSection } from "./AppUpdatesSection";

vi.mock("../../../shared/i18n/use-translate", () => ({
  msg: (text: string) => (text === "App updates" ? "Обновления приложения" : text === "Update mode" ? "Режим обновлений" : text),
}));

afterEach(cleanup);

it("keeps search anchors when the interface is translated", () => {
  const { container } = render(<AppUpdatesSection />);
  expect(container.querySelector("#app-updates")?.textContent).toContain("Обновления приложения");
  expect(container.querySelector("#update-mode")?.textContent).toContain("Режим обновлений");
});
