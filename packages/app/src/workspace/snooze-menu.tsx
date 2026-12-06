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
import type { AggregatedSchedule } from "@/hooks/use-schedules";
import { useHostFeature } from "@/runtime/host-features";
import { formatScheduledRunTime } from "@/schedules/sidebar-scheduled";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import {
  buildWorkspaceSnoozeOptions,
  canSnoozeWorkspace,
  isPendingChangeRequestWorkspaceSnooze,
  isPendingScheduleWorkspaceSnooze,
  type SnoozePresetKey,
  type WorkspaceSnoozeChoice,
  type WorkspaceSnoozeOption,
} from "@/workspace/snooze";

export const WORKSPACE_SNOOZE_PAGE_ID = "workspace-snooze";

export interface WorkspaceSnoozeMenuWorkspace {
  serverId: string;
  pinnedAt?: string | null;
  statusBucket: WorkspaceDescriptor["status"];
  prHint?: {
    state: string;
    url: string;
    number: number;
    forge: string;
  } | null;
  changeRequestSnooze?: WorkspaceDescriptor["changeRequestSnooze"];
  scheduleSnooze?: WorkspaceDescriptor["scheduleSnooze"];
}

export interface WorkspaceSnoozeMenu {
  /** Builds the complete, ordered snooze option list at the moment the menu opens. */
  buildOptions: (now: Date) => WorkspaceSnoozeOption[];
  /** Dispatches the chosen snooze option. */
  onSelect: (choice: WorkspaceSnoozeChoice) => void;
  /** Whether "Until scheduled update" is available (used by one-click hover snooze). */
  canSnoozeUntilScheduledUpdate: boolean;
}

export interface UseWorkspaceSnoozeMenuInput {
  workspace: WorkspaceSnoozeMenuWorkspace;
  heartbeats: readonly AggregatedSchedule[];
  /**
   * "default" enforces standard workspace snooze eligibility (`canSnoozeWorkspace`).
   * "alreadySnoozed" allows changing the snooze target of a workspace already in Scheduled.
   */
  eligibility?: "default" | "alreadySnoozed";
  onSnooze: (choice: WorkspaceSnoozeChoice) => void;
}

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

/**
 * Resolves the snooze menu model for a workspace from one centralized place. Returns null when
 * the workspace cannot be snoozed; otherwise every menu surface renders the exact same options.
 */
export function useWorkspaceSnoozeMenu({
  workspace,
  heartbeats,
  eligibility = "default",
  onSnooze,
}: UseWorkspaceSnoozeMenuInput): WorkspaceSnoozeMenu | null {
  const supportsSnooze = useHostFeature(workspace.serverId, "workspaceSnooze");
  const supportsSnoozeChangeRequest = useHostFeature(
    workspace.serverId,
    "workspaceSnoozeChangeRequest",
  );
  const supportsSnoozeSchedule = useHostFeature(workspace.serverId, "workspaceSnoozeSchedule");

  const canSnooze =
    eligibility === "alreadySnoozed"
      ? supportsSnooze
      : canSnoozeWorkspace({
          supportsSnooze,
          pinnedAt: workspace.pinnedAt,
          statusBucket: workspace.statusBucket,
        });

  const hasActiveScheduledTask = heartbeats.some((schedule) => schedule.status === "active");
  const isWaitingOnSchedule = isPendingScheduleWorkspaceSnooze(workspace.scheduleSnooze);
  const isWaitingOnChangeRequest = isPendingChangeRequestWorkspaceSnooze(
    workspace.changeRequestSnooze,
  );
  const canSnoozeUntilScheduledUpdate = Boolean(
    canSnooze && supportsSnoozeSchedule && hasActiveScheduledTask && !isWaitingOnSchedule,
  );
  const prHint = workspace.prHint ?? null;

  return useMemo<WorkspaceSnoozeMenu | null>(() => {
    if (!canSnooze) return null;
    return {
      buildOptions: (now) =>
        buildWorkspaceSnoozeOptions({
          now,
          supportsSnoozeSchedule,
          supportsSnoozeChangeRequest,
          hasActiveScheduledTask,
          isWaitingOnSchedule,
          isWaitingOnChangeRequest,
          prHint,
        }),
      onSelect: onSnooze,
      canSnoozeUntilScheduledUpdate,
    };
  }, [
    canSnooze,
    canSnoozeUntilScheduledUpdate,
    hasActiveScheduledTask,
    isWaitingOnChangeRequest,
    isWaitingOnSchedule,
    onSnooze,
    prHint,
    supportsSnoozeChangeRequest,
    supportsSnoozeSchedule,
  ]);
}

