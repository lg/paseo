import { PressHighlight as Pressable } from "@/components/ui/press-highlight";
import { Fragment, useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text, View, type GestureResponderEvent } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AlarmClock, Clock, ExternalLink, GitBranch, Globe } from "lucide-react-native";
import {
  workspaceLabelKey,
  type WorkspaceLabelDefinition,
} from "@getpaseo/protocol/workspace-labels";
import type { HostBadgeModel } from "@/hosts/appearance";
import { HostBadge, HOST_BADGE_ICON_SIZE } from "@/hosts/host-badge";
import { useTimeAgo } from "@/hooks/use-time-ago";
import { WorkspaceLabelChip, WORKSPACE_LABEL_CHIP_INSET } from "@/workspace-labels/chip";
import type { WorkspaceSnoozeWake } from "@/workspace/snooze";
import type { PrHint } from "@/git/pr-hint";
import { getForgePresentation, normalizeForge } from "@/git/forge";
import { openExternalUrl } from "@/utils/open-external-url";
import type { Theme } from "@/styles/theme";
import type { SidebarSurfaceBackdrop } from "@/styles/surface-backdrop";
import { PullRequestStateIcon } from "@/git/pull-request-state-icon";
import {
  PluginWorkspaceRowBadgeItems,
  usePluginWorkspaceRowBadgeItems,
} from "@/plugins/workspace-row-badge-items";
import { CheckIndicator } from "./check-indicator";
import type { CheckSummary } from "./check-summary";
import {
  isMetaItemCapped,
  resolvePrTone,
  selectMetaRowItems,
  selectMetaRowTrailingItems,
  type MetaRowItem,
  type PrTone,
  type TrailingMetaRowItem,
} from "./meta-items";
import { workspaceServiceLabelKey, type WorkspaceServiceSummary } from "./service-summary";

export {
  selectWorkspaceServiceSummary,
  workspaceServiceLabelKey,
  type WorkspaceServiceSummary,
} from "./service-summary";

/**
 * One size for every glyph on the line. The items are peers — host, change request, CI,
 * running service — so a glyph that differs in size reads as a different rank. The host badge
 * owns the size because it is the one item that also appears off this line.
 */
const META_ICON_SIZE = HOST_BADGE_ICON_SIZE;

/** Widest a name gets, glyph included, when more of the line follows it. */
const META_ITEM_MAX_WIDTH = 120;

const ThemedAlarmClock = withUnistyles(AlarmClock);
const ThemedClock = withUnistyles(Clock);
const ThemedExternalLink = withUnistyles(ExternalLink);
const ThemedGitBranch = withUnistyles(GitBranch);
const ThemedGlobe = withUnistyles(Globe);

// Optical match: Lucide's AlarmClock draws an r=8 face inside a 24px viewBox (vs Clock's r=10),
// so matching the clock face diameters at 12px requires rendering AlarmClock at 15px (12 * 10/8).
// Both sit centered in a shared 14px slot so the bells stay unclipped, both clock faces share one
// vertical axis, and timestamps line up on the same text rail.
const ALARM_CLOCK_OPTICAL_SCALE = 10 / 8;
const LUCIDE_DEFAULT_STROKE_WIDTH = 2;
const CLOCK_SLOT_EXTRA = 2;

export function SidebarClockIcon({
  size,
  uniProps,
}: {
  size: number;
  uniProps: (theme: Theme) => { color: string };
}) {
  const slotSize = size + CLOCK_SLOT_EXTRA;
  return (
    <View style={[styles.clockSlot, { width: slotSize, height: slotSize }]}>
      <ThemedClock size={size} uniProps={uniProps} />
    </View>
  );
}

export function SidebarAlarmClockIcon({
  size,
  uniProps,
}: {
  size: number;
  uniProps: (theme: Theme) => { color: string };
}) {
  const slotSize = size + CLOCK_SLOT_EXTRA;
  const opticalSize = Math.round(size * ALARM_CLOCK_OPTICAL_SCALE);
  return (
    <View
      style={[
        styles.clockSlot,
        styles.opticalAlarmClockSlot,
        { width: slotSize, height: slotSize },
      ]}
    >
      <ThemedAlarmClock
        size={opticalSize}
        strokeWidth={(LUCIDE_DEFAULT_STROKE_WIDTH * size) / opticalSize}
        uniProps={uniProps}
      />
    </View>
  );
}

/** Stable identity so a row without labels doesn't re-select its items on every render. */
const EMPTY_LABELS: readonly WorkspaceLabelDefinition[] = [];

const foregroundMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const warningMapping = (theme: Theme) => ({ color: theme.colors.statusDotWarning });
const statusWarningMapping = (theme: Theme) => ({ color: theme.colors.statusWarning });
const dangerMapping = (theme: Theme) => ({ color: theme.colors.statusDanger });
const successMapping = (theme: Theme) => ({ color: theme.colors.statusSuccess });
const mergedMapping = (theme: Theme) => ({ color: theme.colors.statusMerged });

/**
 * The subtitle under a workspace title: which host it lives on, its change request, that
 * change request's CI, any running service, and the labels someone put on it. Everything the
 * row knows about a workspace that isn't its name.
 *
 * Items are peers separated by a dot rather than ranked by chrome. The host used to be a
 * tinted pill on the title line, which made it the loudest thing in a row whose subject is
 * the title; flattening it lets the line read as one piece of secondary text.
 *
 * Labels are the one exception, and a deliberate one. Everything else here reports state, and
 * state has its own colors — a label is a name a person chose, so it carries its own identity
 * color on a tint instead (see `WorkspaceLabelChip`). It sits last so the reported facts are
 * read first, and it stays the same height as the rest of the line.
 *
 * Plugin items follow everything the row knows itself. A plugin renders its slot as it likes:
 * the row adds no separator, since only the plugin knows whether it has anything to say.
 */
export function WorkspaceMetaRow({
  currentBranch,
  hostBadge,
  prHint,
  serviceSummary,
  labels = EMPTY_LABELS,
  scheduledHint = null,
  snoozeWake = null,
  workspace = null,
  backdrop,
}: {
  currentBranch: string | null;
  hostBadge: HostBadgeModel | null;
  prHint: PrHint | null;
  serviceSummary: WorkspaceServiceSummary | null;
  labels?: readonly WorkspaceLabelDefinition[];
  scheduledHint?: string | null;
  snoozeWake?: WorkspaceSnoozeWake | null;
  /** The real workspace behind the row; previews leave it out and get no plugin items. */
  workspace?: { serverId: string; workspaceId: string } | null;
  backdrop: SidebarSurfaceBackdrop;
}) {
  const { leading, trailing } = selectMetaRowItems({
    currentBranch,
    hasHostBadge: hostBadge !== null,
    prHint,
    serviceSummary,
    labels,
    scheduledHint,
    snoozeWake,
  });
  const pluginItems = usePluginWorkspaceRowBadgeItems(workspace?.serverId ?? null);
  const hasLeading = leading.length > 0 || (workspace !== null && pluginItems.length > 0);
  const hasTrailing = trailing.length > 0;

  if (!hasLeading && !hasTrailing) return null;

  const separatorStyle = [
    styles.separator,
    backdrop === "surfaceSidebarHover" && styles.separatorHovered,
    backdrop === "surfaceSidebarSelected" && styles.separatorSelected,
  ];

  return (
    <View style={styles.row}>
      {hasLeading ? (
        <View style={styles.leadingGroup}>
          {leading.map((item, index) => (
            <Fragment key={item.kind}>
              {index > 0 ? <Text style={separatorStyle}>·</Text> : null}
              <MetaItemNode
                item={item}
                hostBadge={hostBadge}
                leading={index === 0}
                capped={isMetaItemCapped(leading, index)}
                last={index === leading.length - 1}
              />
            </Fragment>
          ))}
          {workspace ? (
            <PluginWorkspaceRowBadgeItems
              targets={pluginItems}
              workspaceId={workspace.workspaceId}
            />
          ) : null}
        </View>
      ) : null}
      {hasTrailing ? <MetaTrailingGroup trailing={trailing} backdrop={backdrop} /> : null}
    </View>
  );
}

/**
 * Right-aligned PR badge and CI status, shared between live workspace rows and snoozed rows in
 * the Scheduled drawer so snoozing a PR workspace does not drop its PR icon or check status.
 */
export function WorkspaceMetaPrTrailing({
  prHint,
  backdrop,
}: {
  prHint: PrHint | null;
  backdrop: SidebarSurfaceBackdrop;
}) {
  const trailing = selectMetaRowTrailingItems(prHint);
  if (trailing.length === 0) return null;
  return <MetaTrailingGroup trailing={trailing} backdrop={backdrop} />;
}

