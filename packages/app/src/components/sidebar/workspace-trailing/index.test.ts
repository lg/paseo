import { describe, expect, it } from "vitest";
import { hasSidebarWorkspaceTrailing, resolveSidebarWorkspaceDiffStat } from "./index";

describe("sidebar workspace trailing diff stat", () => {
  it("returns explicit diffStat including zero-line changes", () => {
    expect(
      resolveSidebarWorkspaceDiffStat({
        diffStat: { additions: 0, deletions: 0 },
        archiveHasUncommittedChanges: false,
      }),
    ).toEqual({ additions: 0, deletions: 0 });
  });

  it("falls back to +0 -0 when a workspace has uncommitted changes without a diffStat", () => {
    expect(
      resolveSidebarWorkspaceDiffStat({
        diffStat: null,
        archiveHasUncommittedChanges: true,
      }),
    ).toEqual({ additions: 0, deletions: 0 });
    expect(
      hasSidebarWorkspaceTrailing({
        diffStat: null,
        archiveHasUncommittedChanges: true,
      } as Parameters<typeof hasSidebarWorkspaceTrailing>[0]),
    ).toBe(true);
  });

  it("returns null for clean workspaces with no diffStat", () => {
    expect(
      resolveSidebarWorkspaceDiffStat({
        diffStat: null,
        archiveHasUncommittedChanges: false,
      }),
    ).toBeNull();
    expect(
      resolveSidebarWorkspaceDiffStat({
        diffStat: null,
        archiveHasUncommittedChanges: null,
      }),
    ).toBeNull();
  });
});
