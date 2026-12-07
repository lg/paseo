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
import { useSessionStore } from "@/stores/session-store";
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

  it("shows heartbeat times without a Checks prefix and lists all active heartbeat times", () => {
    vi.useFakeTimers();
    const prevSessions = useSessionStore.getState().sessions;
    try {
      // Sat Dec 5, 2026 3:52pm PST (UTC-8).
      vi.setSystemTime(new Date("2026-12-05T23:52:00.000Z"));
      useSessionStore.setState({
        sessions: {
          "server-1": {
            agents: new Map([
              [
                "00000000-0000-4000-8000-000000000001",
                { workspaceId: "workspace-1", cwd: "/repo/project" },
              ],
            ]),
            agentDetails: new Map(),
            workspaces: new Map([["workspace-1", { projectId: "project-1" }]]),
            projects: new Map(),
          } as unknown as (typeof prevSessions)[string],
        },
      });
      schedules.current = [
        createSchedule({
          id: "hb-1",
          target: { type: "agent", agentId: "00000000-0000-4000-8000-000000000001" },
          cadence: { type: "cron", expression: "0 16 * * *", timezone: "America/Los_Angeles" },
          nextRunAt: "2026-12-06T00:00:00.000Z",
        }),
        createSchedule({
          id: "hb-2",
          target: { type: "agent", agentId: "00000000-0000-4000-8000-000000000001" },
          cadence: { type: "cron", expression: "0 20 * * *", timezone: "America/Los_Angeles" },
          nextRunAt: "2026-12-06T04:00:00.000Z",
        }),
      ];

      render(
        [
          {
            ...SNOOZED_WORKSPACE,
            snoozedUntil: null,
            scheduleSnooze: { wokeAt: null },
          } as unknown as SidebarWorkspaceEntry,
        ],
        true,
      );

      const row = requireElement(ROW_TEST_ID);
      expect(row.textContent).not.toContain("Checks");
      expect(row.textContent).toContain("4pm, 8pm");
    } finally {
      act(() => {
        useSessionStore.setState({ sessions: prevSessions });
      });
      vi.useRealTimers();
    }
  });

  it("keeps showing next heartbeat times alongside the running ring during a quiet check", () => {
    vi.useFakeTimers();
    const prevSessions = useSessionStore.getState().sessions;
    const prevAnimate = HTMLElement.prototype.animate;
    const prevGetAnimations = HTMLElement.prototype.getAnimations;
    HTMLElement.prototype.animate = (() => ({
      startTime: 0,
      cancel: () => undefined,
    })) as unknown as HTMLElement["animate"];
    HTMLElement.prototype.getAnimations = () => [];
    try {
      // Sat Dec 5, 2026 3:52pm PST (UTC-8).
      vi.setSystemTime(new Date("2026-12-05T23:52:00.000Z"));
      useSessionStore.setState({
        sessions: {
          "server-1": {
            agents: new Map([
              [
                "00000000-0000-4000-8000-000000000001",
                { workspaceId: "workspace-1", cwd: "/repo/project" },
              ],
            ]),
            agentDetails: new Map(),
            workspaces: new Map([["workspace-1", { projectId: "project-1" }]]),
            projects: new Map(),
          } as unknown as (typeof prevSessions)[string],
        },
      });
      schedules.current = [
        createSchedule({
          id: "hb-1",
          target: { type: "agent", agentId: "00000000-0000-4000-8000-000000000001" },
          cadence: { type: "cron", expression: "0 16 * * *", timezone: "America/Los_Angeles" },
          nextRunAt: "2026-12-06T00:00:00.000Z",
          running: true,
        }),
      ];

      render(
        [
          {
            ...SNOOZED_WORKSPACE,
            snoozedUntil: null,
            scheduleSnooze: { wokeAt: null },
            scheduledCheckRunning: true,
          } as unknown as SidebarWorkspaceEntry,
        ],
        true,
      );

      const row = requireElement(ROW_TEST_ID);
      expect(
        query(`sidebar-snoozed-running-indicator-${SNOOZED_WORKSPACE.workspaceKey}`),
      ).not.toBeNull();
      expect(row.textContent).not.toContain("Checking");
      expect(row.textContent).toContain("4pm");
    } finally {
      act(() => {
        root?.unmount();
        root = null;
        useSessionStore.setState({ sessions: prevSessions });
      });
      HTMLElement.prototype.animate = prevAnimate;
      HTMLElement.prototype.getAnimations = prevGetAnimations;
      vi.useRealTimers();
    }
  });

  it("shows a timed snooze wake time on the detail line with an amber alarm clock and diff stat in trailing", () => {
    vi.useFakeTimers();
    try {
      // Sat Dec 5, 2026 3:52pm PST (UTC-8); wakes Sun Dec 6, 2026 9am PST (UTC-8).
      vi.setSystemTime(new Date("2026-12-05T23:52:00.000Z"));
      render(
        [
          {
            ...SNOOZED_WORKSPACE,
            snoozedUntil: "2026-12-06T17:00:00.000Z",
            diffStat: { additions: 14, deletions: 3 },
          } as unknown as SidebarWorkspaceEntry,
        ],
        true,
      );

      const row = requireElement(ROW_TEST_ID);
      expect(row.textContent).not.toContain("Snoozed");
      expect(row.textContent).toContain("+14");
      expect(row.textContent).toContain("-3");

      const wakeNodes = Array.from(row.querySelectorAll<HTMLElement>("*")).filter(
        (node) => node.textContent === "Sun 9am" && node.children.length === 0,
      );
      expect(wakeNodes).toHaveLength(1);
      const wakeDetailItem = wakeNodes[0]!.parentElement;
      expect(wakeDetailItem).not.toBeNull();
      expect(getComputedStyle(wakeDetailItem!).flexShrink).toBe("0");
      expect(getComputedStyle(wakeDetailItem!).maxWidth).toBe("60%");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps Waiting on PR in trailing without adding a snooze detail item", () => {
    render(
      [
        {
          ...SNOOZED_WORKSPACE,
          snoozedUntil: null,
          changeRequestSnooze: { url: "https://github.com/org/repo/pull/42", wokeAt: null },
        } as unknown as SidebarWorkspaceEntry,
      ],
      true,
    );

    const row = requireElement(ROW_TEST_ID);
    expect(row.textContent).toContain("Waiting on PR");
    expect(row.textContent).not.toContain("Snoozed");
  });

  it("keeps detail icons non-shrinking and clips detail overflow without collapsing items", () => {
    vi.useFakeTimers();
    try {
      // Sat Dec 5, 2026 3:52pm PST (UTC-8); wakes Sun Dec 6, 2026 9am PST (UTC-8).
      vi.setSystemTime(new Date("2026-12-05T23:52:00.000Z"));
      render(
        [
          {
            ...SNOOZED_WORKSPACE,
            snoozedUntil: "2026-12-06T17:00:00.000Z",
          } as unknown as SidebarWorkspaceEntry,
        ],
        true,
      );

      const row = requireElement(ROW_TEST_ID);
      const findLeafByText = (text: string): HTMLElement => {
        const match = Array.from(row.querySelectorAll<HTMLElement>("*")).find(
          (node) => node.textContent === text && node.children.length === 0,
        );
        if (!match) throw new Error(`Expected leaf text "${text}" inside ${ROW_TEST_ID}`);
        return match;
      };

      const wakeText = findLeafByText("Sun 9am");
      const branchText = findLeafByText("main");
      for (const textNode of [wakeText, branchText]) {
        expect(getComputedStyle(textNode).flexShrink).toBe("1");
        expect(getComputedStyle(textNode).minWidth).toBe("0px");

        const detailItem = textNode.parentElement;
        expect(detailItem).not.toBeNull();
        expect(getComputedStyle(detailItem!).minWidth).toBe("12px");
        expect(getComputedStyle(detailItem!).overflowX).toBe("hidden");
        expect(getComputedStyle(detailItem!).overflowY).toBe("hidden");

        const iconWrapper = detailItem?.firstElementChild as HTMLElement | null;
        expect(iconWrapper).not.toBeNull();
        expect(iconWrapper).not.toBe(textNode);
        expect(getComputedStyle(iconWrapper!).flexShrink).toBe("0");
      }

      const detailLeading = wakeText.parentElement?.parentElement;
      expect(detailLeading).not.toBeNull();
      expect(getComputedStyle(detailLeading!).overflowX).toBe("hidden");
      expect(getComputedStyle(detailLeading!).overflowY).toBe("hidden");
    } finally {
      vi.useRealTimers();
    }
  });

  it("suppresses the focus outline ring on the drawer header and rows", () => {
    render([SNOOZED_WORKSPACE], true);

    const header = requireElement("sidebar-status-group-scheduled");
    expect(getComputedStyle(header).outlineWidth).toBe("0px");
    expect(getComputedStyle(header).outlineColor).toBe("transparent");

    const row = requireElement(ROW_TEST_ID);
    expect(getComputedStyle(row).outlineWidth).toBe("0px");
    expect(getComputedStyle(row).outlineColor).toBe("transparent");
  });
});