/** The page `SnoozeMenuSubTrigger` opens, rendered from the centralized `WorkspaceSnoozeMenu`. */
export function useWorkspaceSnoozeMenuPages(
  snoozeMenu: WorkspaceSnoozeMenu | null | undefined,
): readonly MenuPageDefinition[] {
  const { t } = useTranslation();
  return useMemo(() => {
    if (!snoozeMenu) return NO_PAGES;
    return [
      {
        id: WORKSPACE_SNOOZE_PAGE_ID,
        title: t("workspaceSnooze.title"),
        content: <SnoozeOptionRows snoozeMenu={snoozeMenu} />,
      },
    ];
  }, [snoozeMenu, t]);
}

export function SnoozeMenuSubTrigger({ label, testID }: { label: string; testID: string }) {
  return (
    <MenuSubTrigger id={WORKSPACE_SNOOZE_PAGE_ID} leading={snoozeLeadingIcon} testID={testID}>
      {label}
    </MenuSubTrigger>
  );
}

/** Options are worked out when the page opens, so "in 1 hour" means an hour from then. */
function SnoozeOptionRows({ snoozeMenu }: { snoozeMenu: WorkspaceSnoozeMenu }) {
  const [now] = useState(() => new Date());
  const options = useMemo(() => snoozeMenu.buildOptions(now), [now, snoozeMenu]);
  const dynamicOptions = options.filter((option) => option.kind !== "preset");
  const presetOptions = options.filter((option) => option.kind === "preset");
  return (
    <>
      {dynamicOptions.map((option) => (
        <SnoozeOptionRow
          key={option.key}
          option={option}
          now={now}
          onSelect={snoozeMenu.onSelect}
        />
      ))}
      {dynamicOptions.length > 0 && presetOptions.length > 0 ? <MenuSeparator /> : null}
      {presetOptions.map((option) => (
        <SnoozeOptionRow
          key={option.key}
          option={option}
          now={now}
          onSelect={snoozeMenu.onSelect}
        />
      ))}
    </>
  );
}

function SnoozeOptionRow({
  option,
  now,
  onSelect,
}: {
  option: WorkspaceSnoozeOption;
  now: Date;
  onSelect: (choice: WorkspaceSnoozeChoice) => void;
}) {
  switch (option.kind) {
    case "schedule":
      return <SnoozeScheduleRow option={option} onSelect={onSelect} />;
    case "changeRequest":
      return <SnoozeChangeRequestRow option={option} onSelect={onSelect} />;
    case "preset":
      return <SnoozePresetRow option={option} now={now} onSelect={onSelect} />;
  }
}

function SnoozeScheduleRow({
  option,
  onSelect,
}: {
  option: Extract<WorkspaceSnoozeOption, { kind: "schedule" }>;
  onSelect: (choice: WorkspaceSnoozeChoice) => void;
}) {
  const { t } = useTranslation();
  const handleSelect = useCallback(() => onSelect(option.choice), [onSelect, option.choice]);
  return (
    <MenuItem
      leading={snoozeLeadingIcon}
      onSelect={handleSelect}
      testID="workspace-snooze-until-scheduled-update"
    >
      {t("workspaceSnooze.untilScheduledUpdate")}
    </MenuItem>
  );
}

function SnoozeChangeRequestRow({
  option,
  onSelect,
}: {
  option: Extract<WorkspaceSnoozeOption, { kind: "changeRequest" }>;
  onSelect: (choice: WorkspaceSnoozeChoice) => void;
}) {
  const { t } = useTranslation();
  const { changeRequest } = option;
  const presentation = getForgePresentation(normalizeForge(changeRequest.forge));
  const handleSelect = useCallback(() => onSelect(option.choice), [onSelect, option.choice]);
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
  option,
  now,
  onSelect,
}: {
  option: Extract<WorkspaceSnoozeOption, { kind: "preset" }>;
  now: Date;
  onSelect: (choice: WorkspaceSnoozeChoice) => void;
}) {
  const { t } = useTranslation();
  const handleSelect = useCallback(() => onSelect(option.choice), [onSelect, option.choice]);
  const trailing = useMemo(
    () => (
      <Text style={styles.time}>{formatScheduledRunTime(option.until.toISOString(), now)}</Text>
    ),
    [now, option.until],
  );
  return (
    <MenuItem
      leading={PRESET_ICONS[option.key]}
      trailing={trailing}
      onSelect={handleSelect}
      testID={`workspace-snooze-preset-${option.key}`}
    >
      {t(PRESET_LABEL_KEYS[option.key])}
    </MenuItem>
  );
}

const styles = StyleSheet.create((theme) => ({
  time: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
