import { memo, useMemo } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { Activity, Bot, Terminal, Workflow } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { AgentBackgroundTask } from "@getpaseo/protocol/messages";
import { ComposerTrackPill, ComposerTrackRow } from "@/composer/tracks";
import type { Theme } from "@/styles/theme";

const ThemedActivity = withUnistyles(Activity);
const ThemedBot = withUnistyles(Bot);
const ThemedTerminal = withUnistyles(Terminal);
const ThemedWorkflow = withUnistyles(Workflow);

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ICON_SIZE = 14;

function BackgroundTaskIcon({ type }: { type: string }) {
  switch (type) {
    case "local_bash":
      return <ThemedTerminal size={ICON_SIZE} uniProps={mutedIcon} />;
    case "local_agent":
      return <ThemedBot size={ICON_SIZE} uniProps={mutedIcon} />;
    case "local_workflow":
      return <ThemedWorkflow size={ICON_SIZE} uniProps={mutedIcon} />;
    default:
      return <ThemedActivity size={ICON_SIZE} uniProps={mutedIcon} />;
  }
}

/** Shells, monitors and subagents the agent left running in the background. */
export const AgentBackgroundTasks = memo(function AgentBackgroundTasks({
  tasks,
}: {
  tasks: AgentBackgroundTask[] | undefined;
}) {
  const { t } = useTranslation();
  const count = tasks?.length ?? 0;
  const segments = useMemo(
    () => [{ bucket: "running" as const, text: t("backgroundTasks.pillLabel", { count }) }],
    [count, t],
  );
  if (!tasks?.length) return null;

  return (
    <ComposerTrackPill
      testID="agent-background-tasks-header"
      segments={segments}
      panelTitle={t("backgroundTasks.title")}
    >
      {tasks.map((task) => (
        <ComposerTrackRow key={task.id} accessibilityLabel={task.description}>
          <BackgroundTaskIcon type={task.type} />
          <Text style={styles.label} numberOfLines={1}>
            {task.description}
          </Text>
        </ComposerTrackRow>
      ))}
    </ComposerTrackPill>
  );
});

const styles = StyleSheet.create((theme) => ({
  // `auto` basis so the text's width reaches the panel's measurement — see subagents/track.tsx.
  label: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minWidth: 0,
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
  },
}));
