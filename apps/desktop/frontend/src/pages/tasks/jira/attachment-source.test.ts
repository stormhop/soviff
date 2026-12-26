import { describe, expect, it } from "vitest";
import { jiraAttachmentSource } from "./api";
import type { JiraAttachment } from "./types";

const attachments: JiraAttachment[] = [
  { id: "7", filename: "diagram one.png", mimeType: "image/png", size: 12 },
  { id: "8", filename: "diagram.png", mimeType: "image/png", size: 14 },
  { id: "9", filename: "diagram.png", mimeType: "image/png", size: 15 },
];

describe("Jira attachment source", () => {
  it("maps a wiki attachment filename to the configured site, issue, and ID", () => {
    expect(jiraAttachmentSource("diagram%20one.png", "site-a", "APP-1", attachments)).toBe(
      "/api/jira/attachment?siteId=site-a&key=APP-1&id=7",
    );
  });

  it("uses the attachment ID for wiki URLs with duplicate filenames", () => {
    expect(jiraAttachmentSource("9/diagram.png", "site-a", "APP-1", attachments)).toBe(
      "/api/jira/attachment?siteId=site-a&key=APP-1&id=9",
    );
    expect(jiraAttachmentSource("7/missing.png", "site-a", "APP-1", attachments)).toBeUndefined();
    expect(jiraAttachmentSource("%E0%A4%A/file.png", "site-a", "APP-1", attachments)).toBeUndefined();
  });

  it("does not construct a request for a missing site or attachment", () => {
    expect(jiraAttachmentSource("diagram.png", undefined, "APP-1", attachments)).toBeUndefined();
    expect(jiraAttachmentSource("unknown.png", "site-a", "APP-1", attachments)).toBeUndefined();
    expect(jiraAttachmentSource("%E0%A4%A", "site-a", "APP-1", attachments)).toBeUndefined();
  });
});
