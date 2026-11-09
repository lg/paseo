// Native menu items are plain props that UIKit rebuilds with the menu, not memoized children, so
// their handlers are built with them.
/* oxlint-disable react-perf/jsx-no-new-function-as-prop */
import { Stack } from "expo-router";
import type { ReactElement } from "react";
import { View } from "react-native";
import type { SFSymbol } from "sf-symbols-typescript";
import type { NativeMenuSnapshot } from "@/components/ui/menu/menu-headless";
import type { PaseoMenuNode } from "../../modules/paseo-menu";
import type { WorkspaceHeaderMenuNodes } from "@/screens/workspace/workspace-header-menu";
import type { ExplorerRailAction } from "./explorer-rail-store";

/**
 * A headless menu's nodes as the system toolbar's menu items, for the vertical bar. The rows come
 * from the same engine menu the dropdown or sheet shows elsewhere.
 */
export function toolbarMenuItems(menu: NativeMenuSnapshot | null): ReactElement[] {
  if (!menu) return [];
  return menu.nodes.map((node) => toolbarMenuItem(node, menu.select));
}

function toolbarMenuItem(node: PaseoMenuNode, select: (id: string) => void): ReactElement {
  const children = (node.children ?? []).map((child) => toolbarMenuItem(child, select));
  if (node.kind === "group") {
    return (
      <Stack.Toolbar.Menu key={node.id} inline title={node.title}>
        {children}
      </Stack.Toolbar.Menu>
    );
  }
  if (node.kind === "submenu") {
    return (
      <Stack.Toolbar.Menu
        key={node.id}
        title={node.title}
        icon={nodeIcon(node)}
        iconRenderingMode={renderingMode(node)}
      >
        {children}
      </Stack.Toolbar.Menu>
    );
  }
  return (
    <Stack.Toolbar.MenuAction
      key={node.id}
      icon={nodeIcon(node)}
      iconRenderingMode={renderingMode(node)}
      subtitle={node.subtitle}
      isOn={node.checked}
      disabled={node.disabled}
      destructive={node.destructive}
      onPress={() => select(node.id)}
    >
      {node.title}
    </Stack.Toolbar.MenuAction>
  );
}

function nodeIcon(node: PaseoMenuNode) {
  if (node.systemImage) return node.systemImage as SFSymbol;
  return node.image ? { uri: node.image, scale: 3 } : undefined;
}

/** SF Symbols and one-color icons tint with the menu; logos and color dots keep their colors. */
function renderingMode(node: PaseoMenuNode): "template" | "original" {
  return node.systemImage || node.imageTemplate ? "template" : "original";
}

/** The workspace ⋯ in the vertical bar: the compact header menu's rows, from the same engine menu. */
export function workspaceActionsToolbarMenu(
  actions: WorkspaceHeaderMenuNodes | null,
  title: string,
): ReactElement | null {
  if (!actions?.menu) return null;
  return (
    <Stack.Toolbar.Menu
      key="workspace-actions"
      icon={actions.needsAttention ? "exclamationmark.circle" : "ellipsis"}
      title={title}
    >
      {toolbarMenuItems(actions.menu)}
    </Stack.Toolbar.Menu>
  );
}

const GROUP_BREAK_STYLE = { width: 1, height: 1 };

/**
 * Starts a new group of bar items, drawn on glass of its own. The vertical bar ignores spacers, so
 * this is an empty item with no background of its own, which splits the shared glass around it.
 */
export function toolbarGroupBreak(key: string): ReactElement {
  return (
    <Stack.Toolbar.View key={key} separateBackground hidesSharedBackground>
      <View style={GROUP_BREAK_STYLE} />
    </Stack.Toolbar.View>
  );
}

/**
 * The explorer pane's header buttons as toolbar items, drawn by the bar as a group of their own
 * below the explorer's.
 */
export function explorerActionToolbarItems(
  actions: readonly ExplorerRailAction[] | null,
): ReactElement[] {
  if (!actions || actions.length === 0) return [];
  return [
    toolbarGroupBreak("explorer-actions-gap"),
    ...actions.map((action) =>
      action.menu !== undefined ? (
        <Stack.Toolbar.Menu key={action.key} icon={action.icon} title={action.label}>
          {toolbarMenuItems(action.menu)}
        </Stack.Toolbar.Menu>
      ) : (
        <Stack.Toolbar.Button
          key={action.key}
          icon={action.icon}
          selected={action.selected}
          disabled={action.disabled}
          onPress={action.onPress}
        >
          {action.label}
        </Stack.Toolbar.Button>
      ),
    ),
  ];
}
