import { describe, expect, it } from "vitest";
import { fieldChoiceValue, splitFieldChanges, type EditableField } from "./field-operations";

const fields: Record<string, EditableField> = {
  points: {
    name: "Points",
    required: false,
    schema: { type: "number" },
    operations: ["set"],
    current: 3,
    editable: true,
  },
  components: {
    name: "Components",
    required: false,
    schema: { type: "array", items: "component" },
    operations: ["add", "remove"],
    current: [
      { id: "1", name: "API" },
      { id: "2", name: "UI" },
    ],
    editable: true,
  },
  labels: {
    name: "Labels",
    required: false,
    schema: { type: "array", items: "string" },
    operations: ["add"],
    current: ["keep", "legacy"],
    editable: true,
  },
  unsupported: { name: "Unsupported", required: false, schema: { type: "array", items: "nested" }, editable: false },
};

describe("Jira field operation split", () => {
  it("encodes primitive collection values and object references by schema", () => {
    expect(fieldChoiceValue("release", true, "string")).toBe("release");
    expect(fieldChoiceValue({ value: "new" }, true, "string")).toBe("new");
    expect(fieldChoiceValue({ id: "3", name: "Workflow" }, true, "component")).toEqual({ id: "3" });
    expect(fieldChoiceValue({ name: "Sam Rivera" }, true, "user", true)).toEqual({ name: "Sam Rivera" });
  });

  it("keeps set fields and other supported values unchanged", () => {
    expect(splitFieldChanges(fields, { points: 5 })).toEqual({
      fields: { points: 5 },
    });
  });

  it("sends collection changes as add and remove deltas", () => {
    expect(
      splitFieldChanges(fields, {
        components: [
          { id: "2", name: "UI" },
          { id: "3", name: "Data" },
        ],
      }),
    ).toEqual({
      fields: {},
      fieldOperations: {
        components: { add: [{ id: "3", name: "Data" }], remove: [{ id: "1", name: "API" }] },
      },
    });
  });

  it("keeps existing values when Jira allows additions only", () => {
    expect(splitFieldChanges(fields, { labels: ["keep", "legacy", "new"] })).toEqual({
      fields: {},
      fieldOperations: { labels: { add: ["new"], remove: [] } },
    });
  });

  it("does not send unsupported or read-only fields", () => {
    expect(splitFieldChanges(fields, { unsupported: ["value"] })).toEqual({
      fields: {},
    });
  });
});
