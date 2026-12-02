/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React from "react";
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { SidebarScheduled } from "@/components/sidebar/sidebar-scheduled";
import type { AggregatedSchedule } from "@/hooks/use-schedules";
import type { SidebarWorkspaceEntry } from "@/hooks/use-sidebar-workspaces-list";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";

void testI18n;

globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const { selection, navigateToWorkspace, schedules } = vi.hoisted(() => ({
  selection: { current: null as { serverId: string; workspaceId: string } | null },
  navigateToWorkspace: vi.fn(),
  schedules: { current: [] as AggregatedSchedule[] },
}));

await vi.hoisted(async () => {
  (globalThis as unknown as { React: unknown }).React = await import("react");
});

vi.mock("react-native-unistyles", async () => {
  const { darkTheme: theme } =
    await vi.importActual<typeof import("@/styles/theme")>("@/styles/theme");
  return {
    StyleSheet: {
      create: (factory: unknown) => (typeof factory === "function" ? factory(theme) : factory),
    },
    useUnistyles: () => ({ theme, rt: { breakpoint: "lg" } }),
    withUnistyles:
      (Component: React.ComponentType<Record<string, unknown>>) =>
      ({
        uniProps,
        ...rest
      }: {
        uniProps?: (theme: unknown, rt: unknown) => Record<string, unknown>;
      } & Record<string, unknown>) => {
        const themed = uniProps ? uniProps(theme, { breakpoint: "lg" }) : {};
        return React.createElement(Component, { ...rest, ...themed });
      },
  };
});

vi.mock("@/stores/navigation-active-workspace-store", () => ({
  useActiveWorkspaceSelection: () => selection.current,
  navigateToWorkspace,
}));
vi.mock("@/hooks/use-schedules", () => ({
  useSchedules: () => ({ loadState: { status: "loaded", data: schedules.current } }),
}));
vi.mock("@/hooks/use-schedule-mutations", () => ({
  useScheduleMutations: () => ({
    pauseSchedule: vi.fn(),
    resumeSchedule: vi.fn(),
    runScheduleNow: vi.fn(),
    deleteSchedule: vi.fn(),
  }),
}));
vi.mock("@/runtime/host-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/runtime/host-runtime")>();
  return {
    ...actual,
    useHosts: () => [{ serverId: "server-1", label: "Mac" }],
  };
});
vi.mock("@/runtime/host-features", () => ({
  useHostFeature: () => true,
}));
vi.mock("@/projects/icons", () => ({ useProjectIcons: () => new Map() }));
vi.mock("@/hosts/use-project-icon-host-badges", () => ({
  useProjectIconHostBadges: () => new Map(),
  resolveProjectIconHostBadge: () => null,
}));
vi.mock("@/vertical-bar/has-rail", () => ({
  useHasVerticalBarRail: () => false,
  useHasWideVerticalBarRail: () => false,
}));
vi.mock("@/workspace/use-workspace-snooze", () => ({
  useWorkspaceSnooze: () => vi.fn(),
}));
vi.mock("@/components/workspace-hover-card", () => ({
  WorkspaceHoverCard: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/sidebar/sidebar-scheduled-hover-card", () => ({
  ScheduledHoverCard: ({ children }: { children: React.ReactNode }) => children,
}));

function createSchedule(overrides: Partial<AggregatedSchedule> = {}): AggregatedSchedule {
  return {
    id: "sched-1",
    serverId: "server-1",
    serverName: "Mac",
    name: "Daily vocab review",
    prompt: "Run daily vocab review",
    status: "active",
    cadence: { type: "cron", expression: "0 9 * * *", timezone: "America/Los_Angeles" },
    target: {
      type: "new-agent",
      config: {
        provider: "claude",
        cwd: "/repo/project",
      },
    },
    nextRunAt: new Date(Date.now() + 3_600_000).toISOString(),
    lastRunAt: null,
    createdAt: new Date().toISOString(),
    runCount: 0,
    maxRuns: null,
    expiresAt: null,
    running: false,
    ...overrides,
  } as AggregatedSchedule;
}

const SNOOZED_WORKSPACE: SidebarWorkspaceEntry = {
  workspaceKey: "server-1:workspace-1",
  serverId: "server-1",
  workspaceId: "workspace-1",
  projectViewKey: "project-1",
  projectName: "Project",
  workspaceKind: "local",
  workspaceDirectory: "/repo/project",
  workspaceDirectoryLabel: "project",
  name: "Analyze Wi-Fi stability",
  statusBucket: "done",
  needsAttention: false,
  hasError: false,
  hasActiveAgents: false,
  hasAgents: true,
  hasActiveTerminals: false,
  isGitRepo: true,
  currentBranch: "main",
  diffStat: null,
  prHint: null,
  pinnedAt: null,
  archivingAt: null,
  snoozedUntil: new Date(Date.now() + 3_600_000).toISOString(),
  changeRequestSnooze: null,
  scheduleSnooze: null,
  scheduledCheckRunning: false,
  lastActivityAt: new Date(),
  agents: [],
  terminals: [],
} as unknown as SidebarWorkspaceEntry;