function MetaTrailingGroup({
  trailing,
  backdrop,
}: {
  trailing: readonly TrailingMetaRowItem[];
  backdrop: SidebarSurfaceBackdrop;
}) {
  const separatorStyle = [
    styles.separator,
    backdrop === "surfaceSidebarHover" && styles.separatorHovered,
    backdrop === "surfaceSidebarSelected" && styles.separatorSelected,
  ];
  return (
    <View style={styles.trailingGroup}>
      {trailing.map((item, index) => (
        <Fragment key={item.kind}>
          {index > 0 ? <Text style={separatorStyle}>·</Text> : null}
          <MetaItemNode item={item} hostBadge={null} leading={false} capped={false} last={false} />
        </Fragment>
      ))}
    </View>
  );
}

function MetaItemNode({
  item,
  hostBadge,
  leading,
  capped,
  last,
}: {
  item: MetaRowItem;
  hostBadge: HostBadgeModel | null;
  /** First on the line, so this item's ink sets the rail the title above it already uses. */
  leading: boolean;
  /** Stops at `META_ITEM_MAX_WIDTH`, see `isMetaItemCapped`. */
  capped: boolean;
  /** Runs to the row's edge and gives up its space first, see `fill`. */
  last: boolean;
}): ReactNode {
  const fit = itemFit(capped, last);
  if (item.kind === "snoozeWake") {
    return <SnoozeWakeItem wake={item.wake} fit={fit} />;
  }
  if (item.kind === "schedule") {
    return <ScheduleItem label={item.label} fit={fit} />;
  }
  if (item.kind === "branch") {
    return <BranchItem name={item.name} fit={fit} />;
  }
  if (item.kind === "host") {
    // The badge gives way first everywhere else, see `flexShrink` in host-badge.tsx. Here it
    // leads the line, so the wrapper sets how it shrinks.
    return hostBadge ? (
      <View style={[styles.host, fit]}>
        <HostBadge badge={hostBadge} />
      </View>
    ) : null;
  }
  if (item.kind === "changeRequest") {
    return <PullRequestItem hint={item.hint} checks={item.checks} />;
  }
  if (item.kind === "labels") {
    return <LabelsItem labels={item.labels} leading={leading} fit={fit} />;
  }
  return <ServiceItem summary={item.summary} fit={fit} />;
}

/** How a shrinkable item sits on the line: stopped at a width, filling the rest, or neither. */
type ItemFit = typeof styles.capped | typeof styles.fill | null;

function itemFit(capped: boolean, last: boolean): ItemFit {
  if (capped) return styles.capped;
  if (last) return styles.fill;
  return null;
}

