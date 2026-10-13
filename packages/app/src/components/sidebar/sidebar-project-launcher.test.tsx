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

void testI18n;

const { navigateMock, hostsState, multiplicityServerIds } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  hostsState: { value: [] as Array<{ serverId: string }> },
  multiplicityServerIds: new Set<string>(),
}));

vi.mock("expo-router", () => ({
  router: { navigate: navigateMock },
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

vi.mock("@/projects/icons", () => ({
  useProjectIcons: () => new Map<string, string | null>(),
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

function renderLauncher(projects: SidebarProjectEntry[], onBeforeNavigate?: () => void): void {
  act(() => {
    root?.render(
      <SidebarProjectLauncher
        projects={projects}
        projectIconTargets={[]}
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
    .filter((testId) => !testId.endsWith("-tooltip"));
}

function requireButton(viewKey: string): HTMLElement {
  const button = document.querySelector(`[data-testid="sidebar-project-launcher-${viewKey}"]`);
  if (!(button instanceof HTMLElement)) {
    throw new Error(`Missing launcher button for ${viewKey}`);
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
      "sidebar-project-launcher-alpha",
      "sidebar-project-launcher-gamma",
      "sidebar-project-launcher-epsilon",
    ]);
  });

  it("labels each icon with its project name, host, and folder", () => {
    renderLauncher([gitProject, multiplicityDirectoryProject]);

    expect(requireButton("alpha").getAttribute("aria-label")).toBe(
      "Create a new workspace for Alpha App",
    );
    expect(
      document.querySelector('[data-testid="sidebar-project-launcher-gamma-tooltip"]')?.textContent,
    ).toBe("Gammasrv-2/repo/gamma");
  });

  it("calls onBeforeNavigate and opens the new workspace route for the pressed project", () => {
    const calls: string[] = [];
    const onBeforeNavigate = vi.fn(() => calls.push("before"));
    navigateMock.mockImplementation(() => calls.push("navigate"));
    renderLauncher([gitProject, multiplicityDirectoryProject], onBeforeNavigate);

    act(() => {
      fireEvent.click(requireButton("alpha"));
    });

    expect(calls).toEqual(["before", "navigate"]);
    expect(navigateMock.mock.calls).toEqual([
      ["/new?serverId=srv-1&dir=%2Frepo%2Falpha&name=Alpha+App&projectId=proj-alpha"],
    ]);
  });

  it("navigates to the first host that can create a workspace", () => {
    renderLauncher([secondHostProject]);

    act(() => {
      fireEvent.click(requireButton("epsilon"));
    });

    expect(navigateMock.mock.calls).toEqual([
      ["/new?serverId=srv-3&dir=%2Fremote%2Fepsilon&name=Epsilon&projectId=proj-epsilon-remote"],
    ]);
  });

  it("navigates without onBeforeNavigate", () => {
    renderLauncher([multiplicityDirectoryProject]);

    act(() => {
      fireEvent.click(requireButton("gamma"));
    });

    expect(navigateMock.mock.calls).toEqual([
      ["/new?serverId=srv-2&dir=%2Frepo%2Fgamma&name=Gamma&projectId=proj-gamma"],
    ]);
  });

  it("renders nothing when no project can start a workspace", () => {
    renderLauncher([plainDirectoryProject, blankDirProject]);

    expect(container?.innerHTML).toBe("");
  });

  it("drops a directory project once its host loses workspace multiplicity", () => {
    multiplicityServerIds.clear();
    renderLauncher([gitProject, multiplicityDirectoryProject]);

    expect(launcherButtonIds()).toEqual(["sidebar-project-launcher-alpha"]);
  });
});
