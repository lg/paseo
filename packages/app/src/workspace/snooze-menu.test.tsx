/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React from "react";
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AggregatedSchedule } from "@/hooks/use-schedules";
import { MenuRoot } from "@/components/ui/menu";
import { MenuPage } from "@/components/ui/menu/menu-item";
import { HeadlessNativeMenu, type NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import type { PaseoMenuNode } from "../../modules/paseo-menu";
import {
  SnoozeMenuSubTrigger,
  useWorkspaceSnoozeMenu,
  useWorkspaceSnoozeMenuPages,
  WORKSPACE_SNOOZE_PAGE_ID,
  type WorkspaceSnoozeMenuWorkspace,
} from "./snooze-menu";
import type { WorkspaceSnoozeChoice } from "./snooze";

void testI18n;

const hostFeatures = vi.hoisted(() => ({
  workspaceSnooze: true,
  workspaceSnoozeChangeRequest: true,
  workspaceSnoozeSchedule: true,
}));

vi.mock("../../modules/paseo-menu", () => ({
  HAS_PASEO_MENU: true,
  PaseoMenuView: () => null,
  presentMenu: vi.fn(async () => null),
}));

vi.mock("@/runtime/host-features", () => ({
  useHostFeature: (_serverId: string, feature: keyof typeof hostFeatures) => hostFeatures[feature],
}));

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

function createHeartbeat(overrides: Partial<AggregatedSchedule> = {}): AggregatedSchedule {
  return {
    id: "hb-1",
    serverId: "server-1",
    serverName: "Mac",
    name: "Hourly check",
    prompt: "Check status",
    status: "active",
    cadence: { type: "cron", expression: "0 * * * *", timezone: "America/Los_Angeles" },
    target: { type: "agent", agentId: "agent-1" },
    nextRunAt: "2026-11-07T20:00:00.000Z",
    lastRunAt: null,
    createdAt: "2026-11-07T18:00:00.000Z",
    runCount: 0,
    maxRuns: null,
    expiresAt: null,
    running: false,
    ...overrides,
  } as AggregatedSchedule;
}

const WORKSPACE: WorkspaceSnoozeMenuWorkspace = {
  serverId: "server-1",
  pinnedAt: null,
  statusBucket: "attention",
  prHint: {
    state: "open",
    url: "https://github.com/acme/repo/pull/42",
    number: 42,
    forge: "github",
  },
  changeRequestSnooze: null,
  scheduleSnooze: null,
};

const SNOOZED_PR_WORKSPACE: WorkspaceSnoozeMenuWorkspace = {
  ...WORKSPACE,
  statusBucket: "done",
  changeRequestSnooze: {
    url: "https://github.com/acme/repo/pull/42",
    wokeAt: null,
  },
};

const RUNNING_WORKSPACE: WorkspaceSnoozeMenuWorkspace = {
  ...WORKSPACE,
  statusBucket: "running",
};

let latestSnapshot: NativeMenuSnapshot | null = null;
function recordSnapshot(snapshot: NativeMenuSnapshot) {
  latestSnapshot = snapshot;
}

function NativeSnoozeMenuHarness({
  onSnapshot,
  workspace,
  heartbeats,
  eligibility,
  onSnooze,
}: {
  onSnapshot: (snapshot: NativeMenuSnapshot) => void;
  workspace: WorkspaceSnoozeMenuWorkspace;
  heartbeats: readonly AggregatedSchedule[];
  eligibility?: "default" | "alreadySnoozed";
  onSnooze: (choice: WorkspaceSnoozeChoice) => void;
}) {
  const snoozeMenu = useWorkspaceSnoozeMenu({ workspace, heartbeats, eligibility, onSnooze });
  const pages = useWorkspaceSnoozeMenuPages(snoozeMenu);
  return (
    <HeadlessNativeMenu pages={pages} onChange={onSnapshot}>
      {snoozeMenu ? <SnoozeMenuSubTrigger label="Snooze" testID="snooze-trigger" /> : null}
    </HeadlessNativeMenu>
  );
}

function RenderedSnoozePageHarness({
  workspace,
  heartbeats,
  eligibility,
  onSnooze,
}: {
  workspace: WorkspaceSnoozeMenuWorkspace;
  heartbeats: readonly AggregatedSchedule[];
  eligibility?: "default" | "alreadySnoozed";
  onSnooze: (choice: WorkspaceSnoozeChoice) => void;
}) {
  const snoozeMenu = useWorkspaceSnoozeMenu({ workspace, heartbeats, eligibility, onSnooze });
  const pages = useWorkspaceSnoozeMenuPages(snoozeMenu);
  const page = pages.find((entry) => entry.id === WORKSPACE_SNOOZE_PAGE_ID);
  if (!page || page.fill) return null;
  return (
    <MenuRoot native={false}>
      <MenuPage depth={1}>{page.content}</MenuPage>
    </MenuRoot>
  );
}

function flattenNativeTitles(nodes: readonly PaseoMenuNode[]): string[][] {
  const submenu = nodes[0];
  if (!submenu || submenu.kind !== "submenu") return [];
  const children = submenu.children ?? [];
  if (children.every((node) => node.kind === "group")) {
    return children.map((group) => (group.children ?? []).map((item) => item.title ?? ""));
  }
  return [children.map((item) => item.title ?? "")];
}

function findNativeActionId(nodes: readonly PaseoMenuNode[], title: string): string | null {
  for (const node of nodes) {
    if (node.kind === "action" && node.title === title) return node.id;
    if (node.children) {
      const found = findNativeActionId(node.children, title);
      if (found) return found;
    }
  }
  return null;
}

describe("snooze menu centralization", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    vi.useFakeTimers();
    // Saturday, November 7 2026, 11:30 AM local time.
    vi.setSystemTime(new Date(2026, 10, 7, 11, 30, 0));
    hostFeatures.workspaceSnooze = true;
    hostFeatures.workspaceSnoozeChangeRequest = true;
    hostFeatures.workspaceSnoozeSchedule = true;
    latestSnapshot = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("produces the exact same snooze options across rendered menu pages and native iOS menus", async () => {
    const onRenderedSnooze = vi.fn();
    const onNativeSnooze = vi.fn();
    const heartbeats = [createHeartbeat()];

    const rendered = render(
      <RenderedSnoozePageHarness
        workspace={WORKSPACE}
        heartbeats={heartbeats}
        onSnooze={onRenderedSnooze}
      />,
    );

    const renderedTitles = [
      rendered.getByTestId("workspace-snooze-until-scheduled-update"),
      rendered.getByTestId("workspace-snooze-until-pr-update"),
      rendered.getByTestId("workspace-snooze-preset-inOneHour"),
      rendered.getByTestId("workspace-snooze-preset-thisEvening"),
      rendered.getByTestId("workspace-snooze-preset-tonight"),
      rendered.getByTestId("workspace-snooze-preset-tomorrow"),
      rendered.getByTestId("workspace-snooze-preset-nextWeek"),
    ];
    expect(renderedTitles[0].textContent).toContain("Until scheduled update");
    expect(renderedTitles[1].textContent).toContain("Until PR updates");
    expect(renderedTitles[1].textContent).toContain("#42");

    fireEvent.click(renderedTitles[0]);
    expect(onRenderedSnooze).toHaveBeenCalledWith({ untilWake: true });

    render(
      <NativeSnoozeMenuHarness
        onSnapshot={recordSnapshot}
        workspace={WORKSPACE}
        heartbeats={heartbeats}
        onSnooze={onNativeSnooze}
      />,
    );
    await act(async () => {});

    expect(latestSnapshot).not.toBeNull();
    const snapshot = latestSnapshot!;
    expect(flattenNativeTitles(snapshot.nodes)).toEqual([
      ["Until scheduled update", "Until PR updates"],
      ["In 1 hour", "This evening", "Tonight", "Tomorrow", "Next week"],
    ]);

    const scheduleId = findNativeActionId(snapshot.nodes, "Until scheduled update");
    expect(scheduleId).not.toBeNull();
    snapshot.select(scheduleId!);
    expect(onNativeSnooze).toHaveBeenCalledWith({ untilWake: true });

    const prId = findNativeActionId(snapshot.nodes, "Until PR updates");
    expect(prId).not.toBeNull();
    snapshot.select(prId!);
    expect(onNativeSnooze).toHaveBeenCalledWith({
      changeRequestUrl: "https://github.com/acme/repo/pull/42",
    });
  });

  it("omits already-active wait targets when changing snooze time on a snoozed workspace", async () => {
    const heartbeats = [createHeartbeat()];
    const onSnooze = vi.fn();

    render(
      <NativeSnoozeMenuHarness
        onSnapshot={recordSnapshot}
        workspace={SNOOZED_PR_WORKSPACE}
        heartbeats={heartbeats}
        eligibility="alreadySnoozed"
        onSnooze={onSnooze}
      />,
    );
    await act(async () => {});

    expect(latestSnapshot).not.toBeNull();
    expect(flattenNativeTitles(latestSnapshot!.nodes)).toEqual([
      ["Until scheduled update"],
      ["In 1 hour", "This evening", "Tonight", "Tomorrow", "Next week"],
    ]);
  });

  it("returns no snooze menu when the workspace is not eligible", async () => {
    const heartbeats = [createHeartbeat()];
    const onSnooze = vi.fn();

    render(
      <NativeSnoozeMenuHarness
        onSnapshot={recordSnapshot}
        workspace={RUNNING_WORKSPACE}
        heartbeats={heartbeats}
        onSnooze={onSnooze}
      />,
    );
    await act(async () => {});

    expect(latestSnapshot?.nodes ?? []).toEqual([]);
  });
});
