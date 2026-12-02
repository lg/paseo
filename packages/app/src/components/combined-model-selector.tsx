import { useCallback, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Keyboard, Pressable, Text, View, type PressableStateCallbackType } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Check } from "lucide-react-native";
import type { AgentProvider } from "@getpaseo/protocol/agent-types";
import type { AgentProfile, AgentProfilePicker, AgentProfileSeed } from "@/agent-profiles";
import { ComboboxTrigger, ComboboxTriggerRow } from "@/components/ui/combobox-trigger";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MenuItem, NATIVE_MENUS, type MenuTriggerState } from "@/components/ui/menu";
import { useModelMenu } from "@/components/model-menu";
import type { ComboboxProps } from "@/components/ui/combobox";
import {
  AdaptiveModalSheet,
  type SheetHeader,
  type SheetKeyboard,
} from "@/components/adaptive-modal-sheet";
import { ModelProviderGlyph, useSelectedModelLabels } from "@/components/model-browser";
import { DesktopModelPicker, type ModelPickerActions } from "@/components/model-browser-panes";
import {
  getSheetSearchFooterStyle,
  MobileModelPageView,
  SheetSearchDock,
  useMobileModelPage,
} from "@/components/mobile-model-page";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import type { RecentModelPreference } from "@/create-agent-preferences/preferences";
import type { ProviderSelectorProvider } from "@/provider-selection/provider-selection";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import {
  TOOLBAR_GLYPH_SIZES,
  toolbarContentSlot,
  type ToolbarGlyph,
} from "@/components/ui/control-geometry";

import { useKeyboardToggle, type KeyboardToggleAction } from "@/hooks/use-keyboard-toggle";

const DEFAULT_TRIGGER_DECORATION = { showCaret: true, tooltip: undefined };
const SHEET_SNAP_POINTS = ["80%", "90%"];
const ESCAPE_KEYS = ["Escape"] as const;
const ThemedCheck = withUnistyles(Check);

const primaryColorMapping = (theme: Theme) => ({
  color: theme.colors.primary,
});

export interface CombinedModelDefaultOption {
  label: string;
  description?: string;
  selected: boolean;
  onSelect: () => void;
  testID?: string;
}

interface CombinedModelSelectorProps {
  providers: ProviderSelectorProvider[];
  selectedProvider: string;
  selectedModel: string;
  onSelect: (provider: AgentProvider, modelId: string) => void;
  defaultOption?: CombinedModelDefaultOption;
  isLoading: boolean;
  profiles?: AgentProfilePicker | null;
  recentModels?: readonly RecentModelPreference[];
  onApplyProfile?: (profileId: string) => void;
  onEditProfiles?: () => void;
  onCreateProfile?: (seed: AgentProfileSeed) => Promise<AgentProfile | null> | void;
  onEditProfile?: (profileId: string) => void;
  renderTrigger?: (input: {
    selectedModelLabel: string;
    onPress: () => void;
    disabled: boolean;
    isOpen: boolean;
    hovered: boolean;
    pressed: boolean;
  }) => React.ReactNode;
  toggleAction?: KeyboardToggleAction;
  onOpen?: () => void;
  onClose?: () => void;
  onRetryProvider?: (provider: AgentProvider) => void;
  isRetryingProvider?: boolean;
  disabled?: boolean;
  serverId?: string | null;
  desktopPlacement?: ComboboxProps["desktopPlacement"];
  /**
   * Render the custom trigger as a full-width form field: the outer Pressable
   * becomes a transparent passthrough that stretches its child edge-to-edge and
   * stops painting its own hover/pressed background and rounded corners. The
   * trigger itself owns the field visuals and reads hovered/pressed to show its
   * active state. Without this the trigger stays a content-width toolbar chip
   * (the composer's layout).
   */
  triggerFill?: boolean;
  toolbar?: {
    glyph: ToolbarGlyph;
    showCaret: boolean;
    tooltip?: ReactNode;
  };
}

function noop() {}

/**
 * Picking a model. Where menus are native (iOS) it's a native menu of the providers' models, the
 * same rows the phone composer's Model page holds; elsewhere it's a sheet or two-pane popover.
 */
