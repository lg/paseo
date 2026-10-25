import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useShallow } from "zustand/shallow";
import { useTranslation } from "react-i18next";
import { getClaudeModelRates } from "@getpaseo/protocol/claude-pricing";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FAST_MODE_FEATURE_ID } from "@/agent-controls/policy";
import { isFeatureActive } from "@/composer/agent-controls/utils";
import { resolveCostDisplay } from "@/composer/agent-controls/turn-cost-model";
import { useSessionStore } from "@/stores/session-store";

export function formatCost(value: number): string {
  return `$${value.toFixed(value < 1 ? 3 : 2)}`;
}

function formatRate(value: number): string {
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

function describeRates(rates: ModelRates | null, caption: string): string {
  const rows = (rates?.rows ?? []).map((row) => `${row.label} ${row.input} ${row.output}`);
  return [...rows, caption].join(", ");
}

interface RateRow {
  label: string;
  input: string;
  output: string;
}

interface ModelRates {
  model: string;
  rows: RateRow[];
}

/** One row per speed the model bills at: fast then standard, or standard alone. */
function useModelRates(model: string | null): ModelRates | null {
  const { t } = useTranslation();
  const rates = model ? getClaudeModelRates(model) : undefined;
  if (!rates) {
    return null;
  }
  const toRow = (label: string, price: { input: number; output: number }): RateRow => ({
    label,
    input: t("agentControls.cost.input", { price: formatRate(price.input) }),
    output: t("agentControls.cost.output", { price: formatRate(price.output) }),
  });
  const standard = toRow(t("agentControls.cost.standard"), rates);
  return {
    model: rates.label,
    rows: rates.fast ? [toRow(t("agentControls.cost.fast"), rates.fast), standard] : [standard],
  };
}

/** Rates as columns so the prices of each row line up, captioned with the model and unit. */
function RateTable({ rows, caption }: { rows: RateRow[]; caption: string }) {
  return (
    <View style={styles.rateBlock}>
      <View style={styles.rateTable}>
        <View>
          {rows.map((row) => (
            <Text key={row.label} style={styles.tooltipNote}>
              {row.label}
            </Text>
          ))}
        </View>
        <View style={styles.rateColumnEnd}>
          {rows.map((row) => (
            <Text key={row.label} style={styles.tooltipNoteNumber}>
              {row.input}
            </Text>
          ))}
        </View>
        <View style={styles.rateColumnEnd}>
          {rows.map((row) => (
            <Text key={row.label} style={styles.tooltipNoteNumber}>
              {row.output}
            </Text>
          ))}
        </View>
      </View>
      <Text style={styles.rateCaption}>{caption}</Text>
    </View>
  );
}

/**
 * The API-price cost of the agent's current or last turn and of its whole session, updated as
 * tokens stream, with the model's rates in the tooltip. Gold beside the fast mode bolt while an
 * Opus 5.5 agent runs fast, green on every turn of an API model.
 */
export function TurnCostLabel({ serverId, agentId }: { serverId: string; agentId: string }) {
  const { t } = useTranslation();
  const { turnCostUsd, sessionCostUsd, model, isFastModeOn } = useSessionStore(
    useShallow((state) => {
      const agent = state.sessions[serverId]?.agents?.get(agentId);
      return {
        turnCostUsd: agent?.lastUsage?.turnCostUsd ?? 0,
        sessionCostUsd: agent?.lastUsage?.sessionCostUsd ?? 0,
        model: agent?.runtimeInfo?.model ?? agent?.model ?? null,
        isFastModeOn: (agent?.features ?? []).some(
          (feature) => feature.id === FAST_MODE_FEATURE_ID && isFeatureActive(feature),
        ),
      };
    }),
  );
  const rates = useModelRates(model);
  const ratesCaption = rates
    ? t("agentControls.cost.ratesCaption", { model: rates.model })
    : t("agentControls.cost.apiRates");
  const display = resolveCostDisplay({ model, isFastModeOn });
  const hasCost = Number.isFinite(sessionCostUsd) && sessionCostUsd > 0;
  if (!display || !hasCost) {
    return null;
  }
  const isFast = display === "fast";
  const amountStyle = [styles.tooltipAmountValue, isFast ? styles.fastAmount : styles.apiAmount];
  const turn = formatCost(turnCostUsd);
  const session = formatCost(sessionCostUsd);
  const turnLabel = t("agentControls.cost.turn");
  const sessionLabel = t("agentControls.cost.session");
  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger asChild triggerRefProp="ref">
        <Text
          style={[styles.label, isFast ? styles.fastLabel : styles.apiLabel]}
          accessibilityLabel={`${turnLabel} ${turn}, ${sessionLabel} ${session}. ${describeRates(rates, ratesCaption)}`}
        >
          {`${turn} · ${session}`}
        </Text>
      </TooltipTrigger>
      <TooltipContent side="top" align="center" offset={8}>
        <View style={styles.tooltipBody}>
          <View style={styles.tooltipAmounts}>
            <View style={styles.tooltipAmount}>
              <Text style={styles.tooltipAmountLabel}>{turnLabel}</Text>
              <Text style={amountStyle}>{turn}</Text>
            </View>
            <View style={styles.tooltipAmount}>
              <Text style={styles.tooltipAmountLabel}>{sessionLabel}</Text>
              <Text style={amountStyle}>{session}</Text>
            </View>
          </View>
          {rates ? (
            <RateTable rows={rates.rows} caption={ratesCaption} />
          ) : (
            <Text style={styles.tooltipNote}>{t("agentControls.cost.apiRates")}</Text>
          )}
        </View>
      </TooltipContent>
    </Tooltip>
  );
}

const styles = StyleSheet.create((theme) => ({
  label: {
    flexShrink: 0,
    paddingRight: theme.spacing[1],
    fontSize: theme.fontSize.sm,
    fontVariant: ["tabular-nums"],
  },
  fastLabel: {
    // Cancels the toolbar gap so the amount sits against the bolt it describes.
    marginLeft: -theme.spacing[1],
    color: theme.colors.palette.yellow[400],
  },
  apiLabel: {
    color: theme.colors.palette.green[400],
  },
  tooltipBody: {
    gap: theme.spacing[0.5],
    paddingVertical: theme.spacing[0.5],
  },
  tooltipAmounts: {
    flexDirection: "row",
    gap: theme.spacing[3],
  },
  tooltipAmount: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: theme.spacing[1],
  },
  tooltipAmountLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
  },
  tooltipAmountValue: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
    fontVariant: ["tabular-nums"],
  },
  fastAmount: {
    color: theme.colors.palette.yellow[400],
  },
  apiAmount: {
    color: theme.colors.palette.green[400],
  },
  tooltipNote: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  tooltipNoteNumber: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontVariant: ["tabular-nums"],
  },
  rateBlock: {
    gap: theme.spacing[0.5],
  },
  rateTable: {
    alignSelf: "center",
    flexDirection: "row",
    gap: theme.spacing[2],
  },
  rateCaption: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
  },
  rateColumnEnd: {
    alignItems: "flex-end",
  },
}));
