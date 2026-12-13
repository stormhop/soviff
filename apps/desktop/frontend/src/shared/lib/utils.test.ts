import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("theme utilities", () => {
  it("merges sizes independently from text colors", () => {
    expect(cn("text-ui text-foreground", "text-xs")).toBe("text-foreground text-xs");
    expect(cn("text-muted-foreground text-settings-detail", "text-primary")).toBe("text-settings-detail text-primary");
    expect(cn("text-chat-code text-chat-code-foreground")).toBe("text-chat-code text-chat-code-foreground");
  });

  it("allows explicit surface overrides", () => {
    expect(cn("shadow-dialog rounded-menu", "shadow-none rounded-none")).toBe("shadow-none rounded-none");
  });
});
