import type {
  AgentReplySuggestions,
  AgentReplySuggestionsFeedbackRating,
} from "@getpaseo/protocol/messages";
import { Check, CornerDownLeft, MessageSquare, X } from "lucide-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AppearanceText as Text } from "@/appearance/text";
import { AdaptiveTextInput } from "@/components/adaptive-text-input";
import { Button } from "@/components/ui/button";
import { MenuRoot, MenuSurface, MenuTrigger, type MenuTriggerState } from "@/components/ui/menu";
import { PressHighlight } from "@/components/ui/press-highlight";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { composerPillStyles } from "@/composer/pill-styles";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import { useToast } from "@/contexts/toast-context";
import { useSessionStore } from "@/stores/session-store";
import { toErrorMessage } from "@/utils/error-messages";

const AccentReturnIcon = withUnistyles(CornerDownLeft, (theme) => ({
  color: theme.colors.accent,
}));

const MutedCloseIcon = withUnistyles(X, (theme) => ({
  color: theme.colors.foregroundMuted,
}));

const FeedbackTriggerIcon = withUnistyles(
  function FeedbackTriggerIconInner({
    active,
    saved,
    activeColor,
    savedColor,
    mutedColor,
  }: {
    active: boolean;
    saved: boolean;
    activeColor: string;
    savedColor: string;
    mutedColor: string;
  }) {
    if (saved) {
      return <Check size={14} color={savedColor} />;
    }
    return <MessageSquare size={14} color={active ? activeColor : mutedColor} />;
  },
  (theme) => ({
    activeColor: theme.colors.foreground,
    savedColor: theme.colors.accent,
    mutedColor: theme.colors.foregroundMuted,
  }),
);

interface ReplySuggestionPillProps {
  suggestion: string;
  index: number;
  isPrimary: boolean;
  showTabHint: boolean;
  disabled: boolean;
  onPress: (index: number, suggestion: string) => void;
}

const ReplySuggestionPill = memo(function ReplySuggestionPill({
  suggestion,
  index,
  isPrimary,
  showTabHint,
  disabled,
  onPress,
}: ReplySuggestionPillProps): ReactElement {
  const [hovered, setHovered] = useState(false);
  const handleHoverIn = useCallback(() => setHovered(true), []);
  const handleHoverOut = useCallback(() => setHovered(false), []);
  const handlePress = useCallback(() => onPress(index, suggestion), [index, onPress, suggestion]);
  const pillStyle = useMemo(
    () => [
      composerPillStyles.body,
      isPrimary && styles.primaryPill,
      hovered && composerPillStyles.bodyActive,
      disabled && styles.pillDisabled,
    ],
    [disabled, hovered, isPrimary],
  );
  const labelStyle = useMemo(
    () => [
      composerPillStyles.label,
      (isPrimary || hovered) && composerPillStyles.labelActive,
      styles.suggestionLabel,
    ],
    [hovered, isPrimary],
  );

  return (
    <PressHighlight
      testID={`reply-suggestion-pill-${index}`}
      accessibilityRole="button"
      accessibilityLabel={suggestion}
      disabled={disabled}
      onPress={handlePress}
      onHoverIn={handleHoverIn}
      onHoverOut={handleHoverOut}
      style={pillStyle}
      highlightStyle={composerPillStyles.bodyActive}
    >
      {isPrimary ? <AccentReturnIcon size={13} /> : null}
      <Text style={labelStyle} numberOfLines={1}>
        {suggestion}
      </Text>
      {showTabHint ? (
        <View style={styles.tabBadge}>
          <Text style={styles.tabBadgeText}>Tab</Text>
        </View>
      ) : null}
    </PressHighlight>
  );
});

interface ReplySuggestionFeedbackPillProps {
  serverId: string;
  agentId: string;
  replySuggestions: AgentReplySuggestions;
}

