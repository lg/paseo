/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React, { type ReactElement } from "react";
import { act, fireEvent } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SidebarProjectEntry } from "@/hooks/use-sidebar-workspaces-list";

void testI18n;

const STORAGE_KEY = "sidebar-project-launcher-order";
const SLOT_WIDTH = 40;

// Each test loads a fresh launcher module (see renderLauncher), which would also load a fresh
// copy of the in-memory AsyncStorage stub. Keep the entries outside the module registry so
// storage outlives a reload, like it does in the app.
const storageEntries = vi.hoisted(() => new Map<string, string>());

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => storageEntries.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storageEntries.set(key, value);
    },
    removeItem: async (key: string) => {
      storageEntries.delete(key);
    },
  },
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
const zeta = gitProject("zeta");

let root: Root | null = null;
let container: HTMLElement | null = null;

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function seedStoredOrder(order: string[]): void {
  storageEntries.set(STORAGE_KEY, JSON.stringify({ state: { order }, version: 0 }));
}

function readStoredOrder(): unknown {
  const raw = storageEntries.get(STORAGE_KEY);
  return raw === undefined ? null : JSON.parse(raw);
}

// The launcher's order store hydrates from storage when its module loads, so each render gets a
// fresh module to pick up whatever the test put in storage.
async function renderLauncher(projects: SidebarProjectEntry[]): Promise<void> {
  vi.resetModules();
  const { SidebarProjectLauncher } = await import("@/components/sidebar/sidebar-project-launcher");
  act(() => {
    root?.render(<SidebarProjectLauncher projects={projects} projectIconTargets={[]} />);
  });
  await flush();
}

function launcherOrder(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-testid^="sidebar-project-launcher-"]'),
  ).map((element) =>
    (element.getAttribute("data-testid") ?? "").replace("sidebar-project-launcher-", ""),
  );
}

function sortableItem(viewKey: string): HTMLElement {
  const button = document.querySelector(`[data-testid="sidebar-project-launcher-${viewKey}"]`);
  const item = button?.closest('[aria-roledescription="sortable"]');
  if (!(item instanceof HTMLElement)) {
    throw new Error(`Missing sortable item for ${viewKey}`);
  }
  return item;
}

function keyDown(target: Document | Element, code: string): void {
  fireEvent.keyDown(target, { code, key: code === "Space" ? " " : code });
}

// Keyboard drag through dnd-kit: pick up with Space, move one slot per arrow press, drop with
// Space. Each step waits a macrotask so dnd-kit can attach listeners and measure.
async function keyboardDrag(viewKey: string, direction: "ArrowLeft" | "ArrowRight", steps: number) {
  const item = sortableItem(viewKey);
  item.focus();
  act(() => keyDown(item, "Space"));
  await flush();
  for (let step = 0; step < steps; step += 1) {
    act(() => keyDown(document, direction));
    await flush();
  }
  act(() => keyDown(document, "Space"));
  await flush();
}

// jsdom has no layout. Lay sortable items out in a row by DOM position so dnd-kit's collision
// detection and keyboard coordinates see a horizontal line of icons.
function stubHorizontalLayout(): void {
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.getAttribute("aria-roledescription") !== "sortable" || !this.parentElement) {
        return original.call(this);
      }
      const left = Array.from(this.parentElement.children).indexOf(this) * SLOT_WIDTH;
      return {
        x: left,
        y: 0,
        left,
        top: 0,
        width: 32,
        height: 32,
        right: left + 32,
        bottom: 32,
        toJSON: () => ({}),
      } as DOMRect;
    },
  );
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  storageEntries.clear();
  stubHorizontalLayout();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SidebarProjectLauncher order", () => {
  it("uses sidebar order when nothing is saved", async () => {
    await renderLauncher([alpha, beta, gamma]);

    expect(launcherOrder()).toEqual(["alpha", "beta", "gamma"]);
  });

  it("follows the saved order", async () => {
    seedStoredOrder(["gamma", "alpha", "beta"]);

    await renderLauncher([alpha, beta, gamma]);

    expect(launcherOrder()).toEqual(["gamma", "alpha", "beta"]);
  });

  it("still shows a new project that is missing from the saved order", async () => {
    seedStoredOrder(["gamma", "alpha"]);

    await renderLauncher([alpha, gamma, zeta]);

    expect(launcherOrder()).toEqual(["gamma", "alpha", "zeta"]);
  });

  it("persists the order after dragging an icon", async () => {
    await renderLauncher([alpha, beta, gamma]);

    await keyboardDrag("alpha", "ArrowRight", 2);

    expect(launcherOrder()).toEqual(["beta", "gamma", "alpha"]);
    expect(readStoredOrder()).toEqual({
      state: { order: ["beta", "gamma", "alpha"] },
      version: 0,
    });
  });

  it("restores a dragged order on the next load", async () => {
    await renderLauncher([alpha, beta, gamma]);
    await keyboardDrag("gamma", "ArrowLeft", 1);
    act(() => root?.unmount());
    root = createRoot(container as HTMLElement);

    await renderLauncher([alpha, beta, gamma]);

    expect(launcherOrder()).toEqual(["alpha", "gamma", "beta"]);
  });

  it("keeps saved positions of projects that are not shown while dragging", async () => {
    seedStoredOrder(["gamma", "beta", "alpha"]);
    await renderLauncher([alpha, gamma]);
    expect(launcherOrder()).toEqual(["gamma", "alpha"]);

    await keyboardDrag("alpha", "ArrowLeft", 1);

    expect(launcherOrder()).toEqual(["alpha", "gamma"]);
    expect(readStoredOrder()).toEqual({
      state: { order: ["alpha", "gamma", "beta"] },
      version: 0,
    });
  });
});
