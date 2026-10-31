import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { formatTokenCount } from "./context-window-meter.utils";

interface ContextWindowDetailsProps {
  context: {
    percentage: number;
    usedTokens: number;
    maxTokens: number;
  } | null;
  sessionCost: string | null;
  /** The hover card and tooltip title themselves; the sheet's header carries the title instead. */
  showTitle: boolean;
}

/**
 * What the context window meter opens: how full the window is and what the session cost. The
 * desktop hover card, the native wide tooltip, and the compact sheet all render it.
 */
export function ContextWindowDetails({
  context,
  sessionCost,
  showTitle,
}: ContextWindowDetailsProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.summary}>
      {showTitle ? <Text style={styles.title}>{t("contextWindow.title")}</Text> : null}
      {context ? (
        <>
          <Text style={styles.text}>
            {t("contextWindow.used", { percentage: context.percentage })}
          </Text>
          <Text style={styles.detail}>
            {t("contextWindow.tokens", {
              used: formatTokenCount(context.usedTokens),
              max: formatTokenCount(context.maxTokens),
            })}
          </Text>
        </>
      ) : (
        <Text style={styles.detail}>{t("contextWindow.noData")}</Text>
      )}
      {sessionCost ? (
        <Text style={styles.detail}>{t("contextWindow.sessionCost", { cost: sessionCost })}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  summary: {
    gap: theme.spacing[1.5],
    minWidth: 200,
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  text: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    lineHeight: theme.fontSize.base * 1.4,
  },
  detail: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: theme.fontSize.sm * 1.4,
  },
}));
