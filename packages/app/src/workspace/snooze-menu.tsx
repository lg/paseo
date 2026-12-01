import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AlarmClock, CalendarClock, GitPullRequest, Moon, Sun, Sunrise } from "lucide-react-native";
import {
  MenuItem,
  MenuSeparator,
  MenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/menu";
import { getForgePresentation, normalizeForge } from "@/git/forge";
import { formatScheduledRunTime } from "@/schedules/sidebar-scheduled";
import type { Theme } from "@/styles/theme";
import {
  buildSnoozePresets,
  type SnoozePreset,
  type SnoozePresetKey,
  type WorkspaceSnoozeChangeRequestOption,
  type WorkspaceSnoozeChoice,
} from "@/workspace/snooze";

export const WORKSPACE_SNOOZE_PAGE_ID = "workspace-snooze";

const NO_PAGES: readonly MenuPageDefinition[] = [];
const ThemedAlarmClock = withUnistyles(AlarmClock);
const ThemedSun = withUnistyles(Sun);
const ThemedMoon = withUnistyles(Moon);
const ThemedSunrise = withUnistyles(Sunrise);
const ThemedCalendarClock = withUnistyles(CalendarClock);
const ThemedGitPullRequest = withUnistyles(GitPullRequest);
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
const prLeadingIcon = <ThemedGitPullRequest size={14} uniProps={mutedColorMapping} />;

/** The page `SnoozeMenuSubTrigger` opens: scheduled update (when active), PR updates (when open) and snooze times. */
export function useWorkspaceSnoozeMenuPages(
  onSnooze: ((choice: WorkspaceSnoozeChoice) => void) | undefined,
  changeRequest?: WorkspaceSnoozeChangeRequestOption | null,
  hasScheduledTask?: boolean,
): readonly MenuPageDefinition[] {
  const { t } = useTranslation();
  return useMemo(() => {
    if (!onSnooze) return NO_PAGES;
    return [
      {
        id: WORKSPACE_SNOOZE_PAGE_ID,
        title: t("workspaceSnooze.title"),
        content: (
          <SnoozePresetRows
            onSnooze={onSnooze}
            changeRequest={changeRequest ?? null}
            hasScheduledTask={Boolean(hasScheduledTask)}
          />
        ),
      },
    ];
  }, [changeRequest, hasScheduledTask, onSnooze, t]);
}

export function SnoozeMenuSubTrigger({ label, testID }: { label: string; testID: string }) {
  return (
    <MenuSubTrigger id={WORKSPACE_SNOOZE_PAGE_ID} leading={snoozeLeadingIcon} testID={testID}>
      {label}
    </MenuSubTrigger>
  );
}

/** Times are worked out when the page opens, so "in 1 hour" means an hour from then. */
function SnoozePresetRows({
  onSnooze,
  changeRequest,
  hasScheduledTask,
}: {
  onSnooze: (choice: WorkspaceSnoozeChoice) => void;
  changeRequest: WorkspaceSnoozeChangeRequestOption | null;
  hasScheduledTask: boolean;
}) {
  const { t } = useTranslation();
  const [now] = useState(() => new Date());
  const presets = useMemo(() => buildSnoozePresets(now), [now]);
  const handleUntilWake = useCallback(() => onSnooze({ untilWake: true }), [onSnooze]);
  const hasDynamicOptions = hasScheduledTask || Boolean(changeRequest);
  return (
    <>
      {hasScheduledTask ? (
        <MenuItem
          leading={snoozeLeadingIcon}
          onSelect={handleUntilWake}
          testID="workspace-snooze-until-scheduled-update"
        >
          {t("workspaceSnooze.untilScheduledUpdate")}
        </MenuItem>
      ) : null}
      {changeRequest ? (
        <SnoozeChangeRequestRow changeRequest={changeRequest} onSnooze={onSnooze} />
      ) : null}
      {hasDynamicOptions ? <MenuSeparator /> : null}
      {presets.map((preset) => (
        <SnoozePresetRow key={preset.key} preset={preset} now={now} onSnooze={onSnooze} />
      ))}
    </>
  );
}

function SnoozeChangeRequestRow({
  changeRequest,
  onSnooze,
}: {
  changeRequest: WorkspaceSnoozeChangeRequestOption;
  onSnooze: (choice: WorkspaceSnoozeChoice) => void;
}) {
  const { t } = useTranslation();
  const presentation = getForgePresentation(normalizeForge(changeRequest.forge));
  const handleSelect = useCallback(
    () => onSnooze({ changeRequestUrl: changeRequest.url }),
    [changeRequest.url, onSnooze],
  );
  const trailing = useMemo(
    () => (
      <Text style={styles.time}>
        {presentation.numberPrefix}
        {changeRequest.number}
      </Text>
    ),
    [changeRequest.number, presentation.numberPrefix],
  );
  return (
    <MenuItem
      leading={prLeadingIcon}
      trailing={trailing}
      onSelect={handleSelect}
      testID="workspace-snooze-until-pr-update"
    >
      {t("workspaceSnooze.untilPrUpdates", { context: presentation.changeRequestContext })}
    </MenuItem>
  );
}

function SnoozePresetRow({
  preset,
  now,
  onSnooze,
}: {
  preset: SnoozePreset;
  now: Date;
  onSnooze: (choice: WorkspaceSnoozeChoice) => void;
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
