import { useCallback, useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { workspaceLabelKey, type WorkspaceLabelColor } from "@getpaseo/protocol/workspace-labels";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SettingsSection } from "@/components/settings/headings/settings-section";
import {
  hasActiveSidebarLabelFilter,
  SIDEBAR_UNLABELLED_LABEL_KEY,
  useSidebarViewStore,
} from "@/stores/sidebar-view-store";
import { settingsStyles } from "@/styles/settings";
import { useWorkspaceLabelProjection } from "@/workspace-labels";
import { WorkspaceLabelDot } from "@/workspace-labels/swatch";
import { WorkspaceLabelManagerModal } from "@/workspace-labels/manager-modal";

/** Settings > Sidebar: what the workspace list shows. */
export function SidebarWorkspacesSection(): ReactElement {
  return (
    <>
      <WorkspacesCard />
      <LabelFilterCard />
    </>
  );
}

function WorkspacesCard(): ReactElement {
  const { t } = useTranslation();
  const showBackground = useSidebarViewStore((state) => state.showBackground);
  const toggleBackground = useSidebarViewStore((state) => state.toggleBackground);

  return (
    <SettingsSection
      title={t("settings.appearance.sidebar.workspaces.title")}
      testID="sidebar-workspaces-section"
    >
      <View style={settingsStyles.card}>
        <View style={settingsStyles.row}>
          <View style={settingsStyles.rowContent}>
            <Text style={settingsStyles.rowTitle}>
              {t("settings.appearance.sidebar.workspaces.showBackground")}
            </Text>
            <Text style={settingsStyles.rowHint}>
              {t("settings.appearance.sidebar.workspaces.showBackgroundHint")}
            </Text>
          </View>
          <Switch
            value={showBackground}
            onValueChange={toggleBackground}
            accessibilityLabel={t("settings.appearance.sidebar.workspaces.showBackground")}
            testID="sidebar-show-background-toggle"
          />
        </View>
      </View>
    </SettingsSection>
  );
}

/**
 * Every label you could filter by, wherever it lives, one row each. The catalog is the merged
 * cross-host one: this is the whole set of things to filter on, and a per-host split would only
 * make you visit it twice.
 */
function LabelFilterCard(): ReactElement | null {
  const { t } = useTranslation();
  const { labels } = useWorkspaceLabelProjection();
  const labelFilter = useSidebarViewStore((state) => state.labelFilter);
  const toggleLabelFilter = useSidebarViewStore((state) => state.toggleLabelFilter);
  const clearLabelFilter = useSidebarViewStore((state) => state.clearLabelFilter);
  const [managerOpen, setManagerOpen] = useState(false);
  const openManager = useCallback(() => setManagerOpen(true), []);
  const closeManager = useCallback(() => setManagerOpen(false), []);
  const filterActive = hasActiveSidebarLabelFilter(labelFilter);

  // The merged catalog only counts hosts that are online, so a host dropping off must not take
  // away the only way back to a filter that is still hiding workspaces.
  if (labels.length === 0 && !filterActive) return null;

  return (
    <SettingsSection
      title={t("workspaceLabels.title")}
      info={t("settings.appearance.sidebar.labels.description")}
      testID="sidebar-label-filter-section"
    >
      <View style={settingsStyles.card}>
        {labels.map((label, index) => (
          <LabelFilterRow
            key={workspaceLabelKey(label.name)}
            name={label.name}
            label={label.name}
            color={label.color}
            selected={labelFilter.labels.includes(workspaceLabelKey(label.name))}
            onToggle={toggleLabelFilter}
            isFirst={index === 0}
            testID={`sidebar-label-filter-option-${label.name}`}
          />
        ))}
        <LabelFilterRow
          name={SIDEBAR_UNLABELLED_LABEL_KEY}
          label={t("workspaceLabels.unlabelled")}
          color={null}
          selected={labelFilter.labels.includes(SIDEBAR_UNLABELLED_LABEL_KEY)}
          onToggle={toggleLabelFilter}
          isFirst={labels.length === 0}
          testID="sidebar-label-filter-option-unlabelled"
        />
      </View>
      <View style={styles.actions}>
        {filterActive ? (
          <Button
            variant="outline"
            size="sm"
            onPress={clearLabelFilter}
            testID="sidebar-label-filter-clear"
          >
            {t("workspaceLabels.filter.clear")}
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onPress={openManager} testID="sidebar-label-manage">
          {t("workspaceLabels.manage.open")}
        </Button>
      </View>
      <WorkspaceLabelManagerModal visible={managerOpen} onClose={closeManager} />
    </SettingsSection>
  );
}

function LabelFilterRow({
  name,
  label,
  color,
  selected,
  onToggle,
  isFirst,
  testID,
}: {
  /** The filter key this row acts on. Empty for Unlabelled, see `SIDEBAR_UNLABELLED_LABEL_KEY`. */
  name: string;
  label: string;
  /** `null` is Unlabelled, the one row with no color to stand for. */
  color: WorkspaceLabelColor | null;
  selected: boolean;
  onToggle: (name: string) => void;
  isFirst: boolean;
  testID: string;
}): ReactElement {
  const handleChange = useCallback(() => onToggle(name), [name, onToggle]);
  return (
    <View style={[settingsStyles.row, isFirst ? null : settingsStyles.rowBorder]} testID={testID}>
      <View style={styles.labelMain}>
        {color ? <WorkspaceLabelDot color={color} /> : <View style={styles.unlabelledMark} />}
        <Text style={settingsStyles.rowTitle} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Switch
        value={selected}
        onValueChange={handleChange}
        accessibilityLabel={label}
        testID={`${testID}-toggle`}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  labelMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  // Unlabelled's stand-in for a color dot: the same circle, hollow.
  unlabelledMark: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: theme.colors.foregroundMuted,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    marginTop: theme.spacing[3],
  },
}));
