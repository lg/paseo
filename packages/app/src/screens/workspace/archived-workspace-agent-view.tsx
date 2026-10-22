import { useMemo } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  buildWorkspacePaneContentModel,
  WorkspacePaneContent,
} from "@/screens/workspace/workspace-pane-content";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";
import { buildDeterministicWorkspaceTabId } from "@/workspace-tabs/identity";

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

  return (
    <View style={styles.pane} testID="archived-workspace-agent-view">
      <WorkspacePaneContent
        content={content}
        isWorkspaceFocused={isRouteFocused}
        isPaneFocused={true}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pane: {
    flex: 1,
    minHeight: 0,
  },
});
