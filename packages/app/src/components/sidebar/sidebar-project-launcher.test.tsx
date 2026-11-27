/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React, { type ReactElement } from "react";
import { act, fireEvent } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import { SidebarProjectLauncher } from "@/components/sidebar/sidebar-project-launcher";
import type { HostBadgeModel } from "@/hosts/appearance";
import { createProjectIconTarget, type ProjectIconTarget } from "@/projects/icon-target";

void testI18n;

const { navigateMock, hostsState, multiplicityServerIds, iconByPlacement, hostBadges } = vi.hoisted(
  () => ({
    navigateMock: vi.fn(),
    hostBadges: new Map<string, HostBadgeModel>(),
    iconByPlacement: new Map<string, string>(),
    hostsState: { value: [] as Array<{ serverId: string; label?: string }> },
    multiplicityServerIds: new Set<string>(),
  }),
);

vi.mock("expo-router", () => ({
  router: { navigate: navigateMock },
}));

vi.mock("@/stores/session-store", () => ({
  useSessionStore: <T,>(selector: (state: { sessions: Record<string, never> }) => T) =>
    selector({ sessions: {} }),
}));

vi.mock("@/hooks/use-agent-history", () => ({
  useAgentHistory: () => ({ agents: [] }),
}));

vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => hostsState.value,
}));

vi.mock("@/runtime/host-features", () => ({
  useHostFeatureMap: (serverIds: readonly string[], feature: string) =>
    new Map(
      serverIds.map((serverId) => [
        serverId,
        feature === "workspaceMultiplicity" && multiplicityServerIds.has(serverId),
      ]),
    ),
}));

vi.mock("@/hosts/use-host-badges", () => ({
  useHostBadges: () => hostBadges,
}));

vi.mock("@/projects/icons", () => ({
  useProjectIcons: ({ projects }: { projects: readonly ProjectIconTarget[] }) =>
    new Map(
      projects.map((target) => [
        target.projectViewKey,
        iconByPlacement.get(`${target.serverId}:${target.projectId}`) ?? null,
      ]),
    ),
}));

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children as ReactElement,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children as ReactElement,
  TooltipContent: ({ children, testID }: { children: React.ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
}));

type HostInput = Omit<SidebarProjectEntry["hosts"][number], "projectId"> & { projectId?: string };

function project(input: {
  viewKey: string;
  projectName: string;
  projectKind: SidebarProjectEntry["projectKind"];
  hosts: HostInput[];
}): SidebarProjectEntry {
  return {
    viewKey: input.viewKey,
    projectName: input.projectName,
    projectKind: input.projectKind,
    iconWorkingDir: input.hosts[0]?.iconWorkingDir ?? "",
    hosts: input.hosts.map((host) => ({ ...host, projectId: host.projectId ?? input.viewKey })),
    workspaces: [],
  };
}

const gitProject = project({
  viewKey: "alpha",
  projectName: "Alpha App",
  projectKind: "git",
  hosts: [
    {
      serverId: "srv-1",
      projectId: "proj-alpha",
      iconWorkingDir: "/repo/alpha",
      worktreeSupport: "supported",
    },
  ],
});

const plainDirectoryProject = project({
  viewKey: "beta",
  projectName: "Beta",
  projectKind: "directory",
  hosts: [{ serverId: "srv-1", iconWorkingDir: "/repo/beta", worktreeSupport: "unsupported" }],
});

const multiplicityDirectoryProject = project({
  viewKey: "gamma",
  projectName: "Gamma",
  projectKind: "directory",
  hosts: [
    {
      serverId: "srv-2",
      projectId: "proj-gamma",
      iconWorkingDir: "/repo/gamma",
      worktreeSupport: "unsupported",
    },
  ],
});

const blankDirProject = project({
  viewKey: "delta",
  projectName: "Delta",
  projectKind: "git",
  hosts: [{ serverId: "srv-1", iconWorkingDir: "   ", worktreeSupport: "supported" }],
});

const secondHostProject = project({
  viewKey: "epsilon",
  projectName: "Epsilon",
  projectKind: "git",
  hosts: [
    { serverId: "srv-1", iconWorkingDir: "/repo/epsilon", worktreeSupport: "unsupported" },
    {
      serverId: "srv-3",
      projectId: "proj-epsilon-remote",
      iconWorkingDir: "/remote/epsilon",
      worktreeSupport: "supported",
    },
  ],
});

