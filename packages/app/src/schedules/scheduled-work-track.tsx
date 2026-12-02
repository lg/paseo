import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Clock } from "lucide-react-native";
import { ComposerTrackPill, ComposerTrackRow } from "@/composer/tracks";
import { Button } from "@/components/ui/button";
import { useScheduleMutations } from "@/hooks/use-schedule-mutations";
import type { AggregatedSchedule } from "@/hooks/use-schedules";
import { useTimeAgo } from "@/hooks/use-time-ago";
import { confirmScheduleDelete } from "@/schedules/confirm-schedule-delete";
import { formatScheduledRunTime } from "@/schedules/sidebar-scheduled";
import { useScheduleFormStore } from "@/stores/schedule-form-store";
import type { Theme } from "@/styles/theme";
import { subscribeToRelativeTimeTick } from "@/utils/relative-time-ticker";
import {
  formatCadence,
  formatScheduleRunSummary,
  resolveScheduleTitle,
} from "@/utils/schedule-format";

const ThemedClock = withUnistyles(Clock);
const mutedIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const pillClockIcon = <ThemedClock size={12} uniProps={mutedIconMapping} />;

function useMinuteNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => subscribeToRelativeTimeTick("minute", () => setNow(new Date())), []);
  return now;
}

function formatExpiry(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export const ScheduledWorkTrack = memo(function ScheduledWorkTrack({
  serverId,
  heartbeats,
}: {
  serverId: string;
  heartbeats: readonly AggregatedSchedule[];
}) {
  const { t } = useTranslation();
  const now = useMinuteNow();
  const openEdit = useScheduleFormStore((state) => state.openEdit);

  const primary = heartbeats[0] ?? null;
  const anyRunning = heartbeats.some((schedule) => schedule.running === true);

  const pillText = useMemo(() => {
    if (!primary) return "";
    if (anyRunning) return t("message.scheduledWork.pillChecking");
    const active = heartbeats.find((schedule) => schedule.status === "active") ?? null;
    if (!active) return t("message.scheduledWork.pillPaused");
    const nextTime = formatScheduledRunTime(active.nextRunAt, now);
    if (heartbeats.length === 1) {
      return nextTime
        ? t("message.scheduledWork.pillOneWithTime", { time: nextTime })
        : t("message.scheduledWork.pillOne");
    }
    return nextTime
      ? t("message.scheduledWork.pillManyWithTime", { count: heartbeats.length, time: nextTime })
      : t("message.scheduledWork.pillMany", { count: heartbeats.length });
  }, [anyRunning, heartbeats, now, primary, t]);

  if (heartbeats.length === 0) return null;

  return (
    <ComposerTrackPill
      testID="scheduled-work"
      panelTitle={
        heartbeats.length === 1
          ? t("message.scheduledWork.title")
          : t("message.scheduledWork.titleMany")
      }
      segments={[
        {
          bucket: anyRunning ? "running" : null,
          icon: anyRunning ? undefined : pillClockIcon,
          text: pillText,
        },
      ]}
    >
      {heartbeats.map((schedule) => (
        <ScheduledWorkRow
          key={schedule.id}
          serverId={serverId}
          schedule={schedule}
          showCustomTitle={heartbeats.length > 1}
          now={now}
          onEdit={openEdit}
        />
      ))}
    </ComposerTrackPill>
  );
});

type PendingAction = "run" | "toggle" | "delete" | null;

const ScheduledWorkRow = memo(function ScheduledWorkRow({
  serverId,
  schedule,
  showCustomTitle,
  now,
  onEdit,
}: {
  serverId: string;
  schedule: AggregatedSchedule;
  showCustomTitle: boolean;
  now: Date;
  onEdit: (schedule: AggregatedSchedule) => void;
}) {
  const { t } = useTranslation();
  const mutations = useScheduleMutations({ serverId });
  const [pending, setPending] = useState<PendingAction>(null);
  const lastRunAgo = useTimeAgo(schedule.lastRunAt ? new Date(schedule.lastRunAt) : null);

  const runAction = useCallback(
    (key: Exclude<PendingAction, null>, action: () => Promise<void>) => {
      setPending(key);
      void action()
        .catch(() => undefined)
        .finally(() => setPending(null));
    },
    [],
  );

  const paused = schedule.status === "paused";
  const handleRunNow = useCallback(
    () => runAction("run", () => mutations.runScheduleNow(schedule.id)),
    [mutations, runAction, schedule.id],
  );
  const handleToggle = useCallback(
    () =>
      runAction("toggle", () =>
        paused ? mutations.resumeSchedule(schedule.id) : mutations.pauseSchedule(schedule.id),
      ),
    [mutations, paused, runAction, schedule.id],
  );
  const handleEdit = useCallback(() => onEdit(schedule), [onEdit, schedule]);
  const handleCancel = useCallback(
    () =>
      runAction("delete", async () => {
        if (await confirmScheduleDelete(schedule)) {
          await mutations.deleteSchedule(schedule.id);
        }
      }),
    [mutations, runAction, schedule],
  );

  const title = showCustomTitle ? resolveScheduleTitle(schedule) : t("message.scheduledWork.title");
  const cadence = formatCadence(schedule.cadence, {
    oneTime: schedule.maxRuns === 1,
    referenceDate: schedule.nextRunAt,
  });
  const expiresLabel = formatExpiry(schedule.expiresAt);
  let nextLabel: string;
  if (schedule.running) {
    nextLabel = t("message.scheduledWork.pillChecking");
  } else if (paused) {
    nextLabel = t("message.scheduledWork.paused");
  } else {
    nextLabel = formatScheduledRunTime(schedule.nextRunAt, now);
  }

  const cadenceLine = expiresLabel
    ? `${cadence} · ${t("message.scheduledWork.endsAt", { time: expiresLabel })}`
    : cadence;
  const lastCheckBase = schedule.lastRunAt
    ? t("message.scheduledWork.lastCheck", { time: lastRunAgo })
    : t("message.scheduledWork.neverRun");
  const lastCheckSummary = formatScheduleRunSummary(schedule.lastRunSummary);

  return (
    <ComposerTrackRow>
      <View style={styles.row}>
        <View style={styles.headerLine}>
          <Text style={styles.title} numberOfLines={2}>
            {title}
          </Text>
          {nextLabel ? (
            <Text style={styles.nextTime} numberOfLines={1}>
              {paused || schedule.running
                ? nextLabel
                : t("message.scheduledWork.nextRun", { time: nextLabel })}
            </Text>
          ) : null}
        </View>
        <Text style={styles.facts} numberOfLines={2}>
          {cadenceLine}
        </Text>
        <View style={styles.lastCheckGroup}>
          <Text style={styles.facts} numberOfLines={1}>
            {lastCheckBase}
          </Text>
          {lastCheckSummary ? (
            <Text style={styles.lastCheckSummary} numberOfLines={2}>
              {lastCheckSummary}
            </Text>
          ) : null}
        </View>
        <View style={styles.actions}>
          <Button
            variant="outline"
            size="sm"
            disabled={pending !== null || schedule.running === true}
            onPress={handleRunNow}
            testID={`scheduled-work-run-${schedule.id}`}
          >
            {t("message.scheduledWork.runNow")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={pending !== null}
            onPress={handleEdit}
            testID={`scheduled-work-edit-${schedule.id}`}
          >
            {t("message.scheduledWork.edit")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={pending !== null}
            onPress={handleToggle}
            testID={`scheduled-work-toggle-${schedule.id}`}
          >
            {paused ? t("message.scheduledWork.resume") : t("message.scheduledWork.pause")}
          </Button>
          <View style={styles.spacer} />
          <Button
            variant="ghost"
            size="sm"
            disabled={pending !== null}
            onPress={handleCancel}
            textStyle={styles.cancelText}
            testID={`scheduled-work-cancel-${schedule.id}`}
          >
            {pending === "delete"
              ? t("message.scheduledWork.canceling")
              : t("message.scheduledWork.cancel")}
          </Button>
        </View>
      </View>
    </ComposerTrackRow>
  );
});

const styles = StyleSheet.create((theme) => ({
  row: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minWidth: 0,
    gap: theme.spacing[1],
    paddingVertical: theme.spacing[1],
  },
  headerLine: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  title: {
    flex: 1,
    minWidth: 0,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  nextTime: {
    flexShrink: 0,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  facts: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  lastCheckGroup: {
    gap: 2,
  },
  lastCheckSummary: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundExtraMuted,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    marginTop: theme.spacing[1.5],
  },
  spacer: {
    flex: 1,
  },
  cancelText: {
    color: theme.colors.destructive,
  },
}));
