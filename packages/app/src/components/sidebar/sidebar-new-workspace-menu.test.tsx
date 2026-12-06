/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React, { type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { defaultHostAppearance } from "@/hosts/appearance";
import { AddHostProvider } from "@/hosts/add-host";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import {
  useSessionStore,
  type ProjectDescriptor,
  type WorkspaceDescriptor,
} from "@/stores/session-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import type { HostProfile } from "@/types/host-connection";
import { useSidebarRailStore } from "@/vertical-bar/sidebar-rail-store";
import { SidebarModelProvider, useSidebarModel } from "./sidebar-model";
import { SidebarNewWorkspaceMenu, SidebarRailMenusSource } from "./sidebar-new-workspace-menu";

void testI18n;

vi.hoisted(() => {
  (globalThis as unknown as { __DEV__: boolean }).__DEV__ = false;
});

vi.mock("expo-router", () => ({
  router: { navigate: vi.fn() },
}));

vi.mock("@/hooks/use-agent-history", () => ({
  useAgentHistory: () => ({ agents: [] }),
}));

vi.mock("@/projects/icons", () => ({
  useProjectIcons: () => new Map<string, string | null>(),
}));

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => children as ReactElement,
  TooltipTrigger: ({ children }: { children: ReactNode }) => children as ReactElement,
  TooltipContent: () => null,
}));

vi.mock("@/components/ui/menu", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/menu")>();
  return {
    ...actual,
    MenuRoot: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    MenuTrigger: ({ children, testID }: { children: ReactNode; testID?: string }) => (
      <div data-testid={testID}>{children}</div>
    ),
    MenuSurface: ({ children, testID }: { children: ReactNode; testID?: string }) => (
      <div data-testid={testID}>{children}</div>
    ),
    MenuItem: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    MenuSubTrigger: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    MenuSeparator: () => null,
    useIsCollectingNativeMenu: () => false,
  };
});

vi.mock("@/components/ui/menu/menu-headless", () => ({
  HeadlessNativeMenu: ({ children }: { children: ReactNode }) => (
    <div data-testid="rail-menu">{children}</div>
  ),
}));

vi.mock("@/components/sidebar/sidebar-help-menu", () => ({
  SidebarHelpMenuItems: () => null,
}));

function hostProfile(serverId: string, label: string): HostProfile {
  const now = "2026-11-29T00:00:00.000Z";
  return {
    serverId,
    label,
    appearance: defaultHostAppearance(),
    lifecycle: {},
    connections: [],
    preferredConnectionId: null,
    createdAt: now,
    updatedAt: now,
  };
}

function setHostProfiles(hosts: HostProfile[]): void {
  (
    getHostRuntimeStore() as unknown as {
      setHostsAndSync: (hosts: HostProfile[]) => void;
    }
  ).setHostsAndSync(hosts);
}

function makeWorkspace(input: {
  id: string;
  projectId: string;
  projectDisplayName: string;
  projectRootPath: string;
  background?: boolean;
  labels?: string[];
  createdAt?: Date;
}): WorkspaceDescriptor {
  return {
    createdAt: input.createdAt ?? new Date("2026-11-29T12:00:00.000Z"),
    lastUserMessageAt: null,
    id: input.id,
    projectId: input.projectId,
    projectDisplayName: input.projectDisplayName,
    projectRootPath: input.projectRootPath,
    workspaceDirectory: input.projectRootPath,
    projectKind: "git",
    workspaceKind: "local_checkout",
    name: input.id,
    status: "done",
    archivingAt: null,
    statusEnteredAt: null,
    diffStat: null,
    scripts: [],
    background: input.background ?? false,
    labels: input.labels,
  };
}

function projectHostIds(
  projects: readonly { hosts: readonly { projectId: string }[] }[],
): string[] {
  return projects.flatMap((p) => p.hosts.map((h) => h.projectId));
}

function seedHost(
  serverId: string,
  projects: ProjectDescriptor[],
  workspaces: WorkspaceDescriptor[],
): void {
  const runtime = getHostRuntimeStore();
  useSessionStore.getState().initializeSession(serverId, null as unknown as DaemonClient);
  for (const project of projects) {
    runtime.acceptProjectSnapshot(serverId, project);
  }
  runtime.acceptWorkspaceSnapshots(serverId, workspaces);
  useSessionStore.getState().setHasHydratedWorkspaces(serverId, true);
}