let root: Root | null = null;
let container: HTMLElement | null = null;

function renderLauncher(
  projects: SidebarProjectEntry[],
  onBeforeNavigate?: () => void,
  projectIconTargets: ProjectIconTarget[] = [],
): void {
  act(() => {
    root?.render(
      <SidebarProjectLauncher
        projects={projects}
        projectIconTargets={projectIconTargets}
        onBeforeNavigate={onBeforeNavigate}
      />,
    );
  });
}

function launcherButtonIds(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-testid^="sidebar-project-launcher-"]'),
  )
    .map((element) => element.getAttribute("data-testid") ?? "")
    .filter(
      (testId) =>
        !testId.endsWith("-tooltip") &&
        !testId.endsWith("-host-badge") &&
        testId !== "sidebar-project-launcher-all",
    );
}

function byTestId(testId: string): Element | undefined {
  return Array.from(document.querySelectorAll("[data-testid]")).find(
    (element) => element.getAttribute("data-testid") === testId,
  );
}

function requireButton(key: string): HTMLElement {
  const button = byTestId(`sidebar-project-launcher-${key}`);
  if (!(button instanceof HTMLElement)) {
    throw new Error(`Missing launcher button for ${key}`);
  }
  return button;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  navigateMock.mockClear();
  hostsState.value = [{ serverId: "srv-1" }, { serverId: "srv-2" }, { serverId: "srv-3" }];
  multiplicityServerIds.clear();
  multiplicityServerIds.add("srv-2");
  iconByPlacement.clear();
  hostBadges.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

describe("SidebarProjectLauncher", () => {
  it("shows an icon only for projects whose row offers a new workspace action", () => {
    renderLauncher([
      gitProject,
      plainDirectoryProject,
      multiplicityDirectoryProject,
      blankDirProject,
      secondHostProject,
    ]);

    expect(launcherButtonIds()).toEqual([
      "sidebar-project-launcher-srv-1-proj-alpha",
      "sidebar-project-launcher-srv-2-proj-gamma",
      "sidebar-project-launcher-srv-3-proj-epsilon-remote",
    ]);
  });

  it("labels each icon with its project name, host, and folder", () => {
    renderLauncher([gitProject, multiplicityDirectoryProject]);

    expect(requireButton("srv-1-proj-alpha").getAttribute("aria-label")).toBe(
      "Create a new workspace for Alpha App",
    );
    expect(
      document.querySelector('[data-testid="sidebar-project-launcher-srv-2-proj-gamma-tooltip"]')
        ?.textContent,
    ).toBe("Gammasrv-2/repo/gamma");
  });

  it("calls onBeforeNavigate and opens the new workspace route for the pressed project", () => {
    const calls: string[] = [];
    const onBeforeNavigate = vi.fn(() => calls.push("before"));
    navigateMock.mockImplementation(() => calls.push("navigate"));
    renderLauncher([gitProject, multiplicityDirectoryProject], onBeforeNavigate);

    act(() => {
      fireEvent.click(requireButton("srv-1-proj-alpha"));
    });

    expect(calls).toEqual(["before", "navigate"]);
    expect(navigateMock.mock.calls).toEqual([
      ["/new?serverId=srv-1&dir=%2Frepo%2Falpha&name=Alpha+App&projectId=proj-alpha"],
    ]);
  });

  it("navigates to the first host that can create a workspace", () => {
    renderLauncher([secondHostProject]);

    act(() => {
      fireEvent.click(requireButton("srv-3-proj-epsilon-remote"));
    });

    expect(navigateMock.mock.calls).toEqual([
      ["/new?serverId=srv-3&dir=%2Fremote%2Fepsilon&name=Epsilon&projectId=proj-epsilon-remote"],
    ]);
  });

  it("navigates without onBeforeNavigate", () => {
    renderLauncher([multiplicityDirectoryProject]);

    act(() => {
      fireEvent.click(requireButton("srv-2-proj-gamma"));
    });

    expect(navigateMock.mock.calls).toEqual([
      ["/new?serverId=srv-2&dir=%2Frepo%2Fgamma&name=Gamma&projectId=proj-gamma"],
    ]);
  });

  it("shows one icon per host and badges icons that share a name per host appearance", () => {
    // srv-1 is a host whose badge is hidden, so it is absent from the map.
    hostBadges.set("srv-2", {
      serverId: "srv-2",
      label: "studio",
      color: "violet",
      icon: "server",
      showLabel: false,
    });
    hostBadges.set("srv-3", {
      serverId: "srv-3",
      label: "mini",
      color: "none",
      icon: "server",
      showLabel: true,
    });
    const clawsOnTwoHosts = project({
      viewKey: "claws",
      projectName: "claws",
      projectKind: "git",
      hosts: [
        { serverId: "srv-1", iconWorkingDir: "/repo/claws", worktreeSupport: "supported" },
        { serverId: "srv-2", iconWorkingDir: "/studio/claws", worktreeSupport: "supported" },
        { serverId: "srv-3", iconWorkingDir: "/remote/claws", worktreeSupport: "supported" },
      ],
    });
    renderLauncher([gitProject, clawsOnTwoHosts]);

    const laptopKey = "srv-1-claws";
    const studioKey = "srv-2-claws";
    const miniKey = "srv-3-claws";
    expect(launcherButtonIds()).toEqual([
      "sidebar-project-launcher-srv-1-proj-alpha",
      `sidebar-project-launcher-${laptopKey}`,
      `sidebar-project-launcher-${studioKey}`,
      `sidebar-project-launcher-${miniKey}`,
    ]);
    const badge = (key: string) => byTestId(`sidebar-project-launcher-${key}-host-badge`);
    expect(badge(laptopKey)).toBeUndefined();
    expect(badge(studioKey)?.textContent).toBe("");
    expect(badge(miniKey)?.textContent).toBe("M");
    expect(badge("srv-1-proj-alpha")).toBeUndefined();

    act(() => {
      fireEvent.click(requireButton(miniKey));
    });
    expect(navigateMock.mock.calls).toEqual([
      ["/new?serverId=srv-3&dir=%2Fremote%2Fclaws&name=claws&projectId=claws"],
    ]);
  });

  it("shows each host's own icon and falls back to the project icon", () => {
    const clawsOnThreeHosts = project({
      viewKey: "claws",
      projectName: "claws",
      projectKind: "git",
      hosts: [
        { serverId: "srv-1", iconWorkingDir: "/repo/claws", worktreeSupport: "supported" },
        { serverId: "srv-2", iconWorkingDir: "/other/claws", worktreeSupport: "supported" },
        { serverId: "srv-3", iconWorkingDir: "/remote/claws", worktreeSupport: "supported" },
      ],
    });
    iconByPlacement.set("srv-1:claws", "data:image/png;base64,TE9DQUw=");
    iconByPlacement.set("srv-3:claws", "data:image/png;base64,UkVNT1RF");
    const projectIconTarget = createProjectIconTarget({
      projectViewKey: "claws",
      placement: clawsOnThreeHosts.hosts[0],
    });
    renderLauncher([clawsOnThreeHosts], undefined, projectIconTarget ? [projectIconTarget] : []);

    const iconSrc = (serverId: string) =>
      requireButton(`${serverId}-claws`).querySelector("img")?.getAttribute("src");
    expect(iconSrc("srv-1")).toBe("data:image/png;base64,TE9DQUw=");
    expect(iconSrc("srv-2")).toBe("data:image/png;base64,TE9DQUw=");
    expect(iconSrc("srv-3")).toBe("data:image/png;base64,UkVNT1RF");
  });

  it("ends with a button that opens the new workspace screen with no project chosen", () => {
    const onBeforeNavigate = vi.fn();
    renderLauncher([gitProject], onBeforeNavigate);

    act(() => {
      fireEvent.click(requireButton("all"));
    });

    expect(onBeforeNavigate).toHaveBeenCalledTimes(1);
    expect(navigateMock.mock.calls).toEqual([["/new"]]);
  });

  it("renders nothing when no project can start a workspace", () => {
    renderLauncher([plainDirectoryProject, blankDirProject]);

    expect(container?.innerHTML).toBe("");
  });

  it("drops a directory project once its host loses workspace multiplicity", () => {
    multiplicityServerIds.clear();
    renderLauncher([gitProject, multiplicityDirectoryProject]);

    expect(launcherButtonIds()).toEqual(["sidebar-project-launcher-srv-1-proj-alpha"]);
  });
});
