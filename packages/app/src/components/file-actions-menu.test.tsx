/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React, { type ReactNode } from "react";
import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceFileCommands } from "@/workspace/file-actions/internal/commands";
import { FileActionsContextMenuContent } from "./file-actions-menu";

void testI18n;

vi.mock("react-native-unistyles", async () => {
  const { darkTheme: theme } =
    await vi.importActual<typeof import("@/styles/theme")>("@/styles/theme");
  return {
    StyleSheet: {
      create: (factory: unknown) => (typeof factory === "function" ? factory(theme) : factory),
    },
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

vi.mock("@/components/ui/context-menu", () => ({
  ContextMenuContent: ({ children, testID }: { children: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
  ContextMenuItem: ({
    children,
    onSelect,
    testID,
  }: {
    children: ReactNode;
    onSelect?: () => void;
    testID?: string;
  }) => (
    <button type="button" data-testid={testID} onClick={onSelect}>
      {children}
    </button>
  ),
  ContextMenuSeparator: () => <hr />,
}));

function makeCommands(options: { defaultApp?: boolean; fileManager?: boolean } = {}) {
  const spies = {
    revealInFileManager: vi.fn(async () => undefined),
    openInDefaultApp: vi.fn(async () => undefined),
    writeClipboard: vi.fn(async () => undefined),
    notifyCopied: vi.fn(),
    notifyFailure: vi.fn(),
    download: vi.fn(),
    revealInFiles: vi.fn(async () => true),
  };
  const commands = createWorkspaceFileCommands({
    workspaceRoot: "/repo",
    fileManager:
      options.fileManager === false ? null : { name: "Finder", reveal: spies.revealInFileManager },
    defaultApp: options.defaultApp === false ? null : spies.openInDefaultApp,
    writeClipboard: spies.writeClipboard,
    notifyCopied: spies.notifyCopied,
    notifyFailure: spies.notifyFailure,
    download: spies.download,
    revealInFiles: spies.revealInFiles,
  });
  return { commands, spies };
}

describe("FileActionsContextMenuContent", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
  });

  it("renders all WorkspaceFileCommands actions including open-in-default-app and reveal-in-files", () => {
    const { commands, spies } = makeCommands();
    const { getByTestId } = render(
      <FileActionsContextMenuContent
        fileKind="file"
        fileActions={commands}
        filePath="src/index.ts"
        includeRevealInFiles
        testIDPrefix="row"
      />,
    );

    const buttons = Array.from(
      getByTestId("row-context-menu").querySelectorAll<HTMLButtonElement>("button[data-testid]"),
    ).map((button) => button.getAttribute("data-testid"));

    expect(buttons).toEqual([
      "row-open-in-default-app",
      "row-reveal-in-files",
      "row-copy-path",
      "row-copy-relative-path",
      "row-reveal",
      "row-download",
    ]);

    fireEvent.click(getByTestId("row-open-in-default-app"));
    expect(spies.openInDefaultApp).toHaveBeenCalledWith("/repo/src/index.ts");

    fireEvent.click(getByTestId("row-reveal-in-files"));
    expect(spies.revealInFiles).toHaveBeenCalledWith("src/index.ts");

    fireEvent.click(getByTestId("row-copy-path"));
    expect(spies.writeClipboard).toHaveBeenCalledWith("/repo/src/index.ts");

    fireEvent.click(getByTestId("row-download"));
    expect(spies.download).toHaveBeenCalledWith({
      cwd: "/repo",
      path: "src/index.ts",
      fileName: "index.ts",
    });
  });

  it("omits open-in-default-app, reveal-in-files, and download for deleted files while keeping copy actions", () => {
    const { commands } = makeCommands();
    const { queryByTestId } = render(
      <FileActionsContextMenuContent
        fileKind="file"
        fileExists={false}
        fileActions={commands}
        filePath="src/deleted.ts"
        includeRevealInFiles
        testIDPrefix="diff"
      />,
    );

    expect(queryByTestId("diff-open-in-default-app")).toBeNull();
    expect(queryByTestId("diff-reveal-in-files")).toBeNull();
    expect(queryByTestId("diff-download")).toBeNull();
    expect(queryByTestId("diff-copy-path")).not.toBeNull();
    expect(queryByTestId("diff-copy-relative-path")).not.toBeNull();
  });

  it("omits reveal-in-files inside the Files tree when includeRevealInFiles is false", () => {
    const { commands } = makeCommands();
    const { queryByTestId } = render(
      <FileActionsContextMenuContent
        fileKind="file"
        fileActions={commands}
        filePath="src/index.ts"
        testIDPrefix="tree"
      />,
    );

    expect(queryByTestId("tree-reveal-in-files")).toBeNull();
    expect(queryByTestId("tree-open-in-default-app")).not.toBeNull();
  });
});
