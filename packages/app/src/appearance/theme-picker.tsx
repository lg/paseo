import { AppearanceText as Text } from "@/appearance/text";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View, type PressableStateCallbackType } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { SettingsCard } from "@/components/settings";
import { PressHighlight } from "@/components/ui/press-highlight";
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control";
import type { PluginThemeOption } from "@/plugins/themes";
import { settingsStyles } from "@/styles/settings";
import {
  DARK_THEME_OPTIONS,
  LIGHT_THEME_OPTIONS,
  type BuiltInDarkThemeName,
  type BuiltInLightThemeName,
  type Theme,
  type ThemeMode,
} from "@/styles/theme";
import { useThemeSelection } from "./provider";

const PREVIEW_ASPECT_RATIO = 16 / 9;

type BuiltInThemeOption =
  | (typeof LIGHT_THEME_OPTIONS)[number]
  | (typeof DARK_THEME_OPTIONS)[number];

/**
 * Appearance mode selector (System, Light, Dark) paired with separate Light and Dark theme grids.
 * Settings → Appearance and first-run setup share it.
 */
export function ThemePicker() {
  const { t } = useTranslation();
  const {
    mode,
    lightThemeId,
    darkThemeId,
    lightPluginThemes,
    darkPluginThemes,
    selectMode,
    selectLightTheme,
    selectDarkTheme,
  } = useThemeSelection();

  const modeOptions = useMemo<SegmentedControlOption<ThemeMode>[]>(
    () => [
      { value: "auto", label: t("settings.appearance.theme.options.auto") },
      { value: "light", label: t("settings.appearance.theme.options.light") },
      { value: "dark", label: t("settings.appearance.theme.options.dark") },
    ],
    [t],
  );

  const selectBuiltInLight = useCallback(
    (id: BuiltInLightThemeName) => selectLightTheme(id),
    [selectLightTheme],
  );
  const selectPluginLight = useCallback(
    (option: PluginThemeOption) => selectLightTheme(option.id, option),
    [selectLightTheme],
  );
  const selectBuiltInDark = useCallback(
    (id: BuiltInDarkThemeName) => selectDarkTheme(id),
    [selectDarkTheme],
  );
  const selectPluginDark = useCallback(
    (option: PluginThemeOption) => selectDarkTheme(option.id, option),
    [selectDarkTheme],
  );

  const lightHeading = t("settings.appearance.theme.lightTheme");
  const darkHeading = t("settings.appearance.theme.darkTheme");

  return (
    <SettingsCard>
      <View style={styles.modeRow}>
        <View style={styles.modeContent}>
          <Text style={settingsStyles.rowTitle}>{t("settings.appearance.theme.mode.title")}</Text>
          <Text style={settingsStyles.rowHint}>{t("settings.appearance.theme.mode.hint")}</Text>
        </View>
        <SegmentedControl<ThemeMode>
          testID="theme-mode-options"
          value={mode}
          onValueChange={selectMode}
          options={modeOptions}
        />
      </View>

      <View style={styles.groupSection}>
        <Text style={settingsStyles.rowTitle}>{lightHeading}</Text>
        <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel={lightHeading}>
          {LIGHT_THEME_OPTIONS.map((option) => (
            <BuiltInThemeTile
              key={option.name}
              option={option}
              selected={lightThemeId === option.name}
              onSelect={selectBuiltInLight}
            />
          ))}
          {lightPluginThemes.map((option) => (
            <PluginThemeTile
              key={option.id}
              option={option}
              selected={lightThemeId === option.id}
              onSelect={selectPluginLight}
            />
          ))}
        </View>
      </View>

      <View style={styles.groupSection}>
        <Text style={settingsStyles.rowTitle}>{darkHeading}</Text>
        <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel={darkHeading}>
          {DARK_THEME_OPTIONS.map((option) => (
            <BuiltInThemeTile
              key={option.name}
              option={option}
              selected={darkThemeId === option.name}
              onSelect={selectBuiltInDark}
            />
          ))}
          {darkPluginThemes.map((option) => (
            <PluginThemeTile
              key={option.id}
              option={option}
              selected={darkThemeId === option.id}
              onSelect={selectPluginDark}
            />
          ))}
        </View>
      </View>
    </SettingsCard>
  );
}

function BuiltInThemeTile<T extends BuiltInThemeOption>({
  option,
  selected,
  onSelect,
}: {
  option: T;
  selected: boolean;
  onSelect: (value: T["name"]) => void;
}) {
  const { t } = useTranslation();
  const handlePress = useCallback(() => onSelect(option.name), [onSelect, option.name]);
  return (
    <ThemeTile
      label={t(`settings.appearance.theme.options.${option.name}`)}
      selected={selected}
      onPress={handlePress}
      previewTheme={option.theme}
    />
  );
}

