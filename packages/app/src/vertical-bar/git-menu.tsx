// Native menu items are plain props that UIKit rebuilds with the menu, not memoized children, so
// their handlers are built with them.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop */
import { Stack } from "expo-router";
import { useMemo, type ReactElement } from "react";
import type { SFSymbol } from "sf-symbols-typescript";
import { GitBranch, GitCommitHorizontal } from "lucide-react-native";
import { GIT_ACTION_ICONS } from "@/git/action-icons";
import { actionsWithoutPrimary, type GitAction, type GitActionId } from "@/git/policy";
import { useGitActions } from "@/git/use-actions";
import { svgMenuIcon } from "./menu-icon";
import { iconComponentToSvgMarkup } from "./svg-markup";

const GIT_ACTION_SYMBOLS: Record<GitActionId, SFSymbol> = {
  commit: "checkmark.circle",
  pull: "arrow.down.circle",
  push: "arrow.up.circle",
  "pull-and-push": "arrow.up.arrow.down.circle",
  pr: "arrow.triangle.pull",
  "merge-pr-squash": "arrow.triangle.merge",
  "merge-pr-merge": "arrow.triangle.merge",
  "merge-pr-rebase": "arrow.triangle.merge",
  "enable-pr-auto-merge-squash": "clock.arrow.circlepath",
  "enable-pr-auto-merge-merge": "clock.arrow.circlepath",
  "enable-pr-auto-merge-rebase": "clock.arrow.circlepath",
  "disable-pr-auto-merge": "xmark.circle",
  "merge-branch": "arrow.triangle.merge",
  "merge-from-base": "arrow.triangle.branch",
  "archive-workspace": "archivebox",
};

/** A Lucide icon as a bar icon, a little heavier than Lucide's default to sit with SF Symbols. */
function lucideBarIcon(icon: typeof GitBranch) {
  const markup = iconComponentToSvgMarkup(icon, "#000")?.replace(
    'stroke-width="2"',
    'stroke-width="2.5"',
  );
  return markup ? svgMenuIcon(markup) : null;
}

/** The commit mark the desktop shows beside Commit, which SF Symbols has no match for. */
const GIT_COMMIT_ICON = lucideBarIcon(GitCommitHorizontal);
/** The branch mark the desktop's git menu uses, for the menu itself. */
const GIT_MENU_ICON = lucideBarIcon(GitBranch);

/**
 * The git actions as a bar menu under the commit mark: the primary action on its own, then the
 * rest in the groups the dropdown separates. Null without any actions.
 */
export function gitActionsToolbarMenu(input: {
  key: string;
  title: string;
  actions: readonly GitAction[];
  run: (action: GitAction) => void;
}): ReactElement | null {
  const groups = groupGitActions(input.actions);
  if (groups.length === 0) return null;
  return (
    <Stack.Toolbar.Menu
      key={input.key}
      icon={GIT_MENU_ICON ?? "arrow.triangle.branch"}
      iconRenderingMode="template"
      title={input.title}
    >
      {groups.map((group) => (
        <Stack.Toolbar.Menu key={group[0].id} inline>
          {group.map((action) => (
            <Stack.Toolbar.MenuAction
              key={action.id}
              icon={
                action.id === "commit" && GIT_COMMIT_ICON
                  ? GIT_COMMIT_ICON
                  : GIT_ACTION_SYMBOLS[action.id]
              }
              iconRenderingMode="template"
              disabled={action.disabled || action.status === "pending"}
              subtitle={action.unavailableMessage}
              onPress={() => input.run(action)}
            >
              {gitActionLabel(action)}
            </Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
      ))}
    </Stack.Toolbar.Menu>
  );
}

function gitActionLabel(action: GitAction): string {
  if (action.status === "pending") return action.pendingLabel;
  if (action.status === "success") return action.successLabel;
  return action.label;
}

/** The primary action leads on its own, then the rest split where the sheet draws separators. */
function groupGitActions(actions: readonly GitAction[]): GitAction[][] {
  const groups: GitAction[][] = [];
  actions.forEach((action, index) => {
    if (index <= 1 || action.startsGroup) groups.push([action]);
    else groups[groups.length - 1].push(action);
  });
  return groups;
}

/**
 * The checkout's git actions in the bar menu's order, the primary first. `useGitActions` needs a
 * checkout, so this lives in a component rendered only when there is one.
 */
export function GitActionsSource({
  serverId,
  cwd,
  children,
}: {
  serverId: string;
  cwd: string;
  children: (gitActions: GitAction[]) => ReactElement;
}) {
  const { gitActions } = useGitActions({ serverId, cwd, icons: GIT_ACTION_ICONS });
  const actions = useMemo(
    () => [
      ...(gitActions.primary ? [gitActions.primary] : []),
      ...actionsWithoutPrimary(gitActions),
    ],
    [gitActions],
  );
  return children(actions);
}
