import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AlarmClock, CalendarClock, Moon, Sun, Sunrise } from "lucide-react-native";
import { MenuItem, MenuSubTrigger, type MenuPageDefinition } from "@/components/ui/menu";
import { formatScheduledRunTime } from "@/schedules/sidebar-scheduled";
import type { Theme } from "@/styles/theme";
import { buildSnoozePresets, type SnoozePreset, type SnoozePresetKey } from "@/workspace/snooze";

export const WORKSPACE_SNOOZE_PAGE_ID = "workspace-snooze";

const NO_PAGES: readonly MenuPageDefinition[] = [];
const ThemedAlarmClock = withUnistyles(AlarmClock);
const ThemedSun = withUnistyles(Sun);
const ThemedMoon = withUnistyles(Moon);
const ThemedSunrise = withUnistyles(Sunrise);
const ThemedCalendarClock = withUnistyles(CalendarClock);
const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const PRESET_ICONS: Record<SnoozePresetKey, ReactElement> = {
  inOneHour: <ThemedAlarmClock size={14} uniProps={mutedColorMapping} />,
  thisEvening: <ThemedSun size={14} uniProps={mutedColorMapping} />,
  tonight: <ThemedMoon size={14} uniProps={mutedColorMapping} />,
  tomorrow: <ThemedSunrise size={14} uniProps={mutedColorMapping} />,
  nextWeek: <ThemedCalendarClock size={14} uniProps={mutedColorMapping} />,
};

const PRESET_LABEL_KEYS = {
  inOneHour: "workspaceSnooze.presets.inOneHour",
  thisEvening: "workspaceSnooze.presets.thisEvening",
  tonight: "workspaceSnooze.presets.tonight",
  tomorrow: "workspaceSnooze.presets.tomorrow",
  nextWeek: "workspaceSnooze.presets.nextWeek",
} as const satisfies Record<SnoozePresetKey, string>;

const snoozeLeadingIcon = <ThemedAlarmClock size={14} uniProps={mutedColorMapping} />;

/** The page `SnoozeMenuSubTrigger` opens: the snooze times. Empty when there is nothing to snooze. */
export function useWorkspaceSnoozeMenuPages(
  onSnooze: ((until: Date) => void) | undefined,
): readonly MenuPageDefinition[] {
  const { t } = useTranslation();
  return useMemo(() => {
    if (!onSnooze) return NO_PAGES;
    return [
      {
        id: WORKSPACE_SNOOZE_PAGE_ID,
        title: t("workspaceSnooze.title"),
        content: <SnoozePresetRows onSnooze={onSnooze} />,
      },
    ];
  }, [onSnooze, t]);
}

export function SnoozeMenuSubTrigger({ label, testID }: { label: string; testID: string }) {
  return (
    <MenuSubTrigger id={WORKSPACE_SNOOZE_PAGE_ID} leading={snoozeLeadingIcon} testID={testID}>
      {label}
    </MenuSubTrigger>
  );
}

/** Times are worked out when the page opens, so "in 1 hour" means an hour from then. */
function SnoozePresetRows({ onSnooze }: { onSnooze: (until: Date) => void }) {
  const [now] = useState(() => new Date());
  const presets = useMemo(() => buildSnoozePresets(now), [now]);
  return (
    <>
      {presets.map((preset) => (
        <SnoozePresetRow key={preset.key} preset={preset} now={now} onSnooze={onSnooze} />
      ))}
    </>
  );
}

function SnoozePresetRow({
  preset,
  now,
  onSnooze,
}: {
  preset: SnoozePreset;
  now: Date;
  onSnooze: (until: Date) => void;
}) {
  const { t } = useTranslation();
  const handleSelect = useCallback(() => onSnooze(preset.until), [onSnooze, preset.until]);
  const trailing = useMemo(
    () => (
      <Text style={styles.time}>{formatScheduledRunTime(preset.until.toISOString(), now)}</Text>
    ),
    [now, preset.until],
  );
  return (
    <MenuItem
      leading={PRESET_ICONS[preset.key]}
      trailing={trailing}
      onSelect={handleSelect}
      testID={`workspace-snooze-preset-${preset.key}`}
    >
      {t(PRESET_LABEL_KEYS[preset.key])}
    </MenuItem>
  );
}

const styles = StyleSheet.create((theme) => ({
  time: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
