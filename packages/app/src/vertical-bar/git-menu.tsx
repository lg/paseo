import { Stack } from "expo-router";
import { useMemo, useState, type ReactElement } from "react";
import { GitBranch } from "lucide-react-native";
import { HeadlessNativeMenu, type NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import { GIT_ACTION_ICONS } from "@/git/action-icons";
import { GitActionMenuItems } from "@/git/actions-split-button";
import { actionsWithoutPrimary } from "@/git/policy";
import { useGitActionRunner, useGitActions } from "@/git/use-actions";
import { svgMenuIcon } from "./menu-icon";
import { iconComponentToSvgMarkup } from "./svg-markup";
import { toolbarMenuItems } from "./toolbar-menu";

/** A Lucide icon as a bar icon, a little heavier than Lucide's default to sit with SF Symbols. */
function lucideBarIcon(icon: typeof GitBranch) {
  const markup = iconComponentToSvgMarkup(icon, "#000")?.replace(
    'stroke-width="2"',
    'stroke-width="2.5"',
  );
  return markup ? svgMenuIcon(markup) : null;
}

/** The branch mark the desktop's git menu uses, for the menu itself. */
const GIT_MENU_ICON = lucideBarIcon(GitBranch);

/**
 * The git actions as a bar menu, collected from the shared `GitActionMenuItems` so the toolbar
 * and dropdown menus stay in sync. Null without any actions.
 */
export function gitActionsToolbarMenu(input: {
  key: string;
  title: string;
  menu: NativeMenuSnapshot | null;
}): ReactElement | null {
  if (!input.menu || input.menu.nodes.length === 0) return null;
  return (
    <Stack.Toolbar.Menu
      key={input.key}
      icon={GIT_MENU_ICON ?? "arrow.triangle.branch"}
      iconRenderingMode="template"
      title={input.title}
    >
      {toolbarMenuItems(input.menu)}
    </Stack.Toolbar.Menu>
  );
}

/**
 * Collects the checkout's git actions from `GitActionMenuItems` into a native menu snapshot,
 * the primary first. `useGitActions` needs a checkout, so this renders only when there is one.
 */
export function GitActionsSource({
  serverId,
  cwd,
  children,
}: {
  serverId: string;
  cwd: string;
  children: (gitMenu: NativeMenuSnapshot | null) => ReactElement;
}) {
  const { gitActions } = useGitActions({ serverId, cwd, icons: GIT_ACTION_ICONS });
  const runGitAction = useGitActionRunner();
  const [menu, setMenu] = useState<NativeMenuSnapshot | null>(null);
  const actions = useMemo(
    () => [
      ...(gitActions.primary ? [gitActions.primary] : []),
      ...actionsWithoutPrimary(gitActions),
    ],
    [gitActions],
  );
  return (
    <>
      <HeadlessNativeMenu onChange={setMenu}>
        <GitActionMenuItems actions={actions} onSelect={runGitAction} separatePrimary />
      </HeadlessNativeMenu>
      {children(actions.length > 0 ? menu : null)}
    </>
  );
}
