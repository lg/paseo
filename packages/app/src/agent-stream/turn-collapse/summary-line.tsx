import { memo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Clock, Summary } from "lucide-react-native";
import { useDisclosureHold } from "@/agent-stream/disclosure";
import { ExpandableBadge } from "@/components/message";
import { useOverviewSummaryLabel } from "@/tool-calls/detail-level/overview/label";
import type { TurnSummaryItem } from "@/types/stream";

/**
 * The row a collapsed turn leaves under its user message, styled like a tool-call group.
 * Pressing it opens the turn's rows beneath it.
 */
export const TurnSummaryLine = memo(function TurnSummaryLine({
  item,
  onExpandedChange,
}: {
  item: TurnSummaryItem;
  onExpandedChange: (hostId: string, expanded: boolean) => void;
}) {
  const { t } = useTranslation();
  const overviewLabel = useOverviewSummaryLabel(item.tools) || t("turnSummary.details");
  const label = item.quietCheckLabel ?? overviewLabel;
  const icon = item.quietCheckLabel ? Clock : Summary;
  const hold = useDisclosureHold();
  const toggle = useCallback(
    () => hold(() => onExpandedChange(item.hostId, !item.expanded)),
    [hold, onExpandedChange, item.expanded, item.hostId],
  );

  return (
    <ExpandableBadge
      testID={item.quietCheckLabel ? "quiet-check-summary" : "turn-summary"}
      label={label}
      icon={icon}
      isExpanded={item.expanded}
      onToggle={toggle}
      borderlessWhenExpanded
    />
  );
});
