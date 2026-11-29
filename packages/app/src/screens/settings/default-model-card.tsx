import { useCallback, useMemo } from "react";
import { View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { SFSymbol } from "sf-symbols-typescript";
import type { AgentProvider, ProviderSnapshotEntry } from "@getpaseo/protocol/agent-types";
import type { DefaultModelConfig } from "@getpaseo/protocol/messages";
import {
  getAgentModeIcon,
  getAgentModeOptionIcon,
  type AgentControlIcon,
} from "@/agent-controls/icons";
import { formatAgentModeLabel, formatThinkingOptionLabel } from "@/agent-controls/labels";
import { thinkingLevelIcon, thinkingLevelSymbol } from "@/agent-controls/thinking-level";
import { CombinedModelSelector } from "@/components/combined-model-selector";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { DensityIcon } from "@/components/ui/density-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { DropdownTrigger } from "@/components/ui/dropdown-trigger";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { filterSelectableModels, findModelByReference } from "@/provider-selection/model-catalog";
import { buildSelectableProviderSelectorProviders } from "@/provider-selection/provider-selection";
import {
  resolveDefaultModelId,
  resolveThinkingOptionId,
} from "@/provider-selection/resolve-agent-form";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { resolveProviderDefinition } from "@/utils/provider-definitions";

interface SelectOption {
  id: string;
  label: string;
  testID: string;
  icon?: AgentControlIcon;
  systemImage?: SFSymbol;
}

function DefaultModelOptionItem({
  option,
  selected,
  onSelect,
}: {
  option: SelectOption;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const handleSelect = useCallback(() => onSelect(option.id), [onSelect, option.id]);
  const leading = useMemo(
    () => (option.icon ? <DensityIcon icon={option.icon} size="md" color="foreground" /> : null),
    [option.icon],
  );
  return (
    <DropdownMenuItem
      selected={selected}
      leading={leading}
      systemImage={option.systemImage}
      onSelect={handleSelect}
      testID={option.testID}
    >
      {option.label}
    </DropdownMenuItem>
  );
}

function DefaultModelSelectRow({
  label,
  selectedValue,
  selectedLabel,
  selectedIcon,
  options,
  disabled,
  menuWidth,
  triggerTestID,
  onSelect,
}: {
  label: string;
  selectedValue: string;
  selectedLabel: string;
  selectedIcon: AgentControlIcon | null;
  options: readonly SelectOption[];
  disabled: boolean;
  menuWidth: number;
  triggerTestID: string;
  onSelect: (id: string) => void;
}) {
  const triggerLeading = useMemo(
    () =>
      selectedIcon ? (
        <DensityIcon icon={selectedIcon} size="md" color="foregroundMuted" />
      ) : undefined,
    [selectedIcon],
  );
  return (
    <SettingsRow label={label}>
      <DropdownMenu>
        <DropdownTrigger
          leading={triggerLeading}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${selectedLabel}`}
          testID={triggerTestID}
        >
          {selectedLabel}
        </DropdownTrigger>
        <DropdownMenuContent side="bottom" align="end" width={menuWidth}>
          {options.map((option) => (
            <DefaultModelOptionItem
              key={option.id}
              option={option}
              selected={option.id === selectedValue}
              onSelect={onSelect}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsRow>
  );
}

function resolveNextDefaultMode(
  entry: ProviderSnapshotEntry | null,
  current: DefaultModelConfig | null,
  provider: AgentProvider,
): string {
  const modes = entry?.modes ?? [];
  const preservedModeId =
    current?.provider === provider && current.modeId ? current.modeId : undefined;
  if (preservedModeId && modes.some((mode) => mode.id === preservedModeId)) {
    return preservedModeId;
  }
  return entry?.defaultModeId ?? modes[0]?.id ?? "";
}

function buildNextDefaultModel(input: {
  entries: readonly ProviderSnapshotEntry[] | undefined;
  current: DefaultModelConfig | null;
  provider: AgentProvider;
  modelId: string;
}): DefaultModelConfig {
  const entry = input.entries?.find((candidate) => candidate.provider === input.provider) ?? null;
  const models = filterSelectableModels(entry?.models ?? null);
  const resolvedModelId = input.modelId.trim() || resolveDefaultModelId(models);
  const requestedThinking =
    input.current?.provider === input.provider && (input.current.model ?? "") === resolvedModelId
      ? (input.current.thinkingOptionId ?? "")
      : "";
  const nextThinking = resolveThinkingOptionId({
    availableModels: models,
    modelId: resolvedModelId,
    requestedThinkingOptionId: requestedThinking,
  });
  const nextMode = resolveNextDefaultMode(entry, input.current, input.provider);
  return {
    provider: input.provider,
    ...(resolvedModelId ? { model: resolvedModelId } : {}),
    ...(nextThinking ? { thinkingOptionId: nextThinking } : {}),
    ...(nextMode ? { modeId: nextMode } : {}),
  };
}

function resolveDefaultModeId(
  defaultModel: DefaultModelConfig | null,
  modeOptions: readonly SelectOption[],
  providerDefaultModeId: string | null | undefined,
): string {
  if (!defaultModel || modeOptions.length === 0) return "";
  if (defaultModel.modeId && modeOptions.some((option) => option.id === defaultModel.modeId)) {
    return defaultModel.modeId;
  }
  return providerDefaultModeId ?? modeOptions[0]?.id ?? "";
}

function findOptionLabel(options: readonly SelectOption[], id: string, fallback: string): string {
  return options.find((option) => option.id === id)?.label ?? (id || fallback);
}

function buildSelectOptions<T>(
  items: readonly T[] | undefined,
  mapItem: (item: T) => SelectOption,
): SelectOption[] {
  return (items ?? []).map(mapItem);
}

function deriveDefaultModelOptions(input: {
  defaultModel: DefaultModelConfig | null;
  entries: ProviderSnapshotEntry[] | undefined;
  defaultModeLabel: string;
}) {
  const { defaultModel, entries, defaultModeLabel } = input;
  if (!defaultModel) {
    return {
      effectiveModelId: "",
      thinkingOptions: [] as SelectOption[],
      modeOptions: [] as SelectOption[],
      effectiveThinkingId: "",
      effectiveModeId: "",
      selectedThinkingLabel: "",
      selectedModeLabel: defaultModeLabel,
      selectedThinkingIcon: null as AgentControlIcon | null,
      selectedModeIcon: null as AgentControlIcon | null,
    };
  }
  const selectedEntry = entries?.find((entry) => entry.provider === defaultModel.provider) ?? null;
  const providerDefinition = resolveProviderDefinition(defaultModel.provider, entries);
  const providerDefinitions = providerDefinition ? [providerDefinition] : [];
  const availableModels = filterSelectableModels(selectedEntry?.models ?? null);
  const effectiveModelId = defaultModel.model || resolveDefaultModelId(availableModels);
  const effectiveModel = effectiveModelId
    ? findModelByReference(availableModels, effectiveModelId)
    : null;
  const rawThinkingOptions = effectiveModel?.thinkingOptions ?? [];
  const thinkingOptionIds = rawThinkingOptions.map((option) => option.id);
  const thinkingOptions = buildSelectOptions(rawThinkingOptions, (option) => ({
    id: option.id,
    label: formatThinkingOptionLabel(option),
    icon: thinkingLevelIcon(thinkingOptionIds, option.id),
    systemImage: thinkingLevelSymbol(thinkingOptionIds, option.id),
    testID: `host-default-model-thinking-option-${option.id}`,
  }));
  const modeOptions = buildSelectOptions(selectedEntry?.modes, (mode) => ({
    id: mode.id,
    label: formatAgentModeLabel(mode),
    icon: getAgentModeOptionIcon(defaultModel.provider, mode.id, providerDefinitions),
    testID: `host-default-model-mode-option-${mode.id}`,
  }));
  const effectiveThinkingId =
    thinkingOptions.length > 0
      ? resolveThinkingOptionId({
          availableModels,
          modelId: effectiveModelId,
          requestedThinkingOptionId: defaultModel.thinkingOptionId ?? "",
        })
      : "";
  const effectiveModeId = resolveDefaultModeId(
    defaultModel,
    modeOptions,
    selectedEntry?.defaultModeId,
  );
  return {
    effectiveModelId,
    thinkingOptions,
    modeOptions,
    effectiveThinkingId,
    effectiveModeId,
    selectedThinkingLabel: findOptionLabel(thinkingOptions, effectiveThinkingId, ""),
    selectedModeLabel: findOptionLabel(modeOptions, effectiveModeId, defaultModeLabel),
    selectedThinkingIcon:
      thinkingOptions.length > 0 ? thinkingLevelIcon(thinkingOptionIds, effectiveThinkingId) : null,
    selectedModeIcon:
      modeOptions.length > 0
        ? getAgentModeIcon(defaultModel.provider, effectiveModeId, providerDefinitions)
        : null,
  };
}

export function DefaultModelCard({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isConnected = useHostRuntimeIsConnected(serverId);
  const { config, patchConfig } = useDaemonConfig(serverId);
  const snapshot = useProvidersSnapshot(serverId);
  const defaultModel = config?.defaultModel ?? null;

  const mutation = useMutation({
    mutationFn: async (next: DefaultModelConfig | null) => {
      const result = await patchConfig({ defaultModel: next });
      if (!result) {
        throw new Error(t("workspace.terminal.hostDisconnected"));
      }
      return result;
    },
  });

  const providers = useMemo(
    () =>
      buildSelectableProviderSelectorProviders(snapshot.entries, {
        isConnected,
        selectedProvider: defaultModel?.provider ?? null,
      }),
    [defaultModel?.provider, isConnected, snapshot.entries],
  );

  const defaultModeLabel = t("settings.host.agents.defaultModel.defaultMode");
  const {
    effectiveModelId,
    thinkingOptions,
    modeOptions,
    effectiveThinkingId,
    effectiveModeId,
    selectedThinkingLabel,
    selectedModeLabel,
    selectedThinkingIcon,
    selectedModeIcon,
  } = useMemo(
    () =>
      deriveDefaultModelOptions({
        defaultModel,
        entries: snapshot.entries,
        defaultModeLabel,
      }),
    [defaultModeLabel, defaultModel, snapshot.entries],
  );

  const handleSelectModel = useCallback(
    (provider: AgentProvider, modelId: string) => {
      mutation.mutate(
        buildNextDefaultModel({
          entries: snapshot.entries,
          current: defaultModel,
          provider,
          modelId,
        }),
      );
    },
    [defaultModel, mutation, snapshot.entries],
  );

  const handleSelectThinking = useCallback(
    (thinkingOptionId: string) => {
      if (!defaultModel) return;
      mutation.mutate({
        ...defaultModel,
        ...(effectiveModelId ? { model: effectiveModelId } : {}),
        thinkingOptionId,
      });
    },
    [defaultModel, effectiveModelId, mutation],
  );

  const handleSelectMode = useCallback(
    (modeId: string) => {
      if (!defaultModel) return;
      mutation.mutate({
        ...defaultModel,
        ...(effectiveModelId ? { model: effectiveModelId } : {}),
        modeId,
      });
    },
    [defaultModel, effectiveModelId, mutation],
  );

  const handleClear = useCallback(() => {
    mutation.mutate(null);
  }, [mutation]);

  const handleSelectorOpen = useCallback(() => {
    snapshot.refetchIfStale(defaultModel?.provider);
  }, [defaultModel?.provider, snapshot]);

  const handleRetryProvider = useCallback(
    (provider: AgentProvider) => {
      void snapshot.refresh([provider]);
    },
    [snapshot],
  );

  if (!isConnected || !config) return null;

  return (
    <SettingsSection title={t("settings.host.agents.defaultModel.title")}>
      <SettingsCard testID="host-page-default-model-card">
        <SettingsRow
          label={t("settings.host.agents.defaultModel.title")}
          hint={t("settings.host.agents.defaultModel.hint")}
          error={mutation.error?.message}
        >
          <View style={styles.modelControl}>
            {defaultModel ? (
              <Button
                variant="ghost"
                size="sm"
                onPress={handleClear}
                disabled={mutation.isPending}
                testID="host-default-model-clear"
              >
                {t("settings.host.agents.defaultModel.clear")}
              </Button>
            ) : null}
            <CombinedModelSelector
              providers={providers}
              selectedProvider={defaultModel?.provider ?? ""}
              selectedModel={effectiveModelId}
              onSelect={handleSelectModel}
              isLoading={snapshot.isLoading || snapshot.isFetching}
              onOpen={handleSelectorOpen}
              onRetryProvider={handleRetryProvider}
              isRetryingProvider={snapshot.isRefreshing}
              disabled={mutation.isPending}
              serverId={serverId}
              desktopPlacement="bottom-start"
              desktopMinWidth={360}
            />
          </View>
        </SettingsRow>
        {defaultModel && thinkingOptions.length > 0 ? (
          <DefaultModelSelectRow
            label={t("settings.host.agents.defaultModel.thinking")}
            selectedValue={effectiveThinkingId}
            selectedLabel={selectedThinkingLabel}
            selectedIcon={selectedThinkingIcon}
            options={thinkingOptions}
            disabled={mutation.isPending}
            menuWidth={200}
            triggerTestID="host-default-model-thinking-trigger"
            onSelect={handleSelectThinking}
          />
        ) : null}
        {defaultModel && modeOptions.length > 0 ? (
          <DefaultModelSelectRow
            label={t("settings.host.agents.defaultModel.mode")}
            selectedValue={effectiveModeId}
            selectedLabel={selectedModeLabel}
            selectedIcon={selectedModeIcon}
            options={modeOptions}
            disabled={mutation.isPending}
            menuWidth={220}
            triggerTestID="host-default-model-mode-trigger"
            onSelect={handleSelectMode}
          />
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}

const styles = StyleSheet.create((theme) => ({
  modelControl: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
}));
