import { describe, expect, it } from "vitest";
import { selectArchivedWorkspaces } from "./archived-workspaces.js";
import { createPersistedWorkspaceRecord } from "./workspace-registry.js";

const ARCHIVED_AT = "2026-10-26T12:00:00.000Z";

function workspace(input: {
  workspaceId: string;
  projectId?: string;
  archivedAt: string | null;
  background?: boolean;
}) {
  return createPersistedWorkspaceRecord({
    workspaceId: input.workspaceId,
    projectId: input.projectId ?? "p-1",
    cwd: `/repo/${input.workspaceId}`,
    kind: "worktree",
    displayName: input.workspaceId,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    archivedAt: input.archivedAt,
    background: input.background,
  });
}

function agent(id: string, workspaceId: string | undefined, updatedAt = ARCHIVED_AT) {
  return { id, workspaceId, updatedAt };
}

function select(input: Parameters<typeof selectArchivedWorkspaces>[0]) {
  return selectArchivedWorkspaces(input).map((entry) => [
    entry.workspace.workspaceId,
    entry.agentId,
  ]);
}

describe("selectArchivedWorkspaces", () => {
  it("lists archived workspaces newest archive first, whatever state their agents are in", () => {
    expect(
      select({
        workspaces: [
          workspace({ workspaceId: "older", archivedAt: "2026-10-26T12:00:00.000Z" }),
          workspace({ workspaceId: "newer", archivedAt: "2026-10-27T12:00:00.000Z" }),
        ],
        projects: [{ projectId: "p-1" }],
        // The agents' own archive state never comes into it.
        agents: [agent("a-older", "older"), agent("a-newer", "newer")],
      }),
    ).toEqual([
      ["newer", "a-newer"],
      ["older", "a-older"],
    ]);
  });

  it("opens each workspace on its most recently updated public agent", () => {
    expect(
      select({
        workspaces: [workspace({ workspaceId: "ws", archivedAt: ARCHIVED_AT })],
        projects: [{ projectId: "p-1" }],
        agents: [
          agent("old", "ws", "2026-10-26T12:00:00.000Z"),
          agent("new", "ws", "2026-10-27T12:00:00.000Z"),
          { ...agent("helper", "ws", "2026-10-28T12:00:00.000Z"), internal: true },
          agent("loose", undefined, "2026-10-28T12:00:00.000Z"),
        ],
      }),
    ).toEqual([["ws", "new"]]);
  });

  it("skips open, background, project-less and agentless workspaces", () => {
    expect(
      select({
        workspaces: [
          workspace({ workspaceId: "open", archivedAt: null }),
          workspace({ workspaceId: "background", archivedAt: ARCHIVED_AT, background: true }),
          workspace({ workspaceId: "no-project", projectId: "p-gone", archivedAt: ARCHIVED_AT }),
          // What deleting a workspace from the Archived group leaves behind.
          workspace({ workspaceId: "deleted", archivedAt: ARCHIVED_AT }),
          workspace({ workspaceId: "kept", archivedAt: ARCHIVED_AT }),
        ],
        projects: [{ projectId: "p-1" }],
        agents: ["open", "background", "no-project", "kept"].map((id) => agent(`a-${id}`, id)),
      }),
    ).toEqual([["kept", "a-kept"]]);
  });
});