function PluginThemeTile({
  option,
  selected,
  onSelect,
}: {
  option: PluginThemeOption;
  selected: boolean;
  onSelect: (option: PluginThemeOption) => void;
}) {
  const handlePress = useCallback(() => onSelect(option), [onSelect, option]);
  return (
    <ThemeTile
      label={option.name}
      selected={selected}
      onPress={handlePress}
      previewTheme={option.theme}
    />
  );
}

function ThemeTile({
  label,
  selected,
  onPress,
  previewTheme,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  previewTheme: Theme;
}) {
  const accessibilityState = useMemo(() => ({ checked: selected }), [selected]);
  const tileStyle = useCallback(
    ({ hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.tile,
      hovered && !selected && styles.tileHovered,
      selected && styles.tileSelected,
    ],
    [selected],
  );
  return (
    <View style={styles.cell}>
      <PressHighlight
        style={tileStyle}
        onPress={onPress}
        accessibilityRole="radio"
        accessibilityLabel={label}
        accessibilityState={accessibilityState}
        aria-checked={selected}
      >
        <View style={styles.previewFrame}>
          <ThemePreview theme={previewTheme} />
        </View>
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
      </PressHighlight>
    </View>
  );
}

/** A sketch of the app — sidebar, a few lines of text and an accent bubble — in `theme`'s colors. */
function ThemePreview({ theme }: { theme: Theme }) {
  const colors = theme.colors;
  const previewStyles = useMemo(
    () => ({
      root: [styles.preview, { backgroundColor: colors.surface0 }],
      sidebar: [styles.previewSidebar, { backgroundColor: colors.surfaceSidebar }],
      mutedLine: { backgroundColor: colors.foregroundMuted },
      strongLine: { backgroundColor: colors.foreground },
      bubble: [styles.previewBubble, { backgroundColor: colors.accent }],
    }),
    [colors],
  );
  return (
    <View style={previewStyles.root}>
      <View style={previewStyles.sidebar}>
        <View style={[styles.previewLine, styles.sidebarLineWide, previewStyles.mutedLine]} />
        <View style={[styles.previewLine, styles.sidebarLineNarrow, previewStyles.mutedLine]} />
        <View style={[styles.previewLine, styles.sidebarLineMedium, previewStyles.mutedLine]} />
      </View>
      <View style={styles.previewMain}>
        <View style={[styles.previewTitle, previewStyles.strongLine]} />
        <View style={[styles.previewLine, styles.mainLineWide, previewStyles.mutedLine]} />
        <View style={[styles.previewLine, styles.mainLineNarrow, previewStyles.mutedLine]} />
        <View style={previewStyles.bubble} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  modeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[3],
    padding: theme.spacing[4],
  },
  modeContent: {
    flexShrink: 1,
    flexGrow: 1,
    minWidth: 160,
  },
  groupSection: {
    padding: theme.spacing[4],
    gap: theme.spacing[3],
  },
  // Columns fill the row: each cell is a fixed fraction of it, and the half-gap padding on every
  // cell plus the negative margin here leaves exactly one gap between neighbors.
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    margin: -theme.spacing[3] / 2,
  },
  cell: {
    width: { xs: "50%", md: "25%" },
    padding: theme.spacing[3] / 2,
  },
  tile: {
    padding: theme.spacing[1],
    gap: theme.spacing[1],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[2],
    borderColor: "transparent",
  },
  tileHovered: {
    backgroundColor: theme.colors.surface2,
  },
  tileSelected: {
    borderColor: theme.colors.accent,
  },
  previewFrame: {
    borderRadius: theme.borderRadius.md,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  label: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    paddingHorizontal: theme.spacing[1],
  },
  preview: {
    width: "100%",
    aspectRatio: PREVIEW_ASPECT_RATIO,
    flexDirection: "row",
    overflow: "hidden",
  },
  previewSidebar: {
    width: 36,
    paddingHorizontal: 6,
    paddingVertical: 8,
    gap: 5,
  },
  previewMain: {
    flex: 1,
    padding: 8,
    gap: 5,
  },
  previewLine: {
    height: 4,
    borderRadius: 2,
    opacity: 0.6,
  },
  previewTitle: {
    width: "55%",
    height: 5,
    borderRadius: 2,
  },
  sidebarLineWide: { width: "100%" },
  sidebarLineNarrow: { width: "60%" },
  sidebarLineMedium: { width: "80%" },
  mainLineWide: { width: "90%" },
  mainLineNarrow: { width: "65%" },
  previewBubble: {
    marginTop: "auto",
    alignSelf: "flex-end",
    width: "45%",
    height: 10,
    borderRadius: 5,
  },
}));
