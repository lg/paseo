import { describe, expect, it } from "vitest";
import { countArchivedWorkspaces } from "./archived-workspace-count.js";

const ARCHIVED_AT = "2026-10-26T12:00:00.000Z";

describe("countArchivedWorkspaces", () => {
  it("counts each archived workspace with an archived agent once", () => {
    expect(
      countArchivedWorkspaces({
        agents: [
          { workspaceId: "ws-1", archivedAt: ARCHIVED_AT },
          { workspaceId: "ws-1", archivedAt: ARCHIVED_AT },
          { workspaceId: "ws-2", archivedAt: ARCHIVED_AT },
        ],
        workspaces: [
          { workspaceId: "ws-1", projectId: "p-1", archivedAt: ARCHIVED_AT },
          { workspaceId: "ws-2", projectId: "p-1", archivedAt: ARCHIVED_AT },
        ],
        projects: [{ projectId: "p-1" }],
      }),
    ).toBe(2);
  });

  it("skips what the sidebar's list skips", () => {
    expect(
      countArchivedWorkspaces({
        agents: [
          // An open workspace whose tab was closed.
          { workspaceId: "open", archivedAt: ARCHIVED_AT },
          // An archived workspace whose agent is not archived.
          { workspaceId: "live-agent", archivedAt: null },
          // A workspace whose project is gone, so History has no placement for it.
          { workspaceId: "no-project", archivedAt: ARCHIVED_AT },
          { workspaceId: undefined, archivedAt: ARCHIVED_AT },
        ],
        workspaces: [
          { workspaceId: "open", projectId: "p-1", archivedAt: null },
          { workspaceId: "live-agent", projectId: "p-1", archivedAt: ARCHIVED_AT },
          { workspaceId: "no-project", projectId: "p-gone", archivedAt: ARCHIVED_AT },
          // Archived with no agents at all.
          { workspaceId: "empty", projectId: "p-1", archivedAt: ARCHIVED_AT },
        ],
        projects: [{ projectId: "p-1" }],
      }),
    ).toBe(0);
  });
});