const ROW_TEST_ID = `sidebar-snoozed-row-${SNOOZED_WORKSPACE.workspaceKey}`;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function query(testID: string): HTMLElement | null {
  return container?.querySelector<HTMLElement>(`[data-testid="${testID}"]`) ?? null;
}

function requireElement(testID: string): HTMLElement {
  const element = query(testID);
  if (!element) throw new Error(`Expected element with testID="${testID}"`);
  return element;
}

function render(snoozedWorkspaces: readonly SidebarWorkspaceEntry[], expanded = false) {
  useSidebarCollapsedSectionsStore.setState({ scheduledExpanded: expanded });
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root?.render(
      <SidebarScheduled
        projects={[]}
        projectIconTargets={[]}
        snoozedWorkspaces={snoozedWorkspaces}
      />,
    );
  });
}

describe("SidebarScheduled collapsed selected row", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "";
    selection.current = null;
    schedules.current = [];
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    container = null;
    root = null;
    selection.current = null;
    schedules.current = [];
  });

  it("shows the selected snoozed workspace under the Scheduled header while collapsed", () => {
    selection.current = { serverId: "server-1", workspaceId: "workspace-1" };
    render([SNOOZED_WORKSPACE], false);

    const collapsedSlot = requireElement("sidebar-scheduled-collapsed-row");
    const selectedRow = collapsedSlot.querySelector<HTMLElement>(`[data-testid="${ROW_TEST_ID}"]`);
    expect(selectedRow).not.toBeNull();
    expect(selectedRow?.getAttribute("aria-selected")).toBe("true");
    expect(getComputedStyle(requireElement("sidebar-scheduled-rows-scroll")).display).toBe("none");

    act(() => {
      fireEvent.click(requireElement("sidebar-status-group-scheduled"));
    });
    expect(query("sidebar-scheduled-collapsed-row")).toBeNull();
    expect(getComputedStyle(requireElement("sidebar-scheduled-rows-scroll")).display).not.toBe(
      "none",
    );
  });

  it("omits the collapsed snoozed row when a different workspace is selected", () => {
    selection.current = { serverId: "server-1", workspaceId: "other-workspace" };
    render([SNOOZED_WORKSPACE], false);

    expect(query("sidebar-scheduled-collapsed-row")).toBeNull();
  });

  it("matches Working title opacity on active Scheduled and snoozed rows and brightens on hover", () => {
    schedules.current = [
      createSchedule({ id: "sched-active", name: "Daily vocab review", status: "active" }),
      createSchedule({ id: "sched-paused", name: "Paused backup check", status: "paused" }),
    ];
    render([SNOOZED_WORKSPACE], true);

    const findTitle = (rowTestId: string, text: string): HTMLElement => {
      const row = requireElement(rowTestId);
      const match = Array.from(row.querySelectorAll<HTMLElement>("*")).find(
        (node) => node.textContent === text && node.children.length === 0,
      );
      if (!match) throw new Error(`Expected title "${text}" inside ${rowTestId}`);
      return match;
    };

    const activeRow = requireElement("sidebar-scheduled-row-server-1:sched-active");
    const activeTitle = findTitle(
      "sidebar-scheduled-row-server-1:sched-active",
      "Daily vocab review",
    );
    expect(getComputedStyle(activeTitle).opacity).toBe("0.76");

    act(() => {
      fireEvent.pointerEnter(activeRow.parentElement!);
    });
    expect(getComputedStyle(activeTitle).opacity).toBe("1");

    act(() => {
      fireEvent.pointerLeave(activeRow.parentElement!);
    });
    expect(getComputedStyle(activeTitle).opacity).toBe("0.76");

    const snoozedTitle = findTitle(ROW_TEST_ID, SNOOZED_WORKSPACE.name);
    expect(getComputedStyle(snoozedTitle).opacity).toBe("0.76");

    const pausedTitle = findTitle(
      "sidebar-scheduled-row-server-1:sched-paused",
      "Paused backup check",
    );
    expect(getComputedStyle(pausedTitle).opacity).not.toBe("0.76");
  });
});
