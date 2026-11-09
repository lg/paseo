import type { SFSymbol } from "sf-symbols-typescript";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";

/** An SF Symbol per tab kind, for tabs in the native menus of the vertical bar. */
export const TAB_KIND_SYMBOLS: Record<WorkspaceTabDescriptor["kind"], SFSymbol> = {
  agent: "sparkle",
  provider_subagent: "sparkle",
  draft: "square.and.pencil",
  new_tab: "plus.square",
  setup: "gearshape",
  terminal: "apple.terminal",
  browser: "globe",
  file: "doc",
  files: "folder",
  working_diff: "plusminus",
  changes_tree: "plusminus",
  commit_diff: "plusminus",
  pull_request: "arrow.triangle.pull",
  plugin: "puzzlepiece.extension",
};
