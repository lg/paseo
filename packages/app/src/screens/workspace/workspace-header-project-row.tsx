import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { GitBranch } from "lucide-react-native";
import { useIsCompactFormFactor } from "@/constants/layout";
import { HOST_BADGE_ICON_SIZE, HostBadge } from "@/hosts/host-badge";
import { useHostBadges } from "@/hosts/use-host-badges";
import { useWorkspaceHeaderEntry } from "@/screens/workspace/workspace-header-menu";
import type { Theme } from "@/styles/theme";
import { useHasWideVerticalBarRail } from "@/vertical-bar/has-rail";

const ThemedGitBranch = withUnistyles(GitBranch);
const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

/**
 * Which project the workspace belongs to, its branch, and which machine it runs on.
 *
 * Compact and the iPhone Duo's inner screen get all three, on their own line under the workspace
 * name, so both of the Duo's screens show the same header. This header is the only thing on
 * screen that says where the workspace lives, because the sidebar that normally carries the host
 * badge is closed. It still follows the host's own badge setting, so a purely local setup stays
 * quiet. A project name that only repeats the workspace name is dropped on wide, where the two sit
 * side by side, and kept on compact, where the line exists for the host anyway.
 */
export function WorkspaceHeaderProjectRow({
  subtitle,
  isSubtitleDistinct,
  serverId,
  workspaceId,
}: {
  subtitle: string;
  isSubtitleDistinct: boolean;
  serverId: string;
  workspaceId: string;
}) {
  const isCompact = useIsCompactFormFactor();
  const full = useHasWideVerticalBarRail(isCompact) || isCompact;
  const hostBadge = useHostBadges({ enabled: full }).get(serverId) ?? null;
  const entry = useWorkspaceHeaderEntry(serverId, workspaceId);
  const branch = full ? (entry?.currentBranch ?? null) : null;
  const showProject = isSubtitleDistinct || full;
  // The line under the compact header's title reads at the compact size on every screen.
  const textStyle = full ? styles.projectUnderTitle : styles.project;
  const items = [
    showProject ? (
      <Text key="project" testID="workspace-header-subtitle" style={textStyle} numberOfLines={1}>
        {subtitle}
      </Text>
    ) : null,
    branch ? (
      <View key="branch" style={styles.branch} testID="workspace-header-branch">
        <View style={styles.branchIcon}>
          <ThemedGitBranch size={HOST_BADGE_ICON_SIZE} uniProps={mutedMapping} />
        </View>
        <Text style={textStyle} numberOfLines={1}>
          {branch}
        </Text>
      </View>
    ) : null,
    hostBadge ? <HostBadge key="host" badge={hostBadge} /> : null,
  ].filter((item) => item !== null);
  if (items.length === 0) {
    return null;
  }
  return (
    <View style={styles.row}>
      {items.flatMap((item, index) =>
        index === 0
          ? [item]
          : [
              <Text key={`separator-${item.key}`} style={styles.separator}>
                ·
              </Text>,
              item,
            ],
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  // The compact header stretches this row to its available title width. Within that width,
  // the project truncates and HostBadge yields its label while retaining its fixed icon.
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    minWidth: 0,
    flexShrink: 1,
  },
  project: {
    color: theme.colors.foregroundMuted,
    fontSize: {
      xs: theme.fontSize.sm,
      md: theme.fontSize.base,
    },
    flexShrink: 1,
    minWidth: 0,
  },
  projectUnderTitle: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    flexShrink: 1,
    minWidth: 0,
  },
  branch: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    flexShrink: 1,
    minWidth: 0,
  },
  branchIcon: {
    flexShrink: 0,
  },
  separator: {
    color: theme.colors.foregroundExtraMuted,
    fontSize: theme.fontSize.sm,
    flexShrink: 0,
  },
}));
