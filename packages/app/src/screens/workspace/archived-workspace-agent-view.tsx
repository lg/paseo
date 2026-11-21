import { useMemo } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { DiffDocumentWorkspaceCacheProvider } from "@/git/diff-document/workspace-cache";
import { SheetPaneHostProvider, type SheetPaneHost } from "@/screens/workspace/sheet-pane";
import {
  buildWorkspacePaneContentModel,
  WorkspacePaneContent,
} from "@/screens/workspace/workspace-pane-content";
import { buildWorkspaceTabPersistenceKey, type WorkspaceTabTarget } from "@/workspace-tabs/model";
import { buildDeterministicWorkspaceTabId } from "@/workspace-tabs/identity";
import { WorkspaceFocusProvider } from "@/workspace/focus";

const noop = () => {};

/**
 * An archived workspace has no layout to mount, so its screen shows the opened agent's stored
 * timeline by itself. The agent pane replaces its composer with the workspace's Unarchive or
 * Restore action while the workspace is missing from the host's list.
 */
export function ArchivedWorkspaceAgentView({
  serverId,
  workspaceId,
  agentId,
  isRouteFocused,
}: {
  serverId: string;
  workspaceId: string;
  agentId: string;
  isRouteFocused: boolean;
}) {
  const content = useMemo(() => {
    const target: WorkspaceTabTarget = { kind: "agent", agentId };
    const tabId = buildDeterministicWorkspaceTabId(target);
    return buildWorkspacePaneContentModel({
      tab: { key: tabId, tabId, kind: target.kind, target },
      normalizedServerId: serverId,
      normalizedWorkspaceId: workspaceId,
      host: "main",
      onOpenTab: noop,
      onOpenPreferredTarget: noop,
      onCloseCurrentTab: noop,
      onRetargetCurrentTab: noop,
      onSetCurrentTabState: noop,
      onOpenWorkspaceFile: noop,
      onOpenImportSheet: noop,
    });
  }, [agentId, serverId, workspaceId]);
  // The agent pane's tracks open their rows as sheets and need a host for them. The workspace
  // screen mounts its providers around the workspace's layout, which an archived workspace
  // never reaches, so this view mounts the same ones (WorkspaceContentProviders there).
  const workspaceKey = useMemo(
    () => buildWorkspaceTabPersistenceKey({ serverId, workspaceId }),
    [serverId, workspaceId],
  );
  const sheetPaneHost = useMemo<SheetPaneHost | null>(() => {
    if (!workspaceKey) return null;
    return {
      workspaceKey,
      serverId,
      workspaceId,
      isWorkspaceFocused: isRouteFocused,
      buildContent: (tab, closeCurrentTab) =>
        buildWorkspacePaneContentModel({
          tab,
          normalizedServerId: serverId,
          normalizedWorkspaceId: workspaceId,
          host: "sheet",
          onOpenTab: noop,
          onOpenPreferredTarget: noop,
          onCloseCurrentTab: closeCurrentTab,
          onRetargetCurrentTab: noop,
          onSetCurrentTabState: noop,
          onOpenWorkspaceFile: noop,
          onOpenImportSheet: noop,
        }),
    };
  }, [isRouteFocused, serverId, workspaceId, workspaceKey]);

  return (
    <WorkspaceFocusProvider workspaceKey={workspaceKey}>
      <DiffDocumentWorkspaceCacheProvider>
        <SheetPaneHostProvider value={sheetPaneHost}>
          <View style={styles.pane} testID="archived-workspace-agent-view">
            <WorkspacePaneContent
              content={content}
              isWorkspaceFocused={isRouteFocused}
              isPaneFocused={true}
            />
          </View>
        </SheetPaneHostProvider>
      </DiffDocumentWorkspaceCacheProvider>
    </WorkspaceFocusProvider>
  );
}

const styles = StyleSheet.create({
  pane: {
    flex: 1,
    minHeight: 0,
  },
});
