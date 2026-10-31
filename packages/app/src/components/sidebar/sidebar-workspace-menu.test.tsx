/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React, { type ReactElement } from "react";
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { SidebarWorkspaceMenu } from "@/components/sidebar/sidebar-workspace-menu";
import { SCRIM_WIDTH, TrailingActionScrim } from "@/components/ui/trailing-action-scrim";

void testI18n;

const { runtime, platform } = vi.hoisted(() => ({
  runtime: { breakpoint: "lg" },
  platform: { isNative: false },
}));

// The menu's imports build JSX icons at module load, so React must be global before they evaluate.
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
    useUnistyles: () => ({ theme, rt: runtime }),
    withUnistyles:
      (Component: React.ComponentType<Record<string, unknown>>) =>
      ({
        uniProps,
        ...rest
      }: {
        uniProps?: (theme: unknown, rt: typeof runtime) => Record<string, unknown>;
      } & Record<string, unknown>) => {
        const themed = uniProps ? uniProps(theme, runtime) : {};
        return React.createElement(Component, { ...rest, ...themed });
      },
  };
});

vi.mock("@/constants/platform", async () => {
  const actual =
    await vi.importActual<typeof import("@/constants/platform")>("@/constants/platform");
  return {
    ...actual,
    get isNative() {
      return platform.isNative;
    },
    get isWeb() {
      return !platform.isNative;
    },
  };
});

const WORKSPACE_KEY = "server-1:workspace-1";
const ARCHIVE_TEST_ID = `sidebar-workspace-archive-${WORKSPACE_KEY}`;
const KEBAB_TEST_ID = `sidebar-workspace-kebab-${WORKSPACE_KEY}`;

let root: Root | null = null;
let container: HTMLElement | null = null;

function render(element: ReactElement): void {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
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

describe("SidebarWorkspaceMenu archive button", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "";
    runtime.breakpoint = "lg";
    platform.isNative = false;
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

  it("renders the archive button beside the kebab on desktop web", () => {
    render(<SidebarWorkspaceMenu workspaceKey={WORKSPACE_KEY} onArchive={vi.fn()} />);

    const archiveButton = requireElement(ARCHIVE_TEST_ID);
    expect(archiveButton.getAttribute("aria-label")).toBe("Archive");
    expect(archiveButton.getAttribute("aria-disabled")).toBeNull();
    const kebab = requireElement(KEBAB_TEST_ID);
    expect(archiveButton.parentElement).toBe(kebab.parentElement);
    expect(archiveButton.nextElementSibling).toBe(kebab);
  });

  it("uses the archive label override as the accessibility label", () => {
    render(
      <SidebarWorkspaceMenu
        workspaceKey={WORKSPACE_KEY}
        onArchive={vi.fn()}
        archiveLabel="Hide from sidebar"
      />,
    );

    expect(requireElement(ARCHIVE_TEST_ID).getAttribute("aria-label")).toBe("Hide from sidebar");
  });

  it("calls onArchive once when pressed", () => {
    const onArchive = vi.fn();
    render(<SidebarWorkspaceMenu workspaceKey={WORKSPACE_KEY} onArchive={onArchive} />);

    act(() => {
      fireEvent.click(requireElement(ARCHIVE_TEST_ID));
    });

    expect(onArchive).toHaveBeenCalledTimes(1);
  });

  it("is disabled and ignores presses while archiving is pending", () => {
    const onArchive = vi.fn();
    render(
      <SidebarWorkspaceMenu
        workspaceKey={WORKSPACE_KEY}
        onArchive={onArchive}
        archiveStatus="pending"
      />,
    );

    const archiveButton = requireElement(ARCHIVE_TEST_ID);
    expect(archiveButton.getAttribute("aria-disabled")).toBe("true");
    act(() => {
      fireEvent.click(archiveButton);
    });

    expect(onArchive).not.toHaveBeenCalled();
  });

  it("renders only the kebab on compact layouts", () => {
    runtime.breakpoint = "sm";
    render(<SidebarWorkspaceMenu workspaceKey={WORKSPACE_KEY} onArchive={vi.fn()} />);

    expect(query(ARCHIVE_TEST_ID)).toBeNull();
    expect(requireElement(KEBAB_TEST_ID).getAttribute("aria-label")).toBe("Workspace actions");
  });

  it("renders only the kebab on native", () => {
    platform.isNative = true;
    render(<SidebarWorkspaceMenu workspaceKey={WORKSPACE_KEY} onArchive={vi.fn()} />);

    expect(query(ARCHIVE_TEST_ID)).toBeNull();
    expect(requireElement(KEBAB_TEST_ID).getAttribute("aria-label")).toBe("Workspace actions");
  });
});

describe("TrailingActionScrim", () => {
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

  it("defaults to the shared scrim width", () => {
    render(<TrailingActionScrim backdrop="surfaceSidebar" testID="scrim" />);

    expect(requireElement("scrim").style.width).toBe(`${SCRIM_WIDTH}px`);
  });

  it("uses the width override", () => {
    render(<TrailingActionScrim backdrop="surfaceSidebar" width={66} testID="scrim" />);

    expect(requireElement("scrim").style.width).toBe("66px");
  });
});
