/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React from "react";
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { SidebarArchivedWorkspaces } from "@/components/sidebar/sidebar-archived-workspaces";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";
import type { HostBadgeModel } from "@/hosts/appearance";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { type ArchivedWorkspace, archivedDayKey } from "@/workspace/archived-workspaces";

void testI18n;

// jsdom has no ResizeObserver, which is what delivers `onLayout` on web.
const resizeObservers: { callback: (entries: { target: Element }[]) => void }[] = [];
globalThis.ResizeObserver = class {
  constructor(public callback: (entries: { target: Element }[]) => void) {
    resizeObservers.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const { unarchiveState, deleteState, navigateToAgent, hostBadges, selection } = vi.hoisted(() => ({
  hostBadges: new Map<string, HostBadgeModel>(),
  selection: { current: null as { serverId: string; workspaceId: string } | null },
  unarchiveState: { unarchive: vi.fn(), pending: false },
  deleteState: { deleteWorkspace: vi.fn(), pending: false },
  navigateToAgent: vi.fn(),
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

vi.mock("@/workspace/use-workspace-unarchive", () => ({
  useWorkspaceUnarchive: () => unarchiveState,
}));
vi.mock("@/workspace/use-workspace-delete", () => ({
  useWorkspaceDelete: () => deleteState,
}));
vi.mock("@/utils/navigate-to-agent", () => ({ navigateToAgent }));
vi.mock("@/stores/navigation-active-workspace-store", () => ({
  useActiveWorkspaceSelection: () => selection.current,
}));
vi.mock("@/projects/icons", () => ({ useProjectIcons: () => new Map() }));
vi.mock("@/hosts/use-host-badges", () => ({ useHostBadges: () => hostBadges }));
vi.mock("@/components/sidebar/sidebar-archived-end", () => ({ SidebarArchivedEnd: () => null }));

const WORKSPACE: ArchivedWorkspace = {
  key: "server-1:workspace-1",
  serverId: "server-1",
  workspaceId: "workspace-1",
  agentId: "agent-1",
  name: "fix-login",
  branch: "fix-login",
  projectId: "project-1",
  projectName: "Project",
  iconWorkingDir: "/repo/project",
  archivedAt: new Date(),
};
const DAY_KEY = archivedDayKey(WORKSPACE.archivedAt);
const ROW_TEST_ID = `sidebar-archived-row-${WORKSPACE.key}`;
const UNARCHIVE_TEST_ID = `sidebar-archived-unarchive-${WORKSPACE.key}`;
const DELETE_TEST_ID = `sidebar-archived-delete-${WORKSPACE.key}`;

let root: Root | null = null;
let container: HTMLElement | null = null;

function render(
  workspaces: ArchivedWorkspace[] = [WORKSPACE],
  projects: SidebarProjectEntry[] = [],
  {
    expanded = true,
    hasMore = false,
    total = null,
    loading = false,
  }: { expanded?: boolean; hasMore?: boolean; total?: number | null; loading?: boolean } = {},
): void {
  useSidebarCollapsedSectionsStore.setState({ archivedExpanded: expanded });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <SidebarArchivedWorkspaces
        workspaces={workspaces}
        hasMore={hasMore}
        total={total}
        loading={loading}
        projects={projects}
        projectIconTargets={[]}
        onEndVisibleChange={vi.fn()}
      />,
    );
  });
}

function query(testID: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
}

function requireElement(testID: string): HTMLElement {
  const element = query(testID);
  if (!element) {
    throw new Error(`Missing element ${testID}`);
  }
  return element;
}

/** Reports the day block's layout the way the browser's ResizeObserver does. */
async function layOutDayBlock(top: number, height = 0): Promise<void> {
  const block = requireElement(`sidebar-archived-day-${DAY_KEY}`).parentElement;
  if (!block) throw new Error("Missing day block");
  Object.defineProperty(block, "offsetTop", { value: top });
  Object.defineProperty(block, "offsetHeight", { value: height });
  await act(async () => {
    for (const observer of resizeObservers) observer.callback([{ target: block }]);
    // React Native Web measures on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** The plain View around the row Pressable, which tracks hover. */
function hoverTarget(): HTMLElement {
  const target = requireElement(ROW_TEST_ID).parentElement;
  if (!target) throw new Error("Missing hover target");
  return target;
}

describe("SidebarArchivedWorkspaces group", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "";
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  it("shows only the Archived header until it is expanded", () => {
    render([WORKSPACE], [], { expanded: false });
    expect(requireElement("sidebar-status-group-archived").textContent).toBe("Archived1");
    // The rows stay mounted while collapsed, hidden, so expanding only has to show them.
    expect(getComputedStyle(requireElement("sidebar-archived-rows-scroll")).display).toBe("none");

    act(() => {
      fireEvent.click(requireElement("sidebar-status-group-archived"));
    });
    expect(getComputedStyle(requireElement("sidebar-archived-rows-scroll")).display).not.toBe(
      "none",
    );
  });

  it("marks the count as a floor while older History is unloaded", () => {
    render([WORKSPACE], [], { hasMore: true });
    expect(requireElement("sidebar-status-group-archived").textContent).toBe("Archived1+");
  });

  it("shows the hosts' total over the loaded rows", () => {
    render([WORKSPACE], [], { hasMore: true, total: 240 });
    expect(requireElement("sidebar-status-group-archived").textContent).toBe("Archived240");
  });

  it("closes when an unarchive asks it to", () => {
    render();
    act(() => {
      useSidebarCollapsedSectionsStore.getState().requestArchivedClose();
    });

    const state = useSidebarCollapsedSectionsStore.getState();
    expect(state.archivedExpanded).toBe(false);
    expect(state.archivedCloseRequested).toBe(false);
  });

  it("opens when a heat map day asks for it", () => {
    render([WORKSPACE], [], { expanded: false });
    act(() => {
      useSidebarCollapsedSectionsStore.getState().revealArchivedDay({ key: DAY_KEY, rowCount: 1 });
    });

    const state = useSidebarCollapsedSectionsStore.getState();
    expect(state.archivedExpanded).toBe(true);
    expect(state.archivedOpenRequested).toBe(false);
    // Still waiting for the day's block to be laid out.
    expect(state.archivedRevealDay).toEqual({ key: DAY_KEY, rowCount: 1 });
  });

  it("scrolls to the day once the open drawer lays it out", async () => {
    render([WORKSPACE], [], { expanded: false });
    const scroll = vi.fn();
    Object.assign(requireElement("sidebar-archived-rows-scroll"), { scroll });
    act(() => {
      useSidebarCollapsedSectionsStore.getState().revealArchivedDay({ key: DAY_KEY, rowCount: 1 });
    });

    await layOutDayBlock(420);

    expect(scroll).toHaveBeenCalledWith({ top: 420, left: 0, behavior: "smooth" });
    expect(useSidebarCollapsedSectionsStore.getState().archivedRevealDay).toBeNull();
  });

  it("scrolls a drawer that is open already to a day it laid out before the press", async () => {
    render([WORKSPACE]);
    const scroll = vi.fn();
    Object.assign(requireElement("sidebar-archived-rows-scroll"), { scroll });
    await layOutDayBlock(420, 80);
    expect(scroll).not.toHaveBeenCalled();

    await act(async () => {
      useSidebarCollapsedSectionsStore.getState().revealArchivedDay({ key: DAY_KEY, rowCount: 1 });
      // React Native Web measures on the next tick.
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(scroll).toHaveBeenCalledWith({ top: 420, left: 0, behavior: "smooth" });
    expect(useSidebarCollapsedSectionsStore.getState().archivedRevealDay).toBeNull();
  });

  it("waits for a day that has no height yet instead of measuring it", async () => {
    render([WORKSPACE]);
    const scroll = vi.fn();
    Object.assign(requireElement("sidebar-archived-rows-scroll"), { scroll });

    await act(async () => {
      useSidebarCollapsedSectionsStore.getState().revealArchivedDay({ key: DAY_KEY, rowCount: 1 });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(scroll).not.toHaveBeenCalled();

    await layOutDayBlock(420, 80);
    expect(scroll).toHaveBeenCalledWith({ top: 420, left: 0, behavior: "smooth" });
  });

  it("leaves the scroll alone when another day is laid out", async () => {
    render([WORKSPACE], [], { expanded: false });
    const scroll = vi.fn();
    Object.assign(requireElement("sidebar-archived-rows-scroll"), { scroll });
    act(() => {
      useSidebarCollapsedSectionsStore
        .getState()
        .revealArchivedDay({ key: "2020-1-1", rowCount: 1 });
    });

    await layOutDayBlock(420);

    expect(scroll).not.toHaveBeenCalledWith(expect.objectContaining({ behavior: "smooth" }));
  });

  it("opens at the top, since a closed drawer drops the rows it was scrolled to", () => {
    render([WORKSPACE], [], { expanded: false });
    const scroll = vi.fn();
    Object.assign(requireElement("sidebar-archived-rows-scroll"), { scroll });
    act(() => {
      fireEvent.click(requireElement("sidebar-status-group-archived"));
    });

    expect(scroll).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "auto" });
  });

  it("keeps the day when the open drawer is unmounted before reaching it", () => {
    render([WORKSPACE], [], { expanded: false });
    act(() => {
      useSidebarCollapsedSectionsStore.getState().revealArchivedDay({ key: DAY_KEY, rowCount: 1 });
    });
    act(() => {
      root?.unmount();
    });
    root = null;

    expect(useSidebarCollapsedSectionsStore.getState().archivedRevealDay).toEqual({
      key: DAY_KEY,
      rowCount: 1,
    });
  });

  it("gives up on a day when the drawer closes before reaching it", () => {
    render([WORKSPACE], [], { expanded: false });
    act(() => {
      useSidebarCollapsedSectionsStore
        .getState()
        .revealArchivedDay({ key: "2020-1-1", rowCount: 1 });
    });
    act(() => {
      fireEvent.click(requireElement("sidebar-status-group-archived"));
    });

    const state = useSidebarCollapsedSectionsStore.getState();
    expect(state.archivedExpanded).toBe(false);
    expect(state.archivedRevealDay).toBeNull();
  });

  it("hides the group when nothing is archived", () => {
    render([]);
    expect(query("sidebar-status-group-archived")).toBeNull();
  });

  it("shows the Archived header with no count while hosts are connecting or loading", () => {
    render([], [], { expanded: false, loading: true });
    expect(requireElement("sidebar-status-group-archived").textContent).toBe("Archived");
    expect(query("sidebar-archived-loading")).not.toBeNull();
  });

  it("shows the selected archived workspace under the header while collapsed", () => {
    selection.current = { serverId: "server-1", workspaceId: "workspace-1" };
    try {
      render([WORKSPACE], [], { expanded: false });
      const collapsedSlot = requireElement("sidebar-archived-collapsed-row");
      const selectedRow = collapsedSlot.querySelector<HTMLElement>(
        `[data-testid="${ROW_TEST_ID}"]`,
      );
      expect(selectedRow).not.toBeNull();
      expect(selectedRow?.getAttribute("aria-selected")).toBe("true");
      expect(getComputedStyle(requireElement("sidebar-archived-rows-scroll")).display).toBe("none");

      act(() => {
        fireEvent.click(requireElement("sidebar-status-group-archived"));
      });
      expect(query("sidebar-archived-collapsed-row")).toBeNull();
      expect(getComputedStyle(requireElement("sidebar-archived-rows-scroll")).display).not.toBe(
        "none",
      );
    } finally {
      selection.current = null;
    }
  });

  it("omits the collapsed archived row when a different workspace is selected", () => {
    selection.current = { serverId: "server-1", workspaceId: "other-workspace" };
    try {
      render([WORKSPACE], [], { expanded: false });
      expect(query("sidebar-archived-collapsed-row")).toBeNull();
    } finally {
      selection.current = null;
    }
  });
});

describe("SidebarArchivedWorkspaces unarchive button", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "";
    unarchiveState.unarchive = vi.fn();
    unarchiveState.pending = false;
    deleteState.deleteWorkspace = vi.fn();
    deleteState.pending = false;
    navigateToAgent.mockReset();
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  it("shows the unarchive button only while the row is hovered", () => {
    render();
    expect(query(UNARCHIVE_TEST_ID)).toBeNull();

    act(() => {
      fireEvent.pointerEnter(hoverTarget());
    });
    expect(requireElement(UNARCHIVE_TEST_ID).getAttribute("aria-label")).toBe("Unarchive");

    act(() => {
      fireEvent.pointerLeave(hoverTarget());
    });
    expect(query(UNARCHIVE_TEST_ID)).toBeNull();
  });

  it("unarchives without the row's own press when pressed", () => {
    render();
    act(() => {
      fireEvent.pointerEnter(hoverTarget());
    });

    act(() => {
      fireEvent.click(requireElement(UNARCHIVE_TEST_ID));
    });

    expect(unarchiveState.unarchive).toHaveBeenCalledTimes(1);
    expect(navigateToAgent).not.toHaveBeenCalled();
  });

  it("marks the row selected while its workspace is open", () => {
    render();
    expect(requireElement(ROW_TEST_ID).getAttribute("aria-selected")).not.toBe("true");
    act(() => root?.unmount());

    selection.current = { serverId: "server-1", workspaceId: "workspace-1" };
    render();
    expect(requireElement(ROW_TEST_ID).getAttribute("aria-selected")).toBe("true");
    selection.current = null;
  });

  it("still opens the workspace when the row itself is pressed", () => {
    render();

    act(() => {
      fireEvent.click(requireElement(ROW_TEST_ID));
    });

    expect(navigateToAgent).toHaveBeenCalledWith(
      expect.objectContaining({ serverId: "server-1", agentId: "agent-1" }),
    );
  });

  it("keeps the button up and disabled while unarchiving, even without hover", () => {
    unarchiveState.pending = true;
    render();

    const button = requireElement(UNARCHIVE_TEST_ID);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    act(() => {
      fireEvent.click(button);
    });
    expect(unarchiveState.unarchive).not.toHaveBeenCalled();
  });

  it("shows a delete button with the unarchive button on hover", () => {
    render();
    expect(query(DELETE_TEST_ID)).toBeNull();

    act(() => {
      fireEvent.pointerEnter(hoverTarget());
    });

    expect(requireElement(DELETE_TEST_ID).getAttribute("aria-label")).toBe("Delete workspace");
    expect(query(UNARCHIVE_TEST_ID)).not.toBeNull();
  });

  it("deletes without opening the workspace when pressed", () => {
    render();
    act(() => {
      fireEvent.pointerEnter(hoverTarget());
    });

    act(() => {
      fireEvent.click(requireElement(DELETE_TEST_ID));
    });

    expect(deleteState.deleteWorkspace).toHaveBeenCalledTimes(1);
    expect(navigateToAgent).not.toHaveBeenCalled();
  });

  it("disables both buttons while deleting, even without hover", () => {
    deleteState.pending = true;
    render();

    expect(requireElement(DELETE_TEST_ID).getAttribute("aria-disabled")).toBe("true");
    expect(requireElement(UNARCHIVE_TEST_ID).getAttribute("aria-disabled")).toBe("true");
  });
});

describe("SidebarArchivedWorkspaces host badge", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "";
    hostBadges.clear();
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    vi.unstubAllGlobals();
  });

  it("badges rows whose project name exists on more than one host", () => {
    hostBadges.set("server-2", {
      serverId: "server-2",
      label: "claws-5",
      color: "none",
      icon: "server",
      showLabel: true,
    });
    const remote: ArchivedWorkspace = {
      ...WORKSPACE,
      key: "server-2:workspace-2",
      serverId: "server-2",
      workspaceId: "workspace-2",
      projectId: "project-2",
    };
    const project: SidebarProjectEntry = {
      viewKey: "project",
      projectName: "Project",
      projectKind: "git",
      iconWorkingDir: "/repo/project",
      hosts: [
        {
          serverId: "server-1",
          projectId: "project-1",
          iconWorkingDir: "/repo/project",
          worktreeSupport: "supported",
        },
        {
          serverId: "server-2",
          projectId: "project-2",
          iconWorkingDir: "/repo/project",
          worktreeSupport: "supported",
        },
      ],
      workspaces: [],
    };
    render([WORKSPACE, remote], [project]);

    expect(query(`sidebar-archived-host-badge-${WORKSPACE.key}`)).toBeNull();
    expect(query(`sidebar-archived-host-badge-${remote.key}`)?.textContent).toBe("C");
  });

  it("leaves rows unbadged when the project name is on one host", () => {
    hostBadges.set("server-1", {
      serverId: "server-1",
      label: "laptop",
      color: "none",
      icon: "server",
      showLabel: true,
    });
    render();

    expect(query(`sidebar-archived-host-badge-${WORKSPACE.key}`)).toBeNull();
  });
});
