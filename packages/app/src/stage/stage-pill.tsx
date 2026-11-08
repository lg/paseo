import { Fragment, useEffect } from "react";
import { ActivityIndicator, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Clock, GitBranch } from "lucide-react-native";
import type { StageBuild } from "@getpaseo/protocol/messages";
import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { getIsElectron } from "@/constants/platform";
import { shouldUseDesktopDaemon } from "@/desktop/daemon/desktop-daemon";
import { useLocalDaemonServerId } from "@/hooks/use-is-local-daemon";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { formatTimeAgo } from "@/utils/time";
import { STAGE_BUILD } from "./stage-build";
import {
  findWorkspaceNameOnBranch,
  HEAD,
  resolveStagePillSections,
  UNKNOWN,
} from "./stage-pill-sections";
import { resumeStageSwitch, switchToHead, useStageSwitchStore } from "./stage-switch";

// The desktop app's own daemon. `build` stays undefined, shown as unknown, until the daemon
// connects, and for good when it was built before the pill. The phone and the web have no daemon
// side.
function useLocalDaemonStage(): { build: StageBuild | undefined; connected: boolean } | undefined {
  const localServerId = useLocalDaemonServerId();
  const connected = useSessionStore((state) =>
    localServerId ? Boolean(state.sessions[localServerId]?.serverInfo) : false,
  );
  const build = useSessionStore((state) =>
    localServerId ? state.sessions[localServerId]?.serverInfo?.stage : undefined,
  );
  if (!shouldUseDesktopDaemon()) return undefined;
  return { build, connected };
}

// Which branches this window's bundle and this Mac's daemon were staged from. Hovering it lists
// each side's workspace, branch and when it was staged.
export function StagePill({ style }: { style?: StyleProp<ViewStyle> }) {
  const daemon = useLocalDaemonStage();
  const switching = useStageSwitchStore((state) => state.running);
  useEffect(() => {
    void resumeStageSwitch();
  }, []);
  const sections = resolveStagePillSections({
    frontend: STAGE_BUILD.label,
    backend: daemon
      ? { label: daemon.build ? daemon.build.label : undefined, pending: !daemon.connected }
      : undefined,
  });
  if (!sections) return null;
  return (
    <View style={[styles.slot, style]}>
      <HoverCard>
        <HoverCardTrigger
          focusable
          accessibilityLabel={`Staged: ${sections.join(", ")}`}
          style={styles.trigger}
        >
          <View style={styles.pill} testID="stage-pill">
            {switching ? (
              <ThemedActivityIndicator size={10} uniProps={accentForegroundColor} />
            ) : null}
            {sections.map((section, index) => (
              <Fragment key={section}>
                {index > 0 ? <View style={styles.divider} /> : null}
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={section === HEAD || section === UNKNOWN ? styles.fixedText : styles.text}
                >
                  {section}
                </Text>
              </Fragment>
            ))}
          </View>
        </HoverCardTrigger>
        <HoverCardContent
          placement="bottom"
          alignment="start"
          testID="stage-pill-card"
          style={styles.card}
        >
          <StageBuildDetails title="Window" build={STAGE_BUILD} />
          {daemon ? (
            <>
              <View style={styles.separator} />
              <StageBuildDetails
                title="Daemon"
                build={daemon.build}
                unknownText={
                  daemon.connected
                    ? "Built before the stage pill. Restart it to see its build."
                    : "Not connected yet."
                }
              />
            </>
          ) : null}
          {getIsElectron() ? <StageSwitchAction /> : null}
        </HoverCardContent>
      </HoverCard>
    </View>
  );
}

const ThemedGitBranch = withUnistyles(GitBranch);
const ThemedClock = withUnistyles(Clock);
const ThemedActivityIndicator = withUnistyles(ActivityIndicator);
const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const accentForegroundColor = (theme: Theme) => ({ color: theme.colors.accentForeground });

function handleSwitchPress() {
  void switchToHead();
}

// Builds origin/lg for this Mac and the iPhone, then reloads the window.
function StageSwitchAction() {
  const running = useStageSwitchStore((state) => state.running);
  const error = useStageSwitchStore((state) => state.error);
  return (
    <>
      <View style={styles.separator} />
      <View style={styles.section}>
        <Button
          size="sm"
          loading={running}
          onPress={handleSwitchPress}
          testID="stage-switch-button"
        >
          {running ? "Switching to origin/lg" : "Switch to origin/lg"}
        </Button>
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </View>
    </>
  );
}

// The workspace on a staged branch, looked up while the card is open so a rename shows.
function useWorkspaceNameOnBranch(branch: string | null): string | null {
  return useSessionStore((state) => {
    if (!branch) return null;
    for (const session of Object.values(state.sessions)) {
      const name = findWorkspaceNameOnBranch(session.workspaces.values(), branch);
      if (name) return name;
    }
    return null;
  });
}

function StageBuildDetails({
  title,
  build,
  unknownText,
}: {
  title: string;
  build: StageBuild | undefined;
  unknownText?: string;
}) {
  const workspaceName = useWorkspaceNameOnBranch(build?.label ?? null);
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {build ? (
        <>
          {workspaceName ? <Text style={styles.workspaceName}>{workspaceName}</Text> : null}
          <View style={styles.row}>
            <ThemedGitBranch size={12} uniProps={mutedColor} />
            <Text style={styles.rowText}>{build.label ?? "head (origin/lg)"}</Text>
          </View>
          {build.stagedAt ? (
            <View style={styles.row}>
              <ThemedClock size={12} uniProps={mutedColor} />
              <Text style={styles.rowText}>Staged {formatTimeAgo(new Date(build.stagedAt))}</Text>
            </View>
          ) : null}
        </>
      ) : (
        <Text style={styles.rowText}>{unknownText}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  slot: {
    minWidth: 0,
    flexShrink: 1,
    flexDirection: "row",
  },
  trigger: {
    minWidth: 0,
    flexShrink: 1,
  },
  pill: {
    minWidth: 0,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.accent,
  },
  divider: {
    alignSelf: "stretch",
    width: 1,
    backgroundColor: theme.colors.accentForeground,
    opacity: 0.4,
  },
  text: {
    minWidth: 0,
    flexShrink: 1,
    color: theme.colors.accentForeground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
  // Only branch names truncate.
  fixedText: {
    flexShrink: 0,
    color: theme.colors.accentForeground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
  card: {
    width: 280,
    paddingVertical: theme.spacing[1],
  },
  section: {
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
  },
  sectionTitle: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  workspaceName: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
  },
  errorText: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.sm,
  },
  separator: {
    height: 1,
    backgroundColor: theme.colors.border,
  },
}));
