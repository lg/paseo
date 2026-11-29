import type { ComponentProps, ComponentType, ReactElement, ReactNode } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  Bot,
  CalendarClock,
  Clock,
  Folder,
  History,
  Hourglass,
  Repeat,
  Server,
} from "lucide-react-native";
import { useProviderIcon } from "@/components/provider-icons";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useTimeAgo } from "@/hooks/use-time-ago";
import type { AggregatedSchedule } from "@/schedules/aggregated-schedules";
import type { Theme } from "@/styles/theme";
import { formatCadence, resolveScheduleTitle } from "@/utils/schedule-format";

const HOVER_CARD_WIDTH = 260;
const INFO_ICON_SIZE = 12;

const ThemedBot = withUnistyles(Bot);
const ThemedCalendarClock = withUnistyles(CalendarClock);
const ThemedClock = withUnistyles(Clock);
const ThemedFolder = withUnistyles(Folder);
const ThemedHistory = withUnistyles(History);
const ThemedHourglass = withUnistyles(Hourglass);
const ThemedRepeat = withUnistyles(Repeat);
const ThemedServer = withUnistyles(Server);
const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

type InfoIcon = ComponentType<ComponentProps<typeof ThemedClock>>;

/**
 * Everything the old Schedules screen showed about a schedule, beside its sidebar row on hover:
 * target, cadence, next and last run, when it was made, its provider, limits and host. Like the
 * workspace hover card, it's desktop only.
 */
export function ScheduledHoverCard({
  schedule,
  targetLabel,
  showHost,
  disabled,
  children,
}: {
  schedule: AggregatedSchedule;
  targetLabel: string;
  showHost: boolean;
  /** Closes the card, e.g. while the row's menu is open. */
  disabled: boolean;
  children: ReactNode;
}): ReactNode {
  const isCompact = useIsCompactFormFactor();
  if (isCompact) return children;
  return (
    <HoverCard disabled={disabled}>
      <HoverCardTrigger>{children}</HoverCardTrigger>
      <HoverCardContent
        placement="right"
        testID={`sidebar-scheduled-hover-card-${schedule.serverId}:${schedule.id}`}
        style={styles.card}
      >
        <ScheduledHoverCardContent
          schedule={schedule}
          targetLabel={targetLabel}
          showHost={showHost}
        />
      </HoverCardContent>
    </HoverCard>
  );
}

function ScheduledHoverCardContent({
  schedule,
  targetLabel,
  showHost,
}: {
  schedule: AggregatedSchedule;
  targetLabel: string;
  showHost: boolean;
}): ReactElement {
  const lastRunAgo = useTimeAgo(schedule.lastRunAt ? new Date(schedule.lastRunAt) : null);
  const createdAgo = useTimeAgo(new Date(schedule.createdAt));
  const isHeartbeat = schedule.target.type === "agent";
  const limits = formatLimits(schedule);

  return (
    <>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{resolveScheduleTitle(schedule)}</Text>
      </View>
      <InfoRow icon={isHeartbeat ? ThemedBot : ThemedFolder} value={targetLabel} />
      <InfoRow icon={ThemedRepeat} value={formatCadence(schedule.cadence)} />
      <InfoRow
        icon={ThemedCalendarClock}
        value={
          schedule.status === "paused" ? "Paused" : `Next run ${formatFullDate(schedule.nextRunAt)}`
        }
      />
      <InfoRow
        icon={ThemedHistory}
        value={schedule.lastRunAt ? `Last run ${lastRunAgo}` : "Never run"}
      />
      <InfoRow icon={ThemedClock} value={`Created ${createdAgo}`} />
      {limits ? <InfoRow icon={ThemedHourglass} value={limits} /> : null}
      {schedule.target.type === "new-agent" ? (
        <ProviderRow
          serverId={schedule.serverId}
          provider={schedule.target.config.provider ?? null}
          model={schedule.target.config.model ?? null}
        />
      ) : null}
      {showHost ? <InfoRow icon={ThemedServer} value={schedule.serverName} /> : null}
    </>
  );
}

function InfoRow({ icon: Icon, value }: { icon: InfoIcon; value: string }) {
  return (
    <View style={styles.cardInfoRow}>
      <Icon size={INFO_ICON_SIZE} uniProps={foregroundMutedColorMapping} />
      <Text style={styles.cardInfoText} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

function formatScheduleProviderLabel(input: {
  provider: string | null;
  model: string | null;
  resolvedProvider: string | null;
  resolvedModel: string | null;
  resolvedThinking: string | null;
  resolvedMode: string | null;
}): string {
  if (input.provider) {
    return input.model ? `${input.provider} · ${input.model}` : input.provider;
  }
  const detail = [
    input.resolvedModel ?? input.resolvedProvider,
    input.resolvedThinking,
    input.resolvedMode,
  ]
    .filter(Boolean)
    .join(" · ");
  return detail ? `Default (${detail})` : "Default";
}

function ProviderRow({
  serverId,
  provider,
  model,
}: {
  serverId: string;
  provider: string | null;
  model: string | null;
}) {
  const { config } = useDaemonConfig(provider ? null : serverId);
  const defaultModel = config?.defaultModel;
  const resolvedProvider = provider ?? defaultModel?.provider ?? null;
  const resolvedModel = provider ? model : (defaultModel?.model ?? null);
  const resolvedThinking = provider ? null : (defaultModel?.thinkingOptionId ?? null);
  const resolvedMode = provider ? null : (defaultModel?.modeId ?? null);
  const Icon = useProviderIcon(resolvedProvider ?? "", serverId);
  const label = formatScheduleProviderLabel({
    provider,
    model,
    resolvedProvider,
    resolvedModel,
    resolvedThinking,
    resolvedMode,
  });
  return (
    <View style={styles.cardInfoRow}>
      {resolvedProvider ? (
        <Icon size={INFO_ICON_SIZE} color={styles.providerIcon.color} />
      ) : (
        <ThemedBot size={INFO_ICON_SIZE} uniProps={foregroundMutedColorMapping} />
      )}
      <Text style={styles.cardInfoText} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function formatFullDate(iso: string | null): string {
  if (!iso) return "not planned";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "not planned";
  return date.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatLimits(schedule: AggregatedSchedule): string | null {
  const parts: string[] = [];
  if (schedule.maxRuns !== null) {
    parts.push(schedule.maxRuns === 1 ? "Runs once" : `Up to ${schedule.maxRuns} runs`);
  }
  if (schedule.expiresAt) parts.push(`Ends ${formatFullDate(schedule.expiresAt)}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

// Matches the workspace hover card.
const styles = StyleSheet.create((theme) => ({
  card: {
    backgroundColor: theme.colors.surface1,
    borderWidth: 1,
    borderColor: theme.colors.borderAccent,
    borderRadius: theme.borderRadius.lg,
    paddingTop: theme.spacing[2],
    width: HOVER_CARD_WIDTH,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 8,
  },
  cardHeader: {
    paddingHorizontal: theme.spacing[3],
    paddingBottom: theme.spacing[2],
  },
  cardTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  cardInfoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[3],
    paddingBottom: theme.spacing[2],
  },
  cardInfoText: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
  },
  // Static color holder for the dynamic provider icon.
  providerIcon: {
    color: theme.colors.foregroundMuted,
  },
}));