describe("SidebarNewWorkspaceMenu filtering", () => {
  let root: Root | null = null;
  let container: HTMLElement | null = null;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("React", React);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    useSidebarViewStore.setState({
      showBackground: false,
      labelFilter: { labels: [] },
    });
    useSidebarCollapsedSectionsStore.setState({
      collapsedProjectKeys: new Set(),
      collapsedWorkspaceGroupKeys: new Set(),
      collapsedPinned: false,
    });
    useSidebarOrderStore.setState({
      projectOrder: [],
      pinnedWorkspaceOrder: [],
    });
    useSidebarRailStore.setState({
      newWorkspaceMenu: null,
      helpMenu: null,
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    act(() => {
      setHostProfiles([]);
      useSessionStore.getState().clearSession("local");
      useSessionStore.getState().clearSession("claws");
    });
    vi.unstubAllGlobals();
  });

  function launcherIds(rootSelector: string): string[] {
    const scope = container?.querySelector(rootSelector);
    if (!scope) return [];
    return Array.from(
      scope.querySelectorAll<HTMLElement>('[data-testid^="sidebar-project-launcher-"]'),
    )
      .map((el) => el.getAttribute("data-testid") ?? "")
      .filter(
        (id) =>
          id !== "sidebar-project-launcher" &&
          id !== "sidebar-project-launcher-all" &&
          !id.endsWith("-host-badge"),
      );
  }

  it("keeps projects whose only active workspaces are hidden background workspaces on all hosts", () => {
    act(() => {
      setHostProfiles([hostProfile("local", "Mac"), hostProfile("claws", "claws")]);
      seedHost(
        "local",
        [
          {
            projectId: "prj-alpha",
            projectKey: "remote:github.com/lg/alpha",
            projectDisplayName: "alpha",
            projectCustomName: null,
            projectRootPath: "/Users/lg/alpha",
            projectKind: "git",
          },
          {
            projectId: "prj-claws-local",
            projectKey: "remote:github.com/lg/claws",
            projectDisplayName: "claws",
            projectCustomName: null,
            projectRootPath: "/Users/lg/claws",
            projectKind: "git",
          },
        ],
        [
          makeWorkspace({
            id: "ws-alpha",
            projectId: "prj-alpha",
            projectDisplayName: "alpha",
            projectRootPath: "/Users/lg/alpha",
          }),
          makeWorkspace({
            id: "ws-claws-bg",
            projectId: "prj-claws-local",
            projectDisplayName: "claws",
            projectRootPath: "/Users/lg/claws",
            background: true,
          }),
        ],
      );
      seedHost(
        "claws",
        [
          {
            projectId: "prj-claws-remote",
            projectKey: "remote:github.com/lg/claws",
            projectDisplayName: "claws",
            projectCustomName: null,
            projectRootPath: "/Users/claws/claws",
            projectKind: "git",
          },
        ],
        [],
      );
    });

    interface ModelSnapshot {
      filteredProjectIds: string[];
      allProjectIds: string[];
      allIconTargetProjectIds: string[];
    }
    const probe: { current: ModelSnapshot | null } = { current: null };
    function Probe() {
      const model = useSidebarModel();
      probe.current = {
        filteredProjectIds: projectHostIds(model.projects),
        allProjectIds: projectHostIds(model.allProjects),
        allIconTargetProjectIds: model.allProjectIconTargets.map((t) => t.projectId),
      };
      return null;
    }

    act(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <AddHostProvider>
            <SidebarModelProvider>
              <Probe />
              <div id="menu-host">
                <SidebarNewWorkspaceMenu />
              </div>
              <div id="rail-host">
                <SidebarRailMenusSource onBeforeNavigate={vi.fn()} />
              </div>
            </SidebarModelProvider>
          </AddHostProvider>
        </QueryClientProvider>,
      );
    });

    // The sidebar list still hides the background-only project while showBackground is off.
    expect(probe.current?.filteredProjectIds).toEqual(["prj-alpha"]);
    expect(probe.current?.allProjectIds).toEqual([
      "prj-alpha",
      "prj-claws-local",
      "prj-claws-remote",
    ]);
    expect(probe.current?.allIconTargetProjectIds).toContain("prj-claws-local");

    // Both hosts for claws appear in the `+` launcher and rail menu.
    expect(launcherIds("#menu-host")).toEqual([
      "sidebar-project-launcher-local-prj-alpha",
      "sidebar-project-launcher-local-prj-claws-local",
      "sidebar-project-launcher-claws-prj-claws-remote",
    ]);
    expect(launcherIds("#rail-host")).toEqual([
      "sidebar-project-launcher-local-prj-alpha",
      "sidebar-project-launcher-local-prj-claws-local",
      "sidebar-project-launcher-claws-prj-claws-remote",
    ]);
  });

  it("keeps projects in the launcher when a sidebar label filter hides their workspaces", () => {
    act(() => {
      useSidebarViewStore.setState({
        showBackground: false,
        labelFilter: { labels: ["urgent"] },
      });
      setHostProfiles([hostProfile("local", "Mac")]);
      seedHost(
        "local",
        [
          {
            projectId: "prj-labeled",
            projectKey: "remote:github.com/lg/labeled",
            projectDisplayName: "labeled",
            projectCustomName: null,
            projectRootPath: "/Users/lg/labeled",
            projectKind: "git",
          },
          {
            projectId: "prj-other",
            projectKey: "remote:github.com/lg/other",
            projectDisplayName: "other",
            projectCustomName: null,
            projectRootPath: "/Users/lg/other",
            projectKind: "git",
          },
        ],
        [
          makeWorkspace({
            id: "ws-labeled",
            projectId: "prj-labeled",
            projectDisplayName: "labeled",
            projectRootPath: "/Users/lg/labeled",
            labels: ["urgent"],
          }),
          makeWorkspace({
            id: "ws-other",
            projectId: "prj-other",
            projectDisplayName: "other",
            projectRootPath: "/Users/lg/other",
          }),
        ],
      );
    });

    act(() => {
      root?.render(
        <QueryClientProvider client={queryClient}>
          <SidebarModelProvider>
            <div id="menu-host">
              <SidebarNewWorkspaceMenu />
            </div>
          </SidebarModelProvider>
        </QueryClientProvider>,
      );
    });

    expect(launcherIds("#menu-host")).toEqual([
      "sidebar-project-launcher-local-prj-labeled",
      "sidebar-project-launcher-local-prj-other",
    ]);
  });
});
