import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import Svg, { Path } from "react-native-svg";
import { Button } from "@/components/ui/button";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";
import { ICON_STROKE_WIDTH, type Theme } from "@/styles/theme";

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function SidebarEmptyStateCard({
  testID,
  title,
  description,
  children,
}: {
  testID: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      <View style={styles.actions}>{children}</View>
    </View>
  );
}

/**
 * What the sidebar's workspace list says when a filter leaves it with no rows.
 *
 * It is a body, not a screen: the list renders it where its groups would go, inside its own
 * scroll and below the section header it already owns. The header carries the display menu's
 * trigger, and an empty state that replaces the list rather than its body takes the header with
 * it — which is how filtering the last row away used to close the menu you were filtering from.
 */
export function SidebarFilterEmptyState() {
  const { t } = useTranslation();
  const clearLabelFilter = useSidebarViewStore((state) => state.clearLabelFilter);

  return (
    <SidebarEmptyStateCard
      testID="sidebar-filter-empty-state"
      title={t("sidebar.filterEmpty.title")}
      description={t("sidebar.filterEmpty.description")}
    >
      <Button
        variant="secondary"
        size="sm"
        style={styles.action}
        textStyle={styles.actionText}
        onPress={clearLabelFilter}
      >
        {t("sidebar.filterEmpty.clear")}
      </Button>
    </SidebarEmptyStateCard>
  );
}

/**
 * What the top of the sidebar says when no workspace has a task in a status group. The drawers
 * still sit at the bottom.
 */
export function SidebarNoTasksEmptyState() {
  const { t } = useTranslation();

  return (
    <View style={styles.noTasks} testID="sidebar-no-tasks-empty-state">
      <ThemedHorizonSun uniProps={mutedColorMapping} />
      <Text style={styles.noTasksText}>{t("sidebar.noTasks.title")}</Text>
      <Text style={styles.noTasksDetail}>{t("sidebar.noTasks.detail")}</Text>
    </View>
  );
}

/** A sun half over the horizon, drawn on lucide's 24-unit grid so its stroke matches the icons. */
function HorizonSun({ color }: { color: string }) {
  return (
    <Svg width={28} height={28} viewBox="0 0 24 24" style={styles.noTasksIcon}>
      <Path
        d="M16 18a4 4 0 0 0-8 0M12 10v2M6.34 12.34l1.41 1.41M17.66 12.34l-1.41 1.41M3 18h2M19 18h2M2 21h20"
        stroke={color}
        strokeWidth={ICON_STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </Svg>
  );
}

const ThemedHorizonSun = withUnistyles(HorizonSun);

const styles = StyleSheet.create((theme) => ({
  // Splits the room above the drawers with them. Its content sits at the bottom of its half, which
  // is the middle of the gap.
  noTasks: {
    flexGrow: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    opacity: 0.6,
  },
  noTasksIcon: {
    marginBottom: theme.spacing[2],
  },
  noTasksText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  noTasksDetail: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    opacity: 0.7,
    marginTop: 2,
  },
  card: {
    marginTop: theme.spacing[3],
    padding: theme.spacing[4],
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.lg,
  },
  copy: {
    gap: theme.spacing[1],
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    marginTop: theme.spacing[4],
  },
  action: {
    maxWidth: "100%",
  },
  actionText: {
    flexShrink: 1,
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
  },
  description: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
