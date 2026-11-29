import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, type PressableStateCallbackType } from "react-native";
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
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Combobox, type ComboboxOption, type ComboboxProps } from "@/components/ui/combobox";
import { ModelBrowser, ModelProviderGlyph, useModelBrowser } from "@/components/model-browser";
import { resolveModelBrowserScrolling } from "@/components/model-browser-view";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative, isWeb } from "@/constants/platform";
import type { RecentModelPreference } from "@/create-agent-preferences/preferences";
import type { ProviderSelectorProvider } from "@/provider-selection/provider-selection";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import {
  TOOLBAR_GLYPH_SIZES,
  toolbarContentSlot,
  type ToolbarGlyph,
} from "@/components/ui/control-geometry";

import { useKeyboardToggle, type KeyboardToggleAction } from "@/hooks/use-keyboard-toggle";

const EMPTY_COMBOBOX_OPTIONS: ComboboxOption[] = [];
const DEFAULT_TRIGGER_DECORATION = { showCaret: true, tooltip: undefined };
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const ThemedCheck = withUnistyles(Check);

const foregroundMutedMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});
const primaryColorMapping = (theme: Theme) => ({
  color: theme.colors.primary,
});

function noop() {}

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
  desktopMinWidth?: number;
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

/**
 * Picking a model. Where menus are native (iOS) it's a native menu of the providers' models, the
 * same rows the phone composer's Model page holds; elsewhere it's the searchable model browser.
 */
