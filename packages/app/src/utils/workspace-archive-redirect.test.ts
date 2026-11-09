import type { Href } from "expo-router";
import { describe, expect, it } from "vitest";
import {
  redirectIfArchivingActiveWorkspace,
  type RedirectIfArchivingActiveWorkspaceDeps,
} from "@/utils/workspace-archive-redirect";

function createFakeRouter(): {
  deps: RedirectIfArchivingActiveWorkspaceDeps;
  routes: Href[];
  sidebarReveals: () => number;
} {
  const routes: Href[] = [];
  let reveals = 0;
  return {
    routes,
    sidebarReveals: () => reveals,
    deps: {
      navigateToRoute: (route) => {
        routes.push(route);
      },
      revealSidebar: () => {
        reveals += 1;
      },
    },
  };
}

describe("redirectIfArchivingActiveWorkspace", () => {
  it("does not replace the route when archiving an inactive workspace", () => {
    const { deps, routes, sidebarReveals } = createFakeRouter();

    expect(
      redirectIfArchivingActiveWorkspace(
        {
          serverId: "server-1",
          workspaceId: "feature",
          activeWorkspaceSelection: { serverId: "server-1", workspaceId: "main" },
        },
        deps,
      ),
    ).toBe(false);

    expect(routes).toEqual([]);
    expect(sidebarReveals()).toBe(0);
  });

  it("goes home and reveals the sidebar when archiving the active workspace", () => {
    const { deps, routes, sidebarReveals } = createFakeRouter();

    expect(
      redirectIfArchivingActiveWorkspace(
        {
          serverId: "server-1",
          workspaceId: "feature",
          activeWorkspaceSelection: { serverId: "server-1", workspaceId: "feature" },
        },
        deps,
      ),
    ).toBe(true);

    expect(routes).toEqual(["/open-project"]);
    expect(sidebarReveals()).toBe(1);
  });
});
