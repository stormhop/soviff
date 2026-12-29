import { describe, expect, it } from "vitest";
import {
  applyCommitTemplate,
  extractCommitTicket,
  filterCommitTemplates,
  inferTemplateMode,
  isCommitMessageSaved,
  resolveCommitTemplate,
  suggestTemplateLabel,
  templateFromMessage,
  type CommitTemplate,
} from "./commit-templates";

const sampleTemplates: CommitTemplate[] = [
  { id: "1", scope: "p-1", label: "UI feature", text: "feat(ui): ", mode: "prefix", pinned: true, sortOrder: 0 },
  { id: "2", scope: "p-1", label: "Bugfix", text: "fix(scm): ", mode: "prefix", pinned: false, sortOrder: 1 },
  { id: "3", scope: "p-1", label: "Ticket", text: "[{{ticket}}] ", mode: "prefix", pinned: false, sortOrder: 2 },
  { id: "4", scope: "global", label: "WIP", text: "chore: wip", mode: "replace", pinned: false, sortOrder: 3 },
];

describe("commit template helpers", () => {
  it("extracts ticket from linked items before falling back to branch name", () => {
    expect(
      extractCommitTicket({
        branch: "fix/PAY-819-retry",
        linkedItems: [{ provider: "jira", type: "issue", number: 0, identifier: "SOV-42" }],
      }),
    ).toBe("SOV-42");

    expect(
      extractCommitTicket({
        branch: "feat/pay-819-retry",
      }),
    ).toBe("PAY-819");

    expect(
      extractCommitTicket({
        branch: "main",
        linkedItems: [{ provider: "github", type: "issue", number: 123 }],
      }),
    ).toBe("#123");
  });

  it("resolves template variables and preserves unresolved placeholders", () => {
    expect(
      resolveCommitTemplate("[{{ticket}}] {{project}} ({{branch}})", {
        branch: "fix/PAY-819-retry",
        projectName: "billing-api",
      }),
    ).toBe("[PAY-819] billing-api (fix/PAY-819-retry)");

    expect(resolveCommitTemplate("[{{ticket}}] fix", { branch: "main" })).toBe("[{{ticket}}] fix");
  });

  it("takes the part of the branch after the last slash", () => {
    const ctx = {
      branch: "18.0.x/APP-10325",
      linkedItems: [{ provider: "gitlab", type: "mr", number: 7 }],
    };
    expect(resolveCommitTemplate("feat: [{{branch-tail}}] ", ctx)).toBe("feat: [APP-10325] ");
    expect(resolveCommitTemplate("[{{branch-tail}}]", { branch: "APP-7" })).toBe("[APP-7]");
    expect(resolveCommitTemplate("[{{branch-tail}}]", {})).toBe("[{{branch-tail}}]");
  });

  it("turns a written message into a reusable format", () => {
    const ctx = { branch: "18.0.x/APP-10325" };
    const text = templateFromMessage("feat: [APP-10325] Move the helper", ctx);
    expect(text).toBe("feat: [{{branch-tail}}] ");
    expect(inferTemplateMode(text)).toBe("prefix");
    expect(templateFromMessage("fix(ui)!: [APP-10325] Fix", ctx)).toBe("fix(ui)!: [{{branch-tail}}] ");
    expect(templateFromMessage("Fix layout [APP-10325] again", ctx)).toBe("Fix layout [{{branch-tail}}] again");
    expect(templateFromMessage("feat: [APP-1] Other", ctx)).toBe("feat: [APP-1] Other");
    const saved = [{ ...sampleTemplates[0], text }];
    expect(isCommitMessageSaved("feat: [APP-10325] Move the helper", saved, ctx)).toBe(true);
    expect(applyCommitTemplate("Move the helper", saved[0], saved, { branch: "18.0.x/APP-2" })).toBe(
      "feat: [APP-2] Move the helper",
    );
  });

  it("applies prefix templates by prepending or swapping an existing known prefix", () => {
    const ctx = { branch: "fix/PAY-819-retry", projectName: "billing-api" };
    expect(applyCommitTemplate("tighten retries", sampleTemplates[0], sampleTemplates, ctx)).toBe(
      "feat(ui): tighten retries",
    );
    expect(applyCommitTemplate("feat(ui): tighten retries", sampleTemplates[1], sampleTemplates, ctx)).toBe(
      "fix(scm): tighten retries",
    );
    expect(applyCommitTemplate("feat(ui): tighten retries", sampleTemplates[3], sampleTemplates, ctx)).toBe(
      "chore: wip",
    );
    expect(applyCommitTemplate("/ui", sampleTemplates[0], sampleTemplates, ctx)).toBe("feat(ui): ");
  });

  it("detects saved messages, infers mode, suggests labels, and filters queries", () => {
    const ctx = { branch: "fix/PAY-819-retry" };
    expect(isCommitMessageSaved("chore: wip", sampleTemplates, ctx)).toBe(true);
    expect(isCommitMessageSaved("[PAY-819]", sampleTemplates, ctx)).toBe(true);
    expect(isCommitMessageSaved("custom commit", sampleTemplates, ctx)).toBe(false);

    expect(inferTemplateMode("feat(ui): ")).toBe("prefix");
    expect(inferTemplateMode("chore: wip")).toBe("replace");
    expect(inferTemplateMode("feat: title\n\nbody")).toBe("replace");

    expect(suggestTemplateLabel("Short title")).toBe("Short title");
    expect(suggestTemplateLabel("A very long commit title that exceeds twenty eight chars")).toBe(
      "A very long commit title th…",
    );

    expect(filterCommitTemplates(sampleTemplates, "scm").map((t) => t.id)).toEqual(["2"]);
    expect(filterCommitTemplates(sampleTemplates, "wip").map((t) => t.id)).toEqual(["4"]);
  });
});