export function CombinedModelSelector(props: CombinedModelSelectorProps) {
  return NATIVE_MENUS ? <NativeModelSelector {...props} /> : <ModelBrowserSelector {...props} />;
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
  const browser = useModelBrowser({
    providers,
    selectedProvider,
    selectedModel,
    isLoading,
    autoFocusSearch: false,
    profiles,
    recentModels,
    serverId,
  });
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
        accessibilityLabel={t("modelSelector.selectedModel", { model: browser.selectedModelLabel })}
        testID="combined-model-selector"
      >
        {({ pressed, hovered, open }) =>
          renderTrigger ? (
            renderTrigger({
              selectedModelLabel: browser.triggerLabel,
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
                {browser.triggerLabel}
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

function ModelBrowserSelector({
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
  desktopMinWidth,
  triggerFill = false,
  toolbar,
}: CombinedModelSelectorProps) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const modelBrowserScrolling = resolveModelBrowserScrolling({ isNative, isCompact });
  const anchorRef = useRef<View>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isContentReady, setIsContentReady] = useState(isWeb);
  const browser = useModelBrowser({
    providers,
    selectedProvider,
    selectedModel,
    isLoading,
    profiles,
    recentModels,
    serverId,
  });
  const { prepareToOpen, reset } = browser;

  const handleOpenChange = useCallback(
    (open: boolean) => {
      setIsOpen(open);
      if (open) {
        prepareToOpen();
        onOpen?.();
        return;
      }
      reset();
      onClose?.();
    },
    [onClose, onOpen, prepareToOpen, reset],
  );

  const handleSelect = useCallback(
    (provider: string, modelId: string) => {
      onSelect(provider, modelId);
      handleOpenChange(false);
    },
    [handleOpenChange, onSelect],
  );

  const handleSelectDefault = useCallback(() => {
    defaultOption?.onSelect();
    handleOpenChange(false);
  }, [defaultOption, handleOpenChange]);

  useEffect(() => {
    if (isWeb) return () => {};
    if (!isOpen) {
      setIsContentReady(false);
      return () => {};
    }
    const frame = requestAnimationFrame(() => {
      setIsContentReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const handleTriggerPress = useCallback(() => {
    handleOpenChange(!isOpen);
  }, [handleOpenChange, isOpen]);

  useKeyboardToggle({
    action: toggleAction,
    disabled,
    open: isOpen,
    searchFocused: browser.isSearchFocused,
    onToggle: handleTriggerPress,
  });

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

  const handleApplyProfile = useCallback(
    (profileId: string) => {
      onApplyProfile?.(profileId);
      handleOpenChange(false);
    },
    [handleOpenChange, onApplyProfile],
  );

  const handleEditProfiles = useCallback(() => {
    handleOpenChange(false);
    onEditProfiles?.();
  }, [handleOpenChange, onEditProfiles]);

  // 1-tap `+` saves the profile, selects the model immediately, and closes the picker;
  // useAgentProfileEditor surfaces a toast with Edit and Undo actions.
  const handleCreateProfile = useCallback(
    (seed: AgentProfileSeed) => {
      if (seed.modelId) {
        onSelect(seed.provider, seed.modelId);
      }
      handleOpenChange(false);
      void onCreateProfile?.(seed);
    },
    [handleOpenChange, onCreateProfile, onSelect],
  );

  const handleEditProfile = useCallback(
    (profileId: string) => {
      handleOpenChange(false);
      onEditProfile?.(profileId);
    },
    [handleOpenChange, onEditProfile],
  );

  const selectorBody = isContentReady ? (
    <ModelBrowser
      state={browser}
      onSelect={handleSelect}
      onApplyProfile={handleApplyProfile}
      onEditProfiles={onEditProfiles ? handleEditProfiles : undefined}
      onCreateProfile={onCreateProfile ? handleCreateProfile : undefined}
      onEditProfile={onEditProfile ? handleEditProfile : undefined}
      onRetryProvider={onRetryProvider}
      isRetryingProvider={isRetryingProvider}
      scrolling={modelBrowserScrolling}
    />
  ) : (
    <View style={styles.sheetLoadingState}>
      <ThemedLoadingSpinner size={ICON_SIZE.sm} uniProps={foregroundMutedMapping} />
      <Text style={styles.sheetLoadingText}>{t("modelSelector.loadingSelector")}</Text>
    </View>
  );

  const { showCaret, tooltip } = toolbar ?? DEFAULT_TRIGGER_DECORATION;

  return (
    <>
      {renderTrigger ? (
        <Pressable
          ref={anchorRef}
          collapsable={false}
          disabled={disabled}
          onPress={handleTriggerPress}
          style={triggerStyle}
          accessibilityRole="button"
          accessibilityLabel={t("modelSelector.selectedModel", {
            model: browser.selectedModelLabel,
          })}
          testID="combined-model-selector"
        >
          {({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) =>
            renderTrigger({
              selectedModelLabel: browser.triggerLabel,
              onPress: handleTriggerPress,
              disabled,
              isOpen,
              hovered: Boolean(hovered),
              pressed,
            })
          }
        </Pressable>
      ) : (
        <ComboboxTrigger
          ref={anchorRef}
          collapsable={false}
          disabled={disabled}
          onPress={handleTriggerPress}
          style={triggerStyle}
          accessibilityRole="button"
          accessibilityLabel={t("modelSelector.selectedModel", {
            model: browser.selectedModelLabel,
          })}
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
            {browser.triggerLabel}
          </Text>
        </ComboboxTrigger>
      )}
      <Combobox
        options={EMPTY_COMBOBOX_OPTIONS}
        value=""
        onSelect={noop}
        open={isOpen}
        onOpenChange={handleOpenChange}
        anchorRef={anchorRef}
        desktopPlacement={desktopPlacement}
        desktopMinWidth={desktopMinWidth}
        desktopLockWidth
        desktopFixedHeight={browser.desktopFixedHeight}
        desktopChildrenScrollEnabled={false}
        header={browser.header}
        keyboard={browser.keyboard}
        mobileChildrenScrollEnabled={!browser.isProviderView || !isNative}
        mobileChildrenContentContainerStyle={styles.mobileBrowserContent}
      >
        <ModelBrowserDefaultOption
          defaultOption={defaultOption}
          searchQuery={browser.searchQuery}
          onPress={handleSelectDefault}
        />
        {selectorBody}
      </Combobox>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  mobileBrowserContent: {
    paddingHorizontal: 0,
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
  sheetLoadingState: {
    minHeight: 160,
    justifyContent: "center",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  sheetLoadingText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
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
