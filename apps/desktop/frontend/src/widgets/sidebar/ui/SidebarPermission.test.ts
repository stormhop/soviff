import { describe, expect, it } from "vitest";
import { collectVisibleTeamApprovalIds } from "./SidebarPermission";

describe("visible team approval deduplication", () => {
  it("hides only the approval visibly shown by an active coordinator chat", () => {
    expect(
      collectVisibleTeamApprovalIds(new Set(["coordinator"]), {
        coordinator: "shared-approval",
      }),
    ).toEqual(new Set(["shared-approval"]));
    expect(
      collectVisibleTeamApprovalIds(new Set(), {
        coordinator: "shared-approval",
      }),
    ).toEqual(new Set());
    expect(collectVisibleTeamApprovalIds(new Set(["coordinator"]), {})).toEqual(
      new Set(),
    );
    expect(
      collectVisibleTeamApprovalIds(new Set(["other-coordinator"]), {
        coordinator: "shared-approval",
      }),
    ).toEqual(new Set());
  });
});
