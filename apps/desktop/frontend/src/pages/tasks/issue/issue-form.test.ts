import { describe, expect, it } from "vitest";
import { draftChanged, draftFrom, issueBody, missingField, type IssueTemplate } from "./issue-form";

const template: IssueTemplate = {
  file: "bug.yml",
  name: "Bug",
  title: "[Bug]: ",
  labels: ["bug"],
  fields: [
    { type: "markdown", id: "intro", value: "Thanks" },
    { type: "input", id: "version", label: "Version", required: true },
    { type: "textarea", id: "logs", label: "Logs", render: "shell" },
    { type: "dropdown", id: "os", label: "System", multiple: true, default: 0, options: [{ label: "macOS" }, { label: "Linux" }] },
    { type: "checkboxes", id: "terms", label: "Checks", options: [{ label: "Searched", required: true }, { label: "Optional" }] },
  ],
};

describe("issue form", () => {
  it("starts from the template defaults", () => {
    const draft = draftFrom(template);
    expect(draft).toMatchObject({ title: "[Bug]: ", labels: [{ name: "bug" }], values: { version: "", logs: "", os: [0], terms: [] } });
    expect(draft.values).not.toHaveProperty("intro");
    expect(draftFrom(undefined, "Default text").body).toBe("Default text");
  });
  it("writes answers the way GitHub does", () => {
    const draft = draftFrom(template);
    draft.values = { version: " 1.2 ", logs: "a ``` b", os: [1, 0], terms: [0] };
    expect(issueBody(template, draft)).toBe(
      "### Version\n\n1.2\n\n### Logs\n\n````shell\na ``` b\n````\n\n### System\n\nmacOS, Linux\n\n### Checks\n\n- [x] Searched\n- [ ] Optional",
    );
    draft.values = {};
    expect(issueBody(template, draft)).toContain("### Version\n\n_No response_");
  });
  it("finds required fields without an answer", () => {
    const missing = (values: ReturnType<typeof draftFrom>["values"]) =>
      template.fields!.filter((field) => missingField(field, values[field.id])).map((field) => field.id);
    expect(missing({ version: "  ", terms: [1] })).toEqual(["version", "terms"]);
    expect(missing({ version: "1", terms: [0] })).toEqual([]);
  });
  it("notices edits", () => {
    const draft = draftFrom(template);
    expect(draftChanged(draft, draftFrom(template))).toBe(false);
    expect(draftChanged({ ...draft, assignees: ["anna"] }, draftFrom(template))).toBe(true);
  });
});