function SnoozeWakeItem({ wake, fit }: { wake: WorkspaceSnoozeWake; fit: ItemFit }) {
  const { t } = useTranslation();
  const timeAgo = useTimeAgo(wake.reason ? null : wake.wokeAt);
  let label: string;
  if (wake.reason) {
    label = wake.reason;
  } else if (timeAgo) {
    label = t("workspaceSnooze.wokeAt", { time: timeAgo });
  } else {
    label = t("workspaceSnooze.woke");
  }
  return (
    <View style={[styles.identityItem, fit]} testID="sidebar-workspace-snooze-wake">
      <View style={styles.identityIcon}>
        <SidebarAlarmClockIcon size={META_ICON_SIZE} uniProps={warningMapping} />
      </View>
      <Text style={styles.identityText} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function ScheduleItem({ label, fit }: { label: string; fit: ItemFit }) {
  return (
    <View style={[styles.identityItem, fit]} testID="sidebar-workspace-schedule-hint">
      <View style={styles.identityIcon}>
        <SidebarClockIcon size={META_ICON_SIZE} uniProps={warningMapping} />
      </View>
      <Text style={styles.identityText} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function BranchItem({ name, fit }: { name: string; fit: ItemFit }) {
  return (
    <View style={[styles.identityItem, fit]} testID="sidebar-workspace-branch">
      <View style={styles.identityIcon}>
        <ThemedGitBranch size={META_ICON_SIZE} uniProps={mutedMapping} />
      </View>
      <Text style={styles.identityText} numberOfLines={1}>
        {name}
      </Text>
    </View>
  );
}

/**
 * Every label on the workspace, in one run. The chips sit closer to each other than the line's
 * items do to each other, so several labels still read as one item rather than as new peers,
 * and they take no separator between them — each chip's ground already ends it.
 *
 * The run shrinks and clips, the way the host badge does. A `+N` counter would be a second
 * thing to read on a line that exists to be skimmed.
 *
 * A workspace whose only meta item is its labels puts a chip where every other row puts a glyph,
 * and a chip's ground is chrome — so it hangs left by its own padding and the label's first
 * letter lands on the rail the title above it uses. Mid-line the ground stays in the flow: there
 * is a separator to its left, and pulling the tint up against that dot buys nothing.
 */
function LabelsItem({
  labels,
  leading,
  fit,
}: {
  labels: readonly WorkspaceLabelDefinition[];
  leading: boolean;
  fit: ItemFit;
}) {
  return (
    <View style={[styles.labels, leading && styles.labelsLeading, fit]}>
      {labels.map((label) => (
        <WorkspaceLabelChip key={workspaceLabelKey(label.name)} label={label} />
      ))}
    </View>
  );
}

const PR_TONE_ICON_MAPPINGS: Record<PrTone, (theme: Theme) => { color: string }> = {
  success: successMapping,
  danger: dangerMapping,
  warning: statusWarningMapping,
  merged: mergedMapping,
  muted: mutedMapping,
};

/**
 * Combined change request number and status: the PR state glyph on the left, the number in the
 * status color, and a compact CI glyph on the right when checks are reported on an open PR.
 *
 * The only thing on the line that navigates, so it is the only thing that answers the
 * pointer: it brightens to full foreground and its leading icon becomes an external-link arrow,
 * saying where the click goes before you spend it.
 *
 * `onHoverIn`/`onHoverOut` with local state is safe here despite the usual rule in
 * docs/hover.md — the state never leaves this Pressable, and nothing pressable is nested
 * inside it, so there is no second hover state machine to fight. All glyphs keep the same
 * sizes on hover, so the swap cannot shift the target under the cursor.
 */
function PullRequestItem({ hint, checks }: { hint: PrHint; checks: CheckSummary | null }) {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const presentation = getForgePresentation(normalizeForge(hint.forge));
  const tone = resolvePrTone(hint, checks);

  const handlePress = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      void openExternalUrl(hint.url);
    },
    [hint.url],
  );
  const handlePressIn = useCallback((event: GestureResponderEvent) => event.stopPropagation(), []);
  const handleHoverIn = useCallback(() => setIsHovered(true), []);
  const handleHoverOut = useCallback(() => setIsHovered(false), []);

  const baseAccessibilityLabel = t("workspace.git.pr.accessibility.pullRequest", {
    number: hint.number,
    context: presentation.changeRequestContext,
  });
  let statusAccessibilityLabel: string | null = null;
  if (checks) {
    statusAccessibilityLabel = t(CHECK_STATE_ACCESSIBLE_KEYS[checks.state]);
  } else if (hint.state !== "open") {
    statusAccessibilityLabel = t(PR_STATE_LABEL_KEYS[hint.state]);
  }
  const accessibilityLabel = statusAccessibilityLabel
    ? `${baseAccessibilityLabel}, ${statusAccessibilityLabel}`
    : baseAccessibilityLabel;

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel}
      hitSlop={4}
      onPressIn={handlePressIn}
      onPress={handlePress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={pressableItemStyle}
    >
      {isHovered ? (
        <ThemedExternalLink size={META_ICON_SIZE} uniProps={foregroundMapping} />
      ) : (
        <PullRequestStateIcon
          state={hint.state}
          size={META_ICON_SIZE}
          colorMapping={PR_TONE_ICON_MAPPINGS[tone]}
        />
      )}
      <Text style={isHovered ? styles.prTextHovered : prTextStyle(tone)} numberOfLines={1}>
        {`${presentation.numberPrefix}${hint.number}`}
      </Text>
      {checks ? (
        <View style={styles.checkIconSlot} testID={`sidebar-workspace-checks-${checks.state}`}>
          <CheckIndicator
            summary={checks}
            size={META_ICON_SIZE}
            colorMapping={isHovered ? foregroundMapping : undefined}
          />
        </View>
      ) : null}
    </Pressable>
  );
}

const CHECK_STATE_ACCESSIBLE_KEYS = {
  passed: "workspace.git.pr.checksSummary.passedAccessible",
  failed: "workspace.git.pr.checksSummary.failedAccessible",
  running: "workspace.git.pr.checksSummary.runningAccessible",
} as const;

/**
 * A running service, named. It is the one item on the line whose text is arbitrary — everything
 * else is a number, a short word, or a host label the user already picked — so it is also the
 * only one allowed to shrink, and it truncates rather than pushing the line past the row.
 *
 * A failed health check turns the whole item danger, glyph and name together. Colouring only the
 * glyph would leave the name reading as fine, and the name is the part you look at.
 */
function ServiceItem({ summary, fit }: { summary: WorkspaceServiceSummary; fit: ItemFit }) {
  const { t } = useTranslation();
  const unhealthy = summary.health === "unhealthy";
  return (
    <View
      style={[styles.serviceItem, fit]}
      accessibilityLabel={t(workspaceServiceLabelKey(summary), { name: summary.name })}
      testID={unhealthy ? "workspace-service-unhealthy" : "workspace-service"}
    >
      <View style={styles.identityIcon}>
        <ThemedGlobe size={META_ICON_SIZE} uniProps={unhealthy ? dangerMapping : successMapping} />
      </View>
      <Text style={unhealthy ? styles.serviceNameUnhealthy : styles.serviceName} numberOfLines={1}>
        {summary.name}
      </Text>
    </View>
  );
}

const PR_STATE_LABEL_KEYS = {
  merged: "workspace.git.pr.states.merged",
  closed: "workspace.git.pr.states.closed",
} as const;

function pressableItemStyle({ pressed }: { pressed: boolean }) {
  return [styles.item, pressed && styles.itemPressed];
}

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
    minWidth: 0,
  },
  leadingGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    flex: 1,
    minWidth: 0,
  },
  trailingGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    flexShrink: 0,
    marginLeft: "auto",
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minWidth: 0,
    flexShrink: 0,
  },
  // Shrinks like the branch, once the last item has given up its space, see `fill`.
  host: {
    flexShrink: 1,
    minWidth: 0,
  },
  // A long name with more of the line after it stops here, see `isMetaItemCapped`.
  capped: {
    maxWidth: META_ITEM_MAX_WIDTH,
  },
  // The last item takes whatever the line has left. Flexbox squeezes every shrinkable item in
  // proportion, and even a fraction of a pixel cuts a name off with an ellipsis, so this factor is
  // large enough that an earlier item's share rounds to nothing until the last one is down to its
  // glyph.
  fill: {
    flexShrink: 100000,
    minWidth: META_ICON_SIZE,
  },
  identityItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minWidth: 0,
    flexShrink: 1,
  },
  identityIcon: {
    flexShrink: 0,
  },
  clockSlot: {
    alignItems: "center",
    justifyContent: "center",
  },
  opticalAlarmClockSlot: {
    // Optical: AlarmClock's face is centered at cy=13 (vs Clock's cy=12), so nudge up slightly.
    transform: [{ translateY: -0.5 }],
  },
  identityText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 1,
    minWidth: 0,
  },
  itemPressed: {
    opacity: 0.82,
  },
  separator: {
    color: theme.colors.foregroundExtraMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 0,
  },
  separatorHovered: { color: theme.colors.foregroundSidebarHover },
  separatorSelected: { color: theme.colors.foregroundSidebarSelected },
  // Tighter than the line's own gap so a run of chips reads as one item — see `LabelsItem`.
  // Shrinks at the same weight as the service name: both are arbitrary text somebody chose, so
  // a crowded line takes from the two of them in proportion rather than emptying one of them.
  // The host and the branch shrink at this weight too, after the last item, see `fill`.
  labels: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    minWidth: 0,
    flexShrink: 1,
  },
  labelsLeading: {
    marginLeft: -WORKSPACE_LABEL_CHIP_INSET,
  },
  // The one item that gives way when the line runs out of room — see `ServiceItem`.
  serviceItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minWidth: 0,
    flexShrink: 1,
  },
  serviceName: {
    color: theme.colors.statusSuccess,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 1,
    minWidth: 0,
  },
  serviceNameUnhealthy: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 1,
    minWidth: 0,
  },
  checkIconSlot: {
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  prTextHovered: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 0,
  },
  prTextSuccess: {
    color: theme.colors.statusSuccess,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 0,
  },
  prTextDanger: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 0,
  },
  prTextWarning: {
    color: theme.colors.statusWarning,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 0,
  },
  prTextMerged: {
    color: theme.colors.statusMerged,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 0,
  },
  prTextMuted: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: 14,
    flexShrink: 0,
  },
}));

// Read inside render, never into a module-scope table: touching `styles.x` at module load
// materializes the Unistyles proxy before the persisted theme has resolved, and the style
// freezes on whatever theme happened to be active first. See docs/unistyles.md.
function prTextStyle(tone: PrTone) {
  switch (tone) {
    case "success":
      return styles.prTextSuccess;
    case "danger":
      return styles.prTextDanger;
    case "warning":
      return styles.prTextWarning;
    case "merged":
      return styles.prTextMerged;
    case "muted":
      return styles.prTextMuted;
  }
}