export function CombinedModelSelector(props: CombinedModelSelectorProps) {
  const isCompact = useIsCompactFormFactor();
  if (NATIVE_MENUS) return <NativeModelSelector {...props} />;
  // One frame per form factor: a sheet that drills into providers, or a two-pane popover.
  return isCompact ? (
    <CompactCombinedModelSelector {...props} />
  ) : (
    <DesktopCombinedModelSelector {...props} />
  );
}

function NativeModelSelector({
  providers,
  selectedProvider,
  selectedModel,
  onSelect,
  defaultOption,
  isLoading,
  profiles = null,
  recentModels,
  onApplyProfile,
  onEditProfiles,
  renderTrigger,
  onOpen,
  onClose,
  onRetryProvider,
  disabled = false,
  serverId = null,
  triggerFill = false,
  toolbar,
}: CombinedModelSelectorProps) {
  const { t } = useTranslation();
  const labels = useSelectedModelLabels({ providers, selectedProvider, selectedModel, isLoading });
  const menuInput = useMemo(
    () => ({
      providers,
      selectedProvider,
      selectedModel,
      canSwitchProvider: true,
      onSelectModel: onSelect,
      onRetryProvider,
      recentModels,
      profiles:
        profiles && onApplyProfile
          ? { picker: profiles, onApply: onApplyProfile, onEdit: onEditProfiles }
          : null,
    }),
    [
      onApplyProfile,
      onEditProfiles,
      onRetryProvider,
      onSelect,
      profiles,
      providers,
      recentModels,
      selectedModel,
      selectedProvider,
    ],
  );
  const menu = useModelMenu(menuInput);
  const handleOpenChange = useCallback(
    (open: boolean) => (open ? onOpen?.() : onClose?.()),
    [onClose, onOpen],
  );
  const triggerStyle = useCallback(
    ({ pressed, hovered, open }: MenuTriggerState) =>
      triggerFill
        ? [
            styles.trigger,
            styles.customTriggerWrapper,
            styles.triggerFill,
            disabled && styles.triggerDisabled,
          ]
        : [
            styles.trigger,
            hovered && styles.triggerHovered,
            (pressed || open) && styles.triggerPressed,
            disabled && styles.triggerDisabled,
            renderTrigger ? styles.customTriggerWrapper : null,
          ],
    [disabled, renderTrigger, triggerFill],
  );
  return (
    <DropdownMenu onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger
        disabled={disabled}
        style={triggerStyle}
        accessibilityRole="button"
        accessibilityLabel={t("modelSelector.selectedModel", { model: labels.selectedModelLabel })}
        testID="combined-model-selector"
      >
        {({ pressed, hovered, open }) =>
          renderTrigger ? (
            renderTrigger({
              selectedModelLabel: labels.triggerLabel,
              onPress: noop,
              disabled,
              isOpen: open,
              hovered,
              pressed,
            })
          ) : (
            <ComboboxTriggerRow chevron={toolbar?.showCaret === false ? null : undefined}>
              {selectedProvider.trim().length > 0 ? (
                <View style={toolbar ? styles.toolbarGlyph : styles.glyph}>
                  <ModelProviderGlyph
                    provider={selectedProvider}
                    serverId={serverId}
                    size={toolbar?.glyph.size ?? ICON_SIZE.md}
                    strokeWidth={toolbar?.glyph.strokeWidth}
                    tone={toolbar?.glyph.tone}
                  />
                </View>
              ) : null}
              <Text style={styles.triggerText} numberOfLines={1} ellipsizeMode="tail">
                {labels.triggerLabel}
              </Text>
            </ComboboxTriggerRow>
          )
        }
      </DropdownMenuTrigger>
      <DropdownMenuContent pages={menu.pages}>
        {defaultOption ? (
          <>
            <MenuItem
              selected={defaultOption.selected}
              description={defaultOption.description}
              onSelect={defaultOption.onSelect}
              testID={defaultOption.testID}
            >
              {defaultOption.label}
            </MenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {menu.rows}
        {menu.profilesRow ? (
          <>
            <DropdownMenuSeparator />
            {menu.profilesRow}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const SELECTED_ACCESSIBILITY_STATE = { selected: true } as const;
const UNSELECTED_ACCESSIBILITY_STATE = { selected: false } as const;

function DefaultModelOptionRow({
  option,
  onPress,
}: {
  option: CombinedModelDefaultOption;
  onPress: () => void;
}) {
  const rowStyle = useCallback(
    ({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.defaultOptionRow,
      Boolean(hovered) && styles.defaultOptionRowHovered,
      pressed && styles.defaultOptionRowPressed,
    ],
    [],
  );
  return (
    <View style={styles.defaultOptionSection}>
      <Pressable
        onPress={onPress}
        style={rowStyle}
        accessibilityRole="button"
        accessibilityState={
          option.selected ? SELECTED_ACCESSIBILITY_STATE : UNSELECTED_ACCESSIBILITY_STATE
        }
        testID={option.testID}
      >
        <View style={styles.defaultOptionTextColumn}>
          <Text style={styles.defaultOptionLabel} numberOfLines={1}>
            {option.label}
          </Text>
          {option.description ? (
            <Text style={styles.defaultOptionDescription} numberOfLines={1}>
              {option.description}
            </Text>
          ) : null}
        </View>
        {option.selected ? (
          <ThemedCheck size={ICON_SIZE.sm} uniProps={primaryColorMapping} />
        ) : null}
      </Pressable>
    </View>
  );
}

function ModelBrowserDefaultOption({
  defaultOption,
  searchQuery,
  onPress,
}: {
  defaultOption: CombinedModelDefaultOption | undefined;
  searchQuery: string;
  onPress: () => void;
}) {
  if (!defaultOption || searchQuery.trim().length > 0) {
    return null;
  }
  return <DefaultModelOptionRow option={defaultOption} onPress={onPress} />;
}

function DesktopCombinedModelSelector({
  providers,
  selectedProvider,
  selectedModel,
  onSelect,
  defaultOption,
  isLoading,
  profiles = null,
  onApplyProfile,
  onEditProfiles,
  onCreateProfile,
  onEditProfile,
  renderTrigger,
  toggleAction,
  onOpen,
  onClose,
  onRetryProvider,
  isRetryingProvider = false,
  disabled = false,
  serverId = null,
  desktopPlacement,
  triggerFill = false,
  toolbar,
}: CombinedModelSelectorProps) {
  const anchorRef = useRef<View>(null);
  const [isOpen, setIsOpen] = useState(false);
  const labels = useSelectedModelLabels({ providers, selectedProvider, selectedModel, isLoading });

  const handleOpenChange = useCallback(
    (open: boolean) => {
      setIsOpen(open);
      if (open) onOpen?.();
      else onClose?.();
    },
    [onClose, onOpen],
  );
  const handleTriggerPress = useCallback(() => {
    handleOpenChange(!isOpen);
  }, [handleOpenChange, isOpen]);
  const handleSelectDefault = useCallback(() => {
    defaultOption?.onSelect();
    handleOpenChange(false);
  }, [defaultOption, handleOpenChange]);
  const headerBanner = useMemo(
    () =>
      defaultOption ? (
        <DefaultModelOptionRow option={defaultOption} onPress={handleSelectDefault} />
      ) : null,
    [defaultOption, handleSelectDefault],
  );
  const actions = useModelSelectorActions({
    onOpenChange: handleOpenChange,
    onSelect,
    onApplyProfile,
    onEditProfiles,
    onCreateProfile,
    onEditProfile,
  });

  useKeyboardToggle({
    action: toggleAction,
    disabled,
    open: isOpen,
    // The search field holds focus for as long as the popover is open.
    searchFocused: isOpen,
    onToggle: handleTriggerPress,
  });

  return (
    <>
      <ModelSelectorTrigger
        anchorRef={anchorRef}
        isOpen={isOpen}
        disabled={disabled}
        onPress={handleTriggerPress}
        labels={labels}
        selectedProvider={selectedProvider}
        serverId={serverId}
        renderTrigger={renderTrigger}
        triggerFill={triggerFill}
        toolbar={toolbar}
      />
      <DesktopModelPicker
        open={isOpen}
        onOpenChange={handleOpenChange}
        anchorRef={anchorRef}
        desktopPlacement={desktopPlacement}
        providers={providers}
        selectedProvider={selectedProvider}
        selectedModel={selectedModel}
        profiles={profiles}
        serverId={serverId}
        headerBanner={headerBanner}
        onSelect={actions.handleSelect}
        onApplyProfile={actions.handleApplyProfile}
        onEditProfiles={onEditProfiles ? actions.handleEditProfiles : undefined}
        onCreateProfile={onCreateProfile ? actions.handleCreateProfile : undefined}
        onEditProfile={onEditProfile ? actions.handleEditProfile : undefined}
        onRetryProvider={onRetryProvider}
        isRetryingProvider={isRetryingProvider}
      />
    </>
  );
}

function CompactCombinedModelSelector({
  providers,
  selectedProvider,
  selectedModel,
  onSelect,
  defaultOption,
  isLoading,
  profiles = null,
  onApplyProfile,
  onEditProfiles,
  onCreateProfile,
  onEditProfile,
  renderTrigger,
  toggleAction,
  onOpen,
  onClose,
  onRetryProvider,
  isRetryingProvider = false,
  disabled = false,
  serverId = null,
  triggerFill = false,
  toolbar,
}: CombinedModelSelectorProps) {
  const { t } = useTranslation();
  const anchorRef = useRef<View>(null);
  const [isOpen, setIsOpen] = useState(false);
  const labels = useSelectedModelLabels({ providers, selectedProvider, selectedModel, isLoading });
  const page = useMobileModelPage({
    providers,
    profiles: profiles?.rows ?? null,
    canCreateProfile: Boolean(onEditProfiles),
    selectedProvider,
    selectedModel,
  });
  const { reset, clearQuery } = page;

  const handleOpenChange = useCallback(
    (open: boolean) => {
      setIsOpen(open);
      if (open) {
        reset();
        onOpen?.();
        return;
      }
      Keyboard.dismiss();
      onClose?.();
    },
    [onClose, onOpen, reset],
  );
  const handleClose = useCallback(() => handleOpenChange(false), [handleOpenChange]);
  const handleSelectDefault = useCallback(() => {
    defaultOption?.onSelect();
    handleOpenChange(false);
  }, [defaultOption, handleOpenChange]);
  const handleTriggerPress = useCallback(() => {
    handleOpenChange(!isOpen);
  }, [handleOpenChange, isOpen]);

  useKeyboardToggle({
    action: toggleAction,
    disabled,
    open: isOpen,
    searchFocused: false,
    onToggle: handleTriggerPress,
  });

  const actions = useModelSelectorActions({
    onOpenChange: handleOpenChange,
    onSelect,
    onApplyProfile,
    onEditProfiles,
    onCreateProfile,
    onEditProfile,
  });
  const pickerActions = useMemo<ModelPickerActions>(
    () => ({
      onSelect: actions.handleSelect,
      onApplyProfile: actions.handleApplyProfile,
      onEditProfiles: onEditProfiles ? actions.handleEditProfiles : undefined,
      onCreateProfile: onCreateProfile ? actions.handleCreateProfile : undefined,
      onEditProfile: onEditProfile ? actions.handleEditProfile : undefined,
      onRetryProvider,
      isRetryingProvider,
    }),
    [actions, isRetryingProvider, onCreateProfile, onEditProfile, onEditProfiles, onRetryProvider],
  );

  // Escape clears the search first, then closes the sheet.
  const query = page.query;
  const keyboard = useMemo<SheetKeyboard>(
    () => ({
      keys: ESCAPE_KEYS,
      onKeyDown: (event) => {
        if (event.key !== "Escape" || query.trim().length === 0) return false;
        clearQuery();
        return true;
      },
    }),
    [clearQuery, query],
  );
  const header = useMemo<SheetHeader>(() => ({ title: t("modelSelector.selectModel") }), [t]);
  const footer = useMemo(() => {
    let placeholder = t("modelSelector.searchPlaceholder");
    if (profiles && profiles.rows.length > 0) {
      placeholder = t("modelSelector.searchModelsAndProfilesPlaceholder");
    } else if (providers.length > 1) {
      placeholder = t("modelSelector.searchAllPlaceholder");
    }
    return (
      <SheetSearchDock
        query={page.query}
        searchKey={page.searchKey}
        onChangeText={page.setQuery}
        placeholder={placeholder}
        testID="model-search-all-input"
      />
    );
  }, [page.query, page.searchKey, page.setQuery, profiles, providers.length, t]);

  return (
    <>
      <ModelSelectorTrigger
        anchorRef={anchorRef}
        isOpen={isOpen}
        disabled={disabled}
        onPress={handleTriggerPress}
        labels={labels}
        selectedProvider={selectedProvider}
        serverId={serverId}
        renderTrigger={renderTrigger}
        triggerFill={triggerFill}
        toolbar={toolbar}
      />
      <AdaptiveModalSheet
        header={header}
        visible={isOpen}
        onClose={handleClose}
        snapPoints={SHEET_SNAP_POINTS}
        scrollable={false}
        footer={footer}
        footerContainerStyle={getSheetSearchFooterStyle()}
        keyboard={keyboard}
        contentStyle={styles.sheetBody}
        testID="model-selector-sheet"
      >
        <ModelBrowserDefaultOption
          defaultOption={defaultOption}
          searchQuery={page.query}
          onPress={handleSelectDefault}
        />
        <MobileModelPageView
          page={page}
          selectedProvider={selectedProvider}
          selectedModel={selectedModel}
          serverId={serverId}
          profiles={profiles?.rows ?? null}
          actions={pickerActions}
        />
      </AdaptiveModalSheet>
    </>
  );
}

/**
 * Every pick resolves the selector and closes it. A 1-tap `+` saves the profile, selects its model
 * immediately, and closes the picker; useAgentProfileEditor surfaces a toast with Edit and Undo.
 */
function useModelSelectorActions({
  onOpenChange,
  onSelect,
  onApplyProfile,
  onEditProfiles,
  onCreateProfile,
  onEditProfile,
}: Pick<
  CombinedModelSelectorProps,
  "onSelect" | "onApplyProfile" | "onEditProfiles" | "onCreateProfile" | "onEditProfile"
> & { onOpenChange: (open: boolean) => void }) {
  const handleSelect = useCallback(
    (provider: string, modelId: string) => {
      onSelect(provider, modelId);
      onOpenChange(false);
    },
    [onOpenChange, onSelect],
  );
  const handleApplyProfile = useCallback(
    (profileId: string) => {
      onApplyProfile?.(profileId);
      onOpenChange(false);
    },
    [onApplyProfile, onOpenChange],
  );
  const handleEditProfiles = useCallback(() => {
    onOpenChange(false);
    onEditProfiles?.();
  }, [onEditProfiles, onOpenChange]);
  const handleCreateProfile = useCallback(
    (seed: AgentProfileSeed) => {
      if (seed.modelId) {
        onSelect(seed.provider, seed.modelId);
      }
      onOpenChange(false);
      void onCreateProfile?.(seed);
    },
    [onCreateProfile, onOpenChange, onSelect],
  );
  const handleEditProfile = useCallback(
    (profileId: string) => {
      onOpenChange(false);
      onEditProfile?.(profileId);
    },
    [onEditProfile, onOpenChange],
  );
  return {
    handleSelect,
    handleApplyProfile,
    handleEditProfiles,
    handleCreateProfile,
    handleEditProfile,
  };
}

function ModelSelectorTrigger({
  anchorRef,
  isOpen,
  disabled,
  onPress,
  labels,
  selectedProvider,
  serverId,
  renderTrigger,
  triggerFill,
  toolbar,
}: {
  anchorRef: RefObject<View | null>;
  isOpen: boolean;
  disabled: boolean;
  onPress: () => void;
  labels: { selectedModelLabel: string; triggerLabel: string };
  selectedProvider: string;
  serverId: string | null;
  renderTrigger: CombinedModelSelectorProps["renderTrigger"];
  triggerFill: boolean;
  toolbar: CombinedModelSelectorProps["toolbar"];
}) {
  const { t } = useTranslation();
  const triggerStyle = useCallback(
    ({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => {
      if (triggerFill) {
        return [
          styles.trigger,
          styles.customTriggerWrapper,
          styles.triggerFill,
          disabled && styles.triggerDisabled,
        ];
      }
      return [
        styles.trigger,
        Boolean(hovered) && styles.triggerHovered,
        (pressed || isOpen) && styles.triggerPressed,
        disabled && styles.triggerDisabled,
        renderTrigger ? styles.customTriggerWrapper : null,
      ];
    },
    [disabled, isOpen, renderTrigger, triggerFill],
  );
  const accessibilityLabel = t("modelSelector.selectedModel", {
    model: labels.selectedModelLabel,
  });
  const { showCaret, tooltip } = toolbar ?? DEFAULT_TRIGGER_DECORATION;

  if (renderTrigger) {
    return (
      <Pressable
        ref={anchorRef}
        collapsable={false}
        disabled={disabled}
        onPress={onPress}
        style={triggerStyle}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        testID="combined-model-selector"
      >
        {({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) =>
          renderTrigger({
            selectedModelLabel: labels.triggerLabel,
            onPress,
            disabled,
            isOpen,
            hovered: Boolean(hovered),
            pressed,
          })
        }
      </Pressable>
    );
  }
  return (
    <ComboboxTrigger
      ref={anchorRef}
      collapsable={false}
      disabled={disabled}
      onPress={onPress}
      style={triggerStyle}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID="combined-model-selector"
      chevron={showCaret === false ? null : undefined}
      tooltip={tooltip}
    >
      {selectedProvider.trim().length > 0 ? (
        <View style={toolbar ? styles.toolbarGlyph : styles.glyph}>
          <ModelProviderGlyph
            provider={selectedProvider}
            serverId={serverId}
            size={toolbar?.glyph.size ?? ICON_SIZE.md}
            strokeWidth={toolbar?.glyph.strokeWidth}
            tone={toolbar?.glyph.tone}
          />
        </View>
      ) : null}
      <Text style={styles.triggerText} numberOfLines={1} ellipsizeMode="tail">
        {labels.triggerLabel}
      </Text>
    </ComboboxTrigger>
  );
}

const styles = StyleSheet.create((theme) => ({
  sheetBody: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
    gap: 0,
  },
  trigger: {
    minWidth: 0,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "transparent",
    gap: theme.spacing[1],
    ...toolbarContentSlot(),
    borderRadius: theme.borderRadius.full,
  },
  triggerHovered: {
    backgroundColor: theme.colors.surface2,
  },
  glyph: {
    width: ICON_SIZE.md,
    height: ICON_SIZE.md,
    flexShrink: 0,
  },
  toolbarGlyph: {
    width: TOOLBAR_GLYPH_SIZES.label,
    height: TOOLBAR_GLYPH_SIZES.label,
    flexShrink: 0,
  },
  triggerPressed: {
    backgroundColor: theme.colors.surface2,
  },
  triggerDisabled: {
    opacity: 0.5,
  },
  triggerText: {
    minWidth: 0,
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
  },
  // A custom trigger, such as a form field, owns its own box: none of the toolbar slot applies.
  customTriggerWrapper: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    height: "auto",
  },
  triggerFill: {
    alignSelf: "stretch",
    flexShrink: 0,
    flexDirection: "column",
    alignItems: "stretch",
    backgroundColor: "transparent",
    borderRadius: 0,
  },
  defaultOptionSection: {
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  defaultOptionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
    paddingHorizontal: isWeb ? theme.spacing[3] : theme.spacing[6],
    paddingVertical: theme.spacing[2],
  },
  defaultOptionRowHovered: {
    backgroundColor: theme.colors.surface2,
  },
  defaultOptionRowPressed: {
    backgroundColor: theme.colors.surface2,
  },
  defaultOptionTextColumn: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  defaultOptionLabel: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
  },
  defaultOptionDescription: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
