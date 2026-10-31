/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React, { type ReactElement } from "react";
import { act } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import { SidebarProjectLauncher } from "@/components/sidebar/sidebar-project-launcher";

void testI18n;

// A stand-in for the session store: just the workspace maps the launcher reads.
const { sessionStore } = vi.hoisted(() => {
  type Listener = () => void;
  interface State {
    sessions: Record<string, { workspaces: Map<string, unknown> }>;
  }
  let state: State = { sessions: {} };
  const listeners = new Set<Listener>();
  return {
    sessionStore: {
      getState: () => state,
      setState: (next: State) => {
        state = next;
        for (const listener of listeners) listener();
      },
      subscribe: (listener: Listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
});

vi.mock("@/stores/session-store", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useSessionStore: <T,>(selector: (state: ReturnType<typeof sessionStore.getState>) => T) =>
      useSyncExternalStore(sessionStore.subscribe, () => selector(sessionStore.getState())),
  };
});

// Archived agents from History, each given as [project view key, created at].
const { historyState } = vi.hoisted(() => ({
  historyState: { agents: [] as unknown[] },
}));

vi.mock("@/hooks/use-agent-history", () => ({
  useAgentHistory: () => ({ agents: historyState.agents }),
}));

vi.mock("expo-router", () => ({
  router: { navigate: vi.fn() },
}));

vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => [{ serverId: "srv-1" }],
}));

vi.mock("@/runtime/host-features", () => ({
  useHostFeatureMap: (serverIds: readonly string[]) =>
    new Map(serverIds.map((serverId) => [serverId, false])),
}));

vi.mock("@/hosts/use-host-badges", () => ({
  useHostBadges: () => new Map(),
}));

vi.mock("@/projects/icons", () => ({
  useProjectIcons: () => new Map<string, string | null>(),
}));

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children as ReactElement,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children as ReactElement,
  TooltipContent: () => null,
}));

function gitProject(viewKey: string): SidebarProjectEntry {
  return {
    viewKey,
    projectName: viewKey,
    projectKind: "git",
    iconWorkingDir: `/repo/${viewKey}`,
    hosts: [
      {
        serverId: "srv-1",
        projectId: `proj-${viewKey}`,
        iconWorkingDir: `/repo/${viewKey}`,
        worktreeSupport: "supported",
      },
    ],
    workspaces: [],
  };
}

const alpha = gitProject("alpha");
const beta = gitProject("beta");
const gamma = gitProject("gamma");

let root: Root | null = null;
let container: HTMLElement | null = null;

// Workspaces on srv-1, each given as [project view key, created at].
function setWorkspaces(entries: Array<[string, string | null]>): void {
  const workspaces = new Map(
    entries.map(([viewKey, createdAt], index) => [
      `ws-${index}`,
      { projectId: `proj-${viewKey}`, createdAt: createdAt ? new Date(createdAt) : null },
    ]),
  );
  act(() => sessionStore.setState({ sessions: { "srv-1": { workspaces } } }));
}

function setArchivedHistory(entries: Array<[string, string]>): void {
  historyState.agents = entries.map(([viewKey, createdAt]) => ({
    serverId: "srv-1",
    archivedAt: new Date("2026-10-30T00:00:00.000Z"),
    createdAt: new Date(createdAt),
    projectPlacement: { projectKey: `proj-${viewKey}` },
  }));
}

function renderLauncher(projects: SidebarProjectEntry[]): void {
  act(() => {
    root?.render(<SidebarProjectLauncher projects={projects} projectIconTargets={[]} />);
  });
}

function launcherOrder(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-testid^="sidebar-project-launcher-srv-1-"]'),
  ).map((element) =>
    (element.getAttribute("data-testid") ?? "").replace("sidebar-project-launcher-srv-1-proj-", ""),
  );
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStore.setState({ sessions: {} });
  historyState.agents = [];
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

describe("SidebarProjectLauncher order", () => {
  it("uses sidebar order when no project has workspaces", () => {
    renderLauncher([alpha, beta, gamma]);

    expect(launcherOrder()).toEqual(["alpha", "beta", "gamma"]);
  });

  it("orders projects by their newest workspace, then the rest in sidebar order", () => {
    setWorkspaces([
      ["alpha", "2026-10-01T00:00:00.000Z"],
      ["gamma", "2026-10-20T00:00:00.000Z"],
      ["alpha", "2026-10-10T00:00:00.000Z"],
    ]);

    renderLauncher([alpha, beta, gamma]);

    expect(launcherOrder()).toEqual(["gamma", "alpha", "beta"]);
  });

  it("ignores workspaces without a creation time", () => {
    setWorkspaces([
      ["gamma", null],
      ["beta", "2026-10-01T00:00:00.000Z"],
    ]);

    renderLauncher([alpha, beta, gamma]);

    expect(launcherOrder()).toEqual(["beta", "alpha", "gamma"]);
  });

  it("shows at most ten projects", () => {
    const projects = Array.from({ length: 12 }, (_, index) => gitProject(`p${index}`));
    setWorkspaces([["p11", "2026-10-01T00:00:00.000Z"]]);

    renderLauncher(projects);

    expect(launcherOrder()).toEqual(["p11", "p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]);
  });

  it("moves a project to the front when a workspace is created in it", () => {
    setWorkspaces([
      ["alpha", "2026-10-02T00:00:00.000Z"],
      ["beta", "2026-10-01T00:00:00.000Z"],
    ]);
    renderLauncher([alpha, beta, gamma]);
    expect(launcherOrder()).toEqual(["alpha", "beta", "gamma"]);

    setWorkspaces([
      ["alpha", "2026-10-02T00:00:00.000Z"],
      ["beta", "2026-10-01T00:00:00.000Z"],
      ["beta", "2026-10-03T00:00:00.000Z"],
    ]);

    expect(launcherOrder()).toEqual(["beta", "alpha", "gamma"]);
  });

  it("counts archived workspaces from History", () => {
    setWorkspaces([["alpha", "2026-10-02T00:00:00.000Z"]]);
    setArchivedHistory([
      ["beta", "2026-10-03T00:00:00.000Z"],
      ["gamma", "2026-10-01T00:00:00.000Z"],
    ]);

    renderLauncher([alpha, beta, gamma]);

    expect(launcherOrder()).toEqual(["beta", "alpha", "gamma"]);
  });
});