const ReplySuggestionFeedbackPill = memo(function ReplySuggestionFeedbackPill({
  serverId,
  agentId,
  replySuggestions,
}: ReplySuggestionFeedbackPillProps): ReactElement {
  const toast = useToast();
  const hasSuggestions = replySuggestions.suggestions.length > 0;
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState<AgentReplySuggestionsFeedbackRating | undefined>(
    hasSuggestions ? undefined : "missing",
  );
  const [comment, setComment] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [savedTurnId, setSavedTurnId] = useState<string | null>(null);

  useEffect(() => {
    setRating(hasSuggestions ? undefined : "missing");
    setComment("");
    setResetKey((value) => value + 1);
  }, [hasSuggestions, replySuggestions.turnId]);

  const savedForCurrentTurn = savedTurnId === replySuggestions.turnId;

  const triggerStyle = useCallback(
    ({ hovered, pressed, open: isOpen }: MenuTriggerState) => [
      composerPillStyles.body,
      styles.iconOnlyPill,
      (hovered || pressed || isOpen) && composerPillStyles.bodyActive,
    ],
    [],
  );

  const handleCancel = useCallback(() => {
    setOpen(false);
  }, []);

  const handleToggleGood = useCallback(() => {
    setRating((prev) => (prev === "good" ? undefined : "good"));
  }, []);

  const handleToggleBad = useCallback(() => {
    setRating((prev) => (prev === "bad" ? undefined : "bad"));
  }, []);

  const handleToggleMissing = useCallback(() => {
    setRating((prev) => (prev === "missing" ? undefined : "missing"));
  }, []);

  const handleSubmit = useCallback(async () => {
    const trimmed = comment.trim();
    if (!trimmed && !rating) return;
    const client = useSessionStore.getState().sessions[serverId]?.client;
    if (!client) {
      toast.error("Host is disconnected");
      return;
    }
    setSubmitting(true);
    try {
      await client.submitReplySuggestionFeedback({
        agentId,
        turnId: replySuggestions.turnId,
        comment: trimmed,
        ...(rating ? { rating } : {}),
      });
      setSavedTurnId(replySuggestions.turnId);
      setComment("");
      setResetKey((value) => value + 1);
      setOpen(false);
      toast.show("Feedback saved");
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }, [agentId, comment, rating, replySuggestions.turnId, serverId, toast]);

  const canSubmit = !submitting && (comment.trim().length > 0 || rating !== undefined);

  return (
    <MenuRoot compactMode="sheet" native={false} open={open} onOpenChange={setOpen}>
      <Tooltip delayDuration={0} enabledOnDesktop={!open} enabledOnMobile={false}>
        <TooltipTrigger asChild>
          <MenuTrigger
            testID="reply-suggestions-feedback-trigger"
            accessibilityRole="button"
            accessibilityLabel="Reply suggestion feedback"
            style={triggerStyle}
          >
            {({ hovered, open: isOpen }) => (
              <FeedbackTriggerIcon active={hovered || isOpen} saved={savedForCurrentTurn} />
            )}
          </MenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" align="center" offset={8}>
          <Text style={styles.tooltipText}>Reply suggestion feedback</Text>
        </TooltipContent>
      </Tooltip>
      <MenuSurface
        side="top"
        align="start"
        offset={12}
        sheetTitle="Reply suggestion feedback"
        minWidth={280}
        maxWidth={340}
        testID="reply-suggestions-feedback-panel"
      >
        <View style={styles.feedbackPanel}>
          <Text style={styles.feedbackSubtitle}>
            {hasSuggestions
              ? "How were these reply suggestions?"
              : "No suggestions shown for this turn"}
          </Text>
          <View style={styles.ratingRow}>
            {hasSuggestions ? (
              <>
                <Button
                  testID="reply-feedback-rating-good"
                  size="sm"
                  variant={rating === "good" ? "secondary" : "outline"}
                  onPress={handleToggleGood}
                >
                  Good
                </Button>
                <Button
                  testID="reply-feedback-rating-bad"
                  size="sm"
                  variant={rating === "bad" ? "secondary" : "outline"}
                  onPress={handleToggleBad}
                >
                  Off
                </Button>
                <Button
                  testID="reply-feedback-rating-missing"
                  size="sm"
                  variant={rating === "missing" ? "secondary" : "outline"}
                  onPress={handleToggleMissing}
                >
                  Missing
                </Button>
              </>
            ) : (
              <>
                <Button
                  testID="reply-feedback-rating-missing"
                  size="sm"
                  variant={rating === "missing" ? "secondary" : "outline"}
                  onPress={handleToggleMissing}
                >
                  Missing
                </Button>
                <Button
                  testID="reply-feedback-rating-good"
                  size="sm"
                  variant={rating === "good" ? "secondary" : "outline"}
                  onPress={handleToggleGood}
                >
                  Quiet was right
                </Button>
              </>
            )}
          </View>
          <AdaptiveTextInput
            testID="reply-feedback-comment-input"
            initialValue=""
            resetKey={resetKey}
            onChangeText={setComment}
            placeholder={
              hasSuggestions
                ? "What should have been suggested or worded differently?"
                : "What reply should have been suggested?"
            }
            multiline
            numberOfLines={3}
            style={styles.feedbackInput}
            autoFocus={isWeb}
          />
          <View style={styles.feedbackFooter}>
            <Button size="sm" variant="ghost" onPress={handleCancel} disabled={submitting}>
              Cancel
            </Button>
            <Button
              testID="reply-feedback-submit"
              size="sm"
              variant="default"
              loading={submitting}
              disabled={!canSubmit}
              onPress={handleSubmit}
            >
              {submitting ? "Saving..." : "Save"}
            </Button>
          </View>
        </View>
      </MenuSurface>
    </MenuRoot>
  );
});

export interface ReplySuggestionsTrackProps {
  serverId: string;
  agentId: string;
  onSelectSuggestion?: (text: string) => void | Promise<void>;
}

export const ReplySuggestionsTrack = memo(function ReplySuggestionsTrack({
  serverId,
  agentId,
  onSelectSuggestion,
}: ReplySuggestionsTrackProps): ReactElement | null {
  const toast = useToast();
  const isCompact = useIsCompactFormFactor();
  const [dismissHovered, setDismissHovered] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const handleDismissHoverIn = useCallback(() => setDismissHovered(true), []);
  const handleDismissHoverOut = useCallback(() => setDismissHovered(false), []);

  const enabled = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.agentReplySuggestions === true,
  );
  const agentStatus = useSessionStore((state) => {
    const session = state.sessions[serverId];
    const agent = session?.agentDetails.get(agentId) ?? session?.agents.get(agentId);
    return agent?.status ?? null;
  });
  const replySuggestions = useSessionStore((state) => {
    const session = state.sessions[serverId];
    return (
      session?.agentDetails.get(agentId)?.replySuggestions ??
      session?.agents.get(agentId)?.replySuggestions ??
      null
    );
  });

  const submitSelectedSuggestion = useCallback(
    async (index: number, suggestion: string) => {
      if (sendingRef.current || !replySuggestions) return;
      const client = useSessionStore.getState().sessions[serverId]?.client;
      if (!client) {
        toast.error("Host is disconnected");
        return;
      }
      sendingRef.current = true;
      setSending(true);
      try {
        try {
          await client.recordReplySuggestionAction({
            agentId,
            turnId: replySuggestions.turnId,
            action: "selected",
            suggestionIndex: index,
            suggestionText: suggestion,
          });
        } catch {
          // Do not block sending if action logging fails.
        }
        await onSelectSuggestion?.(suggestion);
      } catch (error) {
        toast.error(toErrorMessage(error));
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [agentId, onSelectSuggestion, replySuggestions, serverId, toast],
  );

  const handleSelect = useCallback(
    (index: number, suggestion: string) => {
      void submitSelectedSuggestion(index, suggestion);
    },
    [submitSelectedSuggestion],
  );

  const handleDismiss = useCallback(() => {
    if (!replySuggestions) return;
    const client = useSessionStore.getState().sessions[serverId]?.client;
    void client?.recordReplySuggestionAction({
      agentId,
      turnId: replySuggestions.turnId,
      action: "dismissed",
    });
  }, [agentId, replySuggestions, serverId]);

  const dismissStyle = useMemo(
    () => [
      composerPillStyles.body,
      styles.iconOnlyPill,
      dismissHovered && composerPillStyles.bodyActive,
    ],
    [dismissHovered],
  );

  if (!enabled || (agentStatus !== "idle" && agentStatus !== "closed") || !replySuggestions) {
    return null;
  }

  const { suggestions } = replySuggestions;
  const showTabHint = isWeb && !isCompact;

  return (
    <>
      {suggestions.map((suggestion, index) => (
        <ReplySuggestionPill
          key={`${replySuggestions.turnId}:${suggestion}`}
          suggestion={suggestion}
          index={index}
          isPrimary={index === 0}
          showTabHint={showTabHint && index === 0}
          disabled={sending}
          onPress={handleSelect}
        />
      ))}
      {suggestions.length > 0 ? (
        <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
          <TooltipTrigger asChild>
            <PressHighlight
              testID="reply-suggestions-dismiss"
              accessibilityRole="button"
              accessibilityLabel="Dismiss reply suggestions"
              onPress={handleDismiss}
              onHoverIn={handleDismissHoverIn}
              onHoverOut={handleDismissHoverOut}
              style={dismissStyle}
              highlightStyle={composerPillStyles.bodyActive}
            >
              <MutedCloseIcon size={13} />
            </PressHighlight>
          </TooltipTrigger>
          <TooltipContent side="top" align="center" offset={8}>
            <Text style={styles.tooltipText}>Dismiss reply suggestions</Text>
          </TooltipContent>
        </Tooltip>
      ) : null}
      <ReplySuggestionFeedbackPill
        serverId={serverId}
        agentId={agentId}
        replySuggestions={replySuggestions}
      />
    </>
  );
});

const styles = StyleSheet.create((theme) => ({
  primaryPill: {
    borderColor: theme.colors.border,
  },
  pillDisabled: {
    opacity: 0.6,
  },
  suggestionLabel: {
    maxWidth: 260,
  },
  iconOnlyPill: {
    paddingHorizontal: theme.spacing[2],
    justifyContent: "center",
  },
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
  tabBadge: {
    paddingHorizontal: theme.spacing[1.5],
    paddingVertical: theme.spacing[0.5],
    borderRadius: theme.borderRadius.base,
    backgroundColor: theme.colors.surface2,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
  },
  tabBadgeText: {
    fontSize: 11,
    color: theme.colors.foregroundMuted,
  },
  feedbackPanel: {
    padding: theme.spacing[3],
    gap: theme.spacing[2],
  },
  feedbackSubtitle: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  ratingRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[1.5],
  },
  feedbackInput: {
    minHeight: 72,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    fontSize: theme.fontSize.sm,
    textAlignVertical: "top",
  },
  feedbackFooter: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));
