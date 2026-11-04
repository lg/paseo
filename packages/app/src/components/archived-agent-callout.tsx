import { useCallback, useState } from "react";
import { View, Text } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { CHAT_COLUMN_RAIL_DATASET } from "@/chat-rail";
import { FOOTER_HEIGHT } from "@/constants/layout";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { KeyboardTranslateView } from "@/keyboard/shift";
import { Button } from "@/components/ui/button";
import type { Theme } from "@/styles/theme";
import { toErrorMessage } from "@/utils/error-messages";
import { describeWorkspaceRecovery } from "@/workspace-recovery/copy";
import { useWorkspaceRecovery } from "@/workspace-recovery/use-workspace-recovery";
import {
  unarchiveWorkspaceAgent,
  useIsWorkspaceRestoring,
} from "@/workspace-recovery/restoring-workspaces";

interface ArchivedAgentCalloutProps {
  serverId: string;
  agentId: string;
}

export function ArchivedAgentCallout({ serverId, agentId }: ArchivedAgentCalloutProps) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const [isUnarchiving, setIsUnarchiving] = useState(false);
  const [unarchiveError, setUnarchiveError] = useState<string | null>(null);

  const handleUnarchive = useCallback(async () => {
    if (!client || !isConnected || isUnarchiving) return;
    setIsUnarchiving(true);
    setUnarchiveError(null);
    try {
      await client.refreshAgent(agentId);
    } catch (error) {
      setUnarchiveError(toErrorMessage(error));
      setIsUnarchiving(false);
    }
  }, [client, isConnected, isUnarchiving, agentId]);

  return (
    <CalloutFrame
      text={t("agentPanel.archived.callout")}
      actionLabel={t("agentPanel.archived.unarchive")}
      onAction={handleUnarchive}
      actionDisabled={!isConnected || isUnarchiving}
      error={unarchiveError}
      errorTestID="agent-unarchive-error"
    />
  );
}

interface ArchivedWorkspaceCalloutProps {
  serverId: string;
  workspaceId: string;
  agentId: string;
}

/**
 * Footer of an agent whose workspace is archived. Unarchive or Restore brings the workspace back
 * and then the agent, so its composer returns with the agent's own settings.
 */
export function ArchivedWorkspaceCallout({
  serverId,
  workspaceId,
  agentId,
}: ArchivedWorkspaceCalloutProps) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const { state } = useWorkspaceRecovery({ serverId, workspaceId, enabled: true });
  // Shared with the sidebar's unarchive button, which opens this workspace before restoring it.
  const isRestoring = useIsWorkspaceRestoring(serverId, workspaceId);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const handleRestore = useCallback(async () => {
    if (!client || !isConnected) return;
    setRestoreError(null);
    try {
      await unarchiveWorkspaceAgent(client, { serverId, workspaceId, agentId });
    } catch (error) {
      setRestoreError(toErrorMessage(error));
    }
  }, [agentId, client, isConnected, serverId, workspaceId]);

  if (state.kind === "unavailable") {
    return <CalloutFrame text={state.recovery.message} />;
  }
  if (state.kind === "inspectionFailed") {
    return (
      <CalloutFrame text={t("workspace.route.recovery.checkFailedTitle")} error={state.error} />
    );
  }
  if (state.kind === "needsHostUpgrade") {
    return <CalloutFrame text={t("workspace.route.needsHostUpgrade")} />;
  }
  if (state.kind !== "recoverable") {
    return <CalloutFrame text={t("workspace.route.recovery.archivedTitle")} />;
  }

  const copy = describeWorkspaceRecovery(state.recovery, t);
  return (
    <CalloutFrame
      text={isRestoring ? t("workspace.route.recovery.restoringTitle") : copy.description}
      actionLabel={isRestoring ? t("workspace.route.recovery.restoringAction") : copy.actionLabel}
      onAction={handleRestore}
      actionDisabled={!isConnected || isRestoring}
      actionTestID="workspace-recovery-action"
      error={restoreError}
      errorTestID="workspace-recovery-error"
    />
  );
}

function CalloutFrame({
  text,
  actionLabel,
  onAction,
  actionDisabled,
  actionTestID,
  error,
  errorTestID,
}: {
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  actionTestID?: string;
  error?: string | null;
  errorTestID?: string;
}) {
  return (
    <KeyboardTranslateView style={styles.container}>
      <View style={styles.inputAreaContainer} dataSet={CHAT_COLUMN_RAIL_DATASET}>
        <View style={styles.inputAreaContent}>
          <View style={styles.calloutStack}>
            <View style={styles.callout}>
              <Text style={styles.calloutText}>{text}</Text>
              {actionLabel && onAction ? (
                <Button
                  variant="secondary"
                  onPress={onAction}
                  disabled={actionDisabled}
                  testID={actionTestID}
                >
                  {actionLabel}
                </Button>
              ) : null}
            </View>
            {error ? (
              <Text style={styles.errorText} testID={errorTestID}>
                {error}
              </Text>
            ) : null}
          </View>
        </View>
      </View>
    </KeyboardTranslateView>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  container: {
    flexDirection: "column",
    position: "relative",
  },
  inputAreaContainer: {
    position: "relative",
    minHeight: FOOTER_HEIGHT,
    marginHorizontal: "auto",
    alignItems: "center",
    width: "100%",
    overflow: "visible",
    padding: theme.spacing[4],
  },
  inputAreaContent: {
    width: "100%",
    maxWidth: theme.contentMaxWidth,
  },
  callout: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    backgroundColor: theme.colors.surface1,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.borderAccent,
    borderRadius: theme.borderRadius["2xl"],
    paddingVertical: {
      xs: theme.spacing[3],
      md: theme.spacing[4],
    },
    paddingHorizontal: {
      xs: theme.spacing[4],
      md: theme.spacing[6],
    },
  },
  calloutStack: {
    gap: theme.spacing[2],
  },
  calloutText: {
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  errorText: {
    color: theme.colors.statusDanger,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
})) as unknown as Record<string, object>;
