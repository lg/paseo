import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AgentProviderDefinition } from "@getpaseo/protocol/provider-manifest";
import type {
  AgentMode,
  AgentModelDefinition,
  AgentProvider,
  ProviderOptions,
  ProviderSnapshotEntry,
} from "@getpaseo/protocol/agent-types";
import { buildProviderDefinitions } from "@/utils/provider-definitions";
import {
  buildSelectableProviderSelectorProviders,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";
import { filterSelectableModels } from "@/provider-selection/model-catalog";
import { OptimisticFormPreferences } from "@/create-agent-preferences/optimistic-preferences";
import {
  applyAgentProfilePreferences,
  recordRecentModel,
  selectionMatchesHostDefault,
} from "@/create-agent-preferences/preferences";
import { useDaemonConfig } from "./use-daemon-config";
import { useProvidersSnapshot } from "./use-providers-snapshot";
import {
  useProjectFormPreferences,
  mergeProviderPreferences,
  type FormPreferences,
} from "./use-form-preferences";
import {
  resolveAgentForm,
  resolveEffectiveModel,
  normalizeSelectedModelId,
  resolveDefaultModelId,
  resolveThinkingOptionId,
  mergeSelectedComposerPreferences,
  buildProviderDefinitionMap,
  buildProviderDefinitionMapForStatuses,
  RESOLVABLE_PROVIDER_STATUSES,
  SELECTABLE_PROVIDER_STATUSES,
  type FormInitialValues,
  type FormState,
  type ProviderModelsByProvider,
} from "@/provider-selection/resolve-agent-form";
import { openAgentForm, type AgentFormCatalog } from "@/provider-selection/agent-form-store";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import type { MaterializedAgentProfile } from "@/agent-profiles";

export type { FormInitialValues } from "@/provider-selection/resolve-agent-form";

export interface UseAgentFormStateOptions {
  serverId: string | null;
  workingDir: string;
  /** Reads and records remembered choices for this project. See `buildProjectPreferenceScope`. */
  projectScope?: string | null;
  initialValues?: FormInitialValues;
  isVisible?: boolean;
  isCreateFlow?: boolean;
}

export interface UseAgentFormStateResult {
  selectedServerId: string | null;
  selectedProvider: AgentProvider | null;
  /** The provider as it is now, which a render may not have reached yet. */
  getSelectedProvider: () => AgentProvider | null;
  selectedMode: string;
  setModeFromUser: (modeId: string) => void;
  selectedModel: string;
  setModelFromUser: (modelId: string) => void;
  selectedThinkingOptionId: string;
  setThinkingOptionFromUser: (thinkingOptionId: string, retainedOptions?: ProviderOptions) => void;
  selectedSystemPrompt: string;
  workingDir: string;
  providerDefinitions: AgentProviderDefinition[];
  providerDefinitionMap: Map<AgentProvider, AgentProviderDefinition>;
  agentDefinition?: AgentProviderDefinition;
  allProviderEntries?: ProviderSnapshotEntry[];
  modeOptions: AgentMode[];
  availableModels: AgentModelDefinition[];
  allProviderModels: Map<string, AgentModelDefinition[]>;
  modelSelectorProviders: ProviderSelectorProvider[];
  isAllModelsLoading: boolean;
  isProviderModelsRefreshing: boolean;
  availableThinkingOptions: NonNullable<AgentModelDefinition["thinkingOptions"]>;
  isModelLoading: boolean;
  modelError: string | null;
  refreshProviderModels: (provider?: AgentProvider) => void;
  refetchProviderModelsIfStale: () => void;
  /** `false` when the provider is unknown or not ready. */
  setProviderAndModelFromUser: (provider: AgentProvider, modelId: string) => boolean;
  applyProfileFromUser: (profile: MaterializedAgentProfile) => void;
  clearProviderSelectionFromUser: () => void;
  workingDirIsEmpty: boolean;
  persistFormPreferences: () => Promise<void>;
}

const EMPTY_CATALOG: AgentFormCatalog = {
  selectableProviders: new Map(),
  models: new Map(),
  providerPreferences: () => undefined,
};

function resolveSelectedProviderModes(input: {
  selectedEntry: ProviderSnapshotEntry | null;
  provider: AgentProvider | null;
  providerDefinitionMap: Map<AgentProvider, AgentProviderDefinition>;
}): AgentMode[] {
  const { selectedEntry, provider, providerDefinitionMap } = input;
  if (selectedEntry?.modes) {
    return selectedEntry.modes;
  }
  if (provider) {
    return providerDefinitionMap.get(provider)?.modes ?? [];
  }
  return [];
}

function buildAllProviderModels(
  snapshotEntries: ProviderSnapshotEntry[] | undefined,
): Map<string, AgentModelDefinition[]> {
  const map = new Map<string, AgentModelDefinition[]>();
  for (const entry of snapshotEntries ?? []) {
    map.set(entry.provider, filterSelectableModels(entry.models ?? []) ?? []);
  }
  return map;
}

function buildProviderModelsByProvider(
  snapshotEntries: ProviderSnapshotEntry[] | undefined,
): ProviderModelsByProvider {
  const map: ProviderModelsByProvider = new Map();
  for (const entry of snapshotEntries ?? []) {
    map.set(
      entry.provider,
      entry.status === "ready" ? filterSelectableModels(entry.models ?? []) : null,
    );
  }
  return map;
}

async function persistProviderPreferences(input: {
  provider: AgentProvider;
  formState: FormState;
  availableModels: AgentModelDefinition[] | null;
  updatePreferences: (
    updates: Partial<FormPreferences> | ((current: FormPreferences) => FormPreferences),
  ) => Promise<FormPreferences>;
}): Promise<void> {
  const { provider, formState, availableModels, updatePreferences } = input;
  const resolvedModel = resolveEffectiveModel(availableModels, formState.model);
  const modelId = resolvedModel?.id ?? formState.model;
  await updatePreferences((current) =>
    mergeProviderPreferences({
      preferences: current,
      provider,
      updates: {
        model: modelId || undefined,
        mode: formState.modeId || undefined,
        ...(modelId && formState.thinkingOptionId
          ? { thinkingByModel: { [modelId]: formState.thinkingOptionId } }
          : {}),
      },
    }),
  );
}

function resolveHostDefaultModel(
  rawHostDefaultModel:
    | NonNullable<ReturnType<typeof useDaemonConfig>["config"]>["defaultModel"]
    | null
    | undefined,
  snapshotAllProviderModels: Map<string, AgentModelDefinition[]>,
) {
  if (!rawHostDefaultModel) return null;
  if (rawHostDefaultModel.model) return rawHostDefaultModel;
  const defaultModelId = resolveDefaultModelId(
    snapshotAllProviderModels.get(rawHostDefaultModel.provider) ?? null,
  );
  return defaultModelId ? { ...rawHostDefaultModel, model: defaultModelId } : rawHostDefaultModel;
}

function resolveAgentFormLoadingState(input: {
  selectedEntry: ProviderSnapshotEntry | null;
  isConnected: boolean;
  resolutionStatus: string;
  snapshotIsLoading: boolean;
  isPreferencesLoading: boolean;
  serverId: string | null;
  isDaemonConfigLoading: boolean;
}) {
  const selectedProviderIsLoading = input.selectedEntry?.status === "loading";
  const selectedProviderHasError =
    input.selectedEntry?.status === "error" || input.selectedEntry?.status === "unavailable";
  const isModelSelectionLoading =
    input.isConnected &&
    !selectedProviderHasError &&
    (input.resolutionStatus === "pending" || input.snapshotIsLoading || selectedProviderIsLoading);
  const isEffectivePreferencesLoading =
    input.isPreferencesLoading ||
    (input.isConnected && Boolean(input.serverId) && input.isDaemonConfigLoading);
  return { isModelSelectionLoading, isEffectivePreferencesLoading };
}

export function useAgentFormState(options: UseAgentFormStateOptions): UseAgentFormStateResult {
  const { serverId, initialValues, workingDir, isVisible = true, isCreateFlow = true } = options;
  const projectScope = options.projectScope ?? null;

  const {
    entries: snapshotEntries,
    isLoading: snapshotIsLoading,
    isRefreshing: snapshotIsRefreshing,
    error: snapshotError,
    refresh: refreshSnapshot,
    refetchIfStale: refetchSnapshotIfStale,
  } = useProvidersSnapshot(serverId, { cwd: workingDir });

  const isConnected = useHostRuntimeIsConnected(serverId ?? "");
  const { config: daemonConfig, isLoading: isDaemonConfigLoading } = useDaemonConfig(serverId);

  const allProviderEntries = useMemo(() => snapshotEntries ?? [], [snapshotEntries]);
  const snapshotAllProviderModels = useMemo(
    () => buildAllProviderModels(snapshotEntries),
    [snapshotEntries],
  );
  const rawHostDefaultModel = daemonConfig?.defaultModel ?? null;
  const hostDefaultModel = useMemo(
    () => resolveHostDefaultModel(rawHostDefaultModel, snapshotAllProviderModels),
    [rawHostDefaultModel, snapshotAllProviderModels],
  );
  const hostDefaultKey = useMemo(
    () => (hostDefaultModel ? JSON.stringify(hostDefaultModel) : null),
    [hostDefaultModel],
  );

  const {
    preferences,
    isLoading: isPreferencesLoading,
    updatePreferences,
    clearProjectOverride,
  } = useProjectFormPreferences(projectScope, hostDefaultModel);
  const preferenceOverlayRef = useRef(new OptimisticFormPreferences(preferences));

  useEffect(() => {
    preferenceOverlayRef.current.reconcile(preferences);
  }, [preferences]);

  const updateCurrentPreferences = useCallback(
    async (
      updates: Partial<FormPreferences> | ((current: FormPreferences) => FormPreferences),
    ): Promise<FormPreferences> => {
      const pendingId = preferenceOverlayRef.current.begin(updates);
      try {
        const persisted = await updatePreferences(updates);
        preferenceOverlayRef.current.commit(pendingId, persisted);
        return persisted;
      } catch (error) {
        preferenceOverlayRef.current.reject(pendingId);
        throw error;
      }
    },
    [updatePreferences],
  );

  // The store reads what the host offers when a command runs; each render publishes the latest.
  const catalogRef = useRef<AgentFormCatalog>(EMPTY_CATALOG);
  const [formStore] = useState(() => openAgentForm(() => catalogRef.current));
  const { form: formState, resolution } = useSyncExternalStore(
    formStore.subscribe,
    formStore.getState,
    formStore.getState,
  );
  const dispatch = formStore.dispatch;

  const snapshotProviderDefinitions = useMemo(
    () => buildProviderDefinitions(snapshotEntries),
    [snapshotEntries],
  );
  const snapshotProviderDefinitionMap = useMemo(
    () => buildProviderDefinitionMap(snapshotProviderDefinitions),
    [snapshotProviderDefinitions],
  );
  const snapshotResolvableProviderDefinitionMap = useMemo(
    () =>
      buildProviderDefinitionMapForStatuses({
        snapshotEntries,
        providerDefinitions: snapshotProviderDefinitions,
        statuses: RESOLVABLE_PROVIDER_STATUSES,
      }),
    [snapshotEntries, snapshotProviderDefinitions],
  );
  const snapshotSelectableProviderDefinitionMap = useMemo(() => {
    return buildProviderDefinitionMapForStatuses({
      snapshotEntries,
      providerDefinitions: snapshotProviderDefinitions,
      statuses: SELECTABLE_PROVIDER_STATUSES,
    });
  }, [snapshotEntries, snapshotProviderDefinitions]);
  const snapshotProviderModelsByProvider = useMemo(
    () => buildProviderModelsByProvider(snapshotEntries),
    [snapshotEntries],
  );
  const snapshotModelSelectorProviders = useMemo(
    () =>
      buildSelectableProviderSelectorProviders(snapshotEntries, {
        isConnected,
        selectedProvider: formState.provider || null,
      }),
    [snapshotEntries, isConnected, formState.provider],
  );
  const snapshotSelectedEntry = useMemo(
    () =>
      formState.provider
        ? ((snapshotEntries ?? []).find((entry) => entry.provider === formState.provider) ?? null)
        : null,
    [formState.provider, snapshotEntries],
  );
  const snapshotSelectedProviderModels = filterSelectableModels(
    snapshotSelectedEntry?.models ?? null,
  );
  const snapshotSelectedProviderModes = resolveSelectedProviderModes({
    selectedEntry: snapshotSelectedEntry,
    provider: formState.provider,
    providerDefinitionMap: snapshotProviderDefinitionMap,
  });
  const providerDefinitions = snapshotProviderDefinitions;
  const providerDefinitionMap = snapshotProviderDefinitionMap;
  const selectableProviderDefinitionMap = snapshotSelectableProviderDefinitionMap;
  const allProviderModels = snapshotAllProviderModels;
  catalogRef.current = {
    selectableProviders: selectableProviderDefinitionMap,
    models: allProviderModels,
    providerPreferences: (provider) =>
      preferenceOverlayRef.current.current().providerPreferences?.[provider],
  };
  const modelSelectorProviders = snapshotModelSelectorProviders;
  const availableModels = snapshotSelectedProviderModels;
  const modeOptions = snapshotSelectedProviderModes;
  const { isModelSelectionLoading, isEffectivePreferencesLoading } = resolveAgentFormLoadingState({
    selectedEntry: snapshotSelectedEntry,
    isConnected,
    resolutionStatus: resolution.status,
    snapshotIsLoading,
    isPreferencesLoading,
    serverId,
    isDaemonConfigLoading,
  });
  const isAllModelsLoading = isModelSelectionLoading;

  useEffect(() => {
    dispatch({
      type: "INPUTS_CHANGED",
      serverId,
      projectScope,
      hostDefaultKey,
      isVisible,
      isCreateFlow,
      isPreferencesLoading: isEffectivePreferencesLoading,
      hasSnapshot: snapshotEntries !== undefined,
      initialValues,
      preferences,
      providerModelsByProvider: snapshotProviderModelsByProvider,
      allowedProviderMap: snapshotResolvableProviderDefinitionMap,
    });
  }, [
    serverId,
    projectScope,
    hostDefaultKey,
    isVisible,
    isCreateFlow,
    isEffectivePreferencesLoading,
    snapshotEntries,
    initialValues,
    preferences,
    snapshotProviderModelsByProvider,
    snapshotResolvableProviderDefinitionMap,
    dispatch,
  ]);

  const matchesHostDefaultSelection = useCallback(
    (candidate: FormState): boolean => {
      if (!hostDefaultModel || !candidate.provider) {
        return false;
      }
      const models = allProviderModels.get(candidate.provider) ?? null;
      const defaultModelId = resolveDefaultModelId(models);
      const effectiveModel =
        resolveEffectiveModel(models, candidate.model)?.id ??
        (normalizeSelectedModelId(candidate.model) || defaultModelId);
      const providerDef = providerDefinitionMap.get(candidate.provider);
      const defaultModeId = providerDef?.defaultModeId ?? providerDef?.modes[0]?.id ?? "";
      const effectiveModeId = candidate.modeId.trim() || defaultModeId;
      const defaultThinkingOptionId = resolveThinkingOptionId({
        availableModels: models,
        modelId: hostDefaultModel.model || defaultModelId,
        requestedThinkingOptionId: "",
      });
      const effectiveThinkingOptionId =
        candidate.thinkingOptionId.trim() ||
        resolveThinkingOptionId({
          availableModels: models,
          modelId: effectiveModel,
          requestedThinkingOptionId: "",
        });
      return selectionMatchesHostDefault({
        selection: {
          provider: candidate.provider,
          model: effectiveModel,
          modeId: effectiveModeId,
          thinkingOptionId: effectiveThinkingOptionId,
        },
        hostDefaultModel,
        resolvedDefaults: {
          model: defaultModelId,
          modeId: defaultModeId,
          thinkingOptionId: defaultThinkingOptionId,
        },
      });
    },
    [allProviderModels, hostDefaultModel, providerDefinitionMap],
  );

  const setProviderAndModelFromUser = useCallback(
    (provider: AgentProvider, modelId: string): boolean => {
      if (!formStore.setProviderAndModel(provider, modelId)) return false;
      const nextForm = formStore.getState().form;
      const providerModels = allProviderModels.get(provider) ?? null;
      const nextModelId =
        normalizeSelectedModelId(modelId) || resolveDefaultModelId(providerModels);
      if (hostDefaultModel && projectScope && matchesHostDefaultSelection(nextForm)) {
        void clearProjectOverride((current) =>
          nextModelId ? recordRecentModel(current, { provider, modelId: nextModelId }) : current,
        );
        return true;
      }
      void updateCurrentPreferences((current) => {
        const merged = mergeSelectedComposerPreferences({
          preferences: current,
          provider,
          updates: {
            model: nextModelId || undefined,
            mode: nextForm.modeId || undefined,
            ...(nextModelId && nextForm.thinkingOptionId
              ? { thinkingByModel: { [nextModelId]: nextForm.thinkingOptionId } }
              : {}),
          },
        });
        return nextModelId ? recordRecentModel(merged, { provider, modelId: nextModelId }) : merged;
      });
      return true;
    },
    [
      allProviderModels,
      clearProjectOverride,
      formStore,
      hostDefaultModel,
      matchesHostDefaultSelection,
      projectScope,
      updateCurrentPreferences,
    ],
  );

  const clearProviderSelectionFromUser = useCallback(() => {
    dispatch({ type: "CLEAR_PROVIDER_SELECTION_FROM_USER" });
  }, [dispatch]);

  const applyProfileFromUser = useCallback(
    (profile: MaterializedAgentProfile) => {
      const provider = profile.provider as AgentProvider;
      if (!selectableProviderDefinitionMap.has(provider)) {
        return;
      }

      const formBefore = formStore.getState();
      const previousProvider = formBefore.form.provider;
      const providerDef = selectableProviderDefinitionMap.get(provider);
      const providerModels = allProviderModels.get(provider) ?? null;
      const providerPrefs = preferenceOverlayRef.current.current().providerPreferences?.[provider];
      const action = {
        type: "APPLY_PROFILE_FROM_USER" as const,
        provider,
        modelId: profile.modelId,
        modeId: profile.modeId,
        thinkingOptionId: profile.thinkingOptionId,
        systemPrompt: profile.systemPrompt,
        providerDef,
        providerModels,
        providerPrefs,
      };
      const nextState = resolveAgentForm(formBefore, action);
      const previousProviderModeIds = previousProvider
        ? (providerDefinitionMap.get(previousProvider)?.modes.map((mode) => mode.id) ?? [])
        : [];

      dispatch(action);
      if (hostDefaultModel && projectScope && matchesHostDefaultSelection(nextState.form)) {
        const model = nextState.form.model;
        void clearProjectOverride((current) =>
          model ? recordRecentModel(current, { provider, modelId: model }) : current,
        ).catch((error) => {
          console.warn("[useAgentFormState] persist profile preference failed", error);
        });
        return;
      }
      void updateCurrentPreferences((current) => {
        const { model, modeId, thinkingOptionId } = nextState.form;
        const applied = applyAgentProfilePreferences({
          preferences: current,
          previousProvider,
          previousProviderModeIds,
          provider,
          modelId: model,
          modeId,
          thinkingOptionId,
          options: profile.options,
        });
        return model ? recordRecentModel(applied, { provider, modelId: model }) : applied;
      }).catch((error) => {
        console.warn("[useAgentFormState] persist profile preference failed", error);
      });
    },
    [
      allProviderModels,
      clearProjectOverride,
      dispatch,
      formStore,
      hostDefaultModel,
      matchesHostDefaultSelection,
      projectScope,
      providerDefinitionMap,
      selectableProviderDefinitionMap,
      updateCurrentPreferences,
    ],
  );

  const setModeFromUser = useCallback(
    (modeId: string) => {
      dispatch({ type: "SET_MODE_FROM_USER", modeId });
      const nextForm = formStore.getState().form;
      const { provider } = nextForm;
      if (provider) {
        if (hostDefaultModel && projectScope && matchesHostDefaultSelection(nextForm)) {
          void clearProjectOverride();
          return;
        }
        void updateCurrentPreferences((current) =>
          mergeSelectedComposerPreferences({
            preferences: current,
            provider,
            updates: {
              mode: modeId || undefined,
            },
          }),
        );
      }
    },
    [
      clearProjectOverride,
      dispatch,
      formStore,
      hostDefaultModel,
      matchesHostDefaultSelection,
      projectScope,
      updateCurrentPreferences,
    ],
  );

  const setModelFromUser = useCallback(
    (modelId: string) => {
      formStore.setModel(modelId);
      const nextForm = formStore.getState().form;
      const { provider } = nextForm;
      if (provider) {
        const listed = allProviderModels.get(provider);
        const nextModelId =
          normalizeSelectedModelId(modelId) ||
          resolveDefaultModelId(listed?.length ? listed : null);
        if (hostDefaultModel && projectScope && matchesHostDefaultSelection(nextForm)) {
          void clearProjectOverride((current) =>
            nextModelId ? recordRecentModel(current, { provider, modelId: nextModelId }) : current,
          );
          return;
        }
        void updateCurrentPreferences((current) => {
          const merged = mergeSelectedComposerPreferences({
            preferences: current,
            provider,
            updates: {
              model: nextModelId || undefined,
              ...(nextModelId && nextForm.thinkingOptionId
                ? { thinkingByModel: { [nextModelId]: nextForm.thinkingOptionId } }
                : {}),
            },
          });
          return nextModelId
            ? recordRecentModel(merged, { provider, modelId: nextModelId })
            : merged;
        });
      }
    },
    [
      allProviderModels,
      clearProjectOverride,
      formStore,
      hostDefaultModel,
      matchesHostDefaultSelection,
      projectScope,
      updateCurrentPreferences,
    ],
  );

  const setThinkingOptionFromUser = useCallback(
    (thinkingOptionId: string, retainedOptions?: ProviderOptions) => {
      dispatch({ type: "SET_THINKING_OPTION_FROM_USER", thinkingOptionId });
      const nextForm = formStore.getState().form;
      const { provider, model: modelId } = nextForm;
      if (provider && modelId) {
        if (hostDefaultModel && projectScope && matchesHostDefaultSelection(nextForm)) {
          void clearProjectOverride();
          return;
        }
        void updateCurrentPreferences((current) =>
          mergeSelectedComposerPreferences({
            preferences: current,
            provider,
            updates: {
              thinkingByModel: {
                [modelId]: thinkingOptionId,
              },
              options: retainedOptions,
            },
          }),
        );
      }
    },
    [
      clearProjectOverride,
      dispatch,
      formStore,
      hostDefaultModel,
      matchesHostDefaultSelection,
      projectScope,
      updateCurrentPreferences,
    ],
  );

  const getSelectedProvider = useCallback(() => formStore.getState().form.provider, [formStore]);

  const refreshProviderModels = useCallback(
    (provider?: AgentProvider) => {
      void refreshSnapshot(provider ? [provider] : undefined);
    },
    [refreshSnapshot],
  );

  const refetchProviderModelsIfStale = useCallback(() => {
    refetchSnapshotIfStale(formState.provider);
  }, [formState.provider, refetchSnapshotIfStale]);

  const persistFormPreferences = useCallback(async () => {
    if (!formState.provider) {
      return;
    }
    if (hostDefaultModel && projectScope && matchesHostDefaultSelection(formState)) {
      await clearProjectOverride();
      return;
    }
    await persistProviderPreferences({
      provider: formState.provider,
      formState,
      availableModels,
      updatePreferences: updateCurrentPreferences,
    });
  }, [
    availableModels,
    clearProjectOverride,
    formState,
    hostDefaultModel,
    matchesHostDefaultSelection,
    projectScope,
    updateCurrentPreferences,
  ]);

  const agentDefinition = formState.provider
    ? providerDefinitionMap.get(formState.provider)
    : undefined;
  const effectiveModel = resolveEffectiveModel(availableModels, formState.model);
  const availableThinkingOptionsRaw = effectiveModel?.thinkingOptions;
  const availableThinkingOptions = useMemo(
    () => availableThinkingOptionsRaw ?? [],
    [availableThinkingOptionsRaw],
  );
  const isModelLoading = isModelSelectionLoading;
  const modelError = snapshotError;

  const workingDirIsEmpty = !workingDir.trim();

  return useMemo(
    () => ({
      selectedServerId: serverId,
      selectedProvider: formState.provider,
      getSelectedProvider,
      selectedMode: formState.modeId,
      setModeFromUser,
      selectedModel: formState.model,
      setModelFromUser,
      selectedThinkingOptionId: formState.thinkingOptionId,
      setThinkingOptionFromUser,
      selectedSystemPrompt: formState.systemPrompt,
      workingDir,
      providerDefinitions,
      providerDefinitionMap,
      agentDefinition,
      allProviderEntries,
      modeOptions,
      availableModels: availableModels ?? [],
      allProviderModels,
      modelSelectorProviders,
      isAllModelsLoading,
      isProviderModelsRefreshing: snapshotIsRefreshing,
      availableThinkingOptions,
      isModelLoading,
      modelError,
      refreshProviderModels,
      refetchProviderModelsIfStale,
      setProviderAndModelFromUser,
      applyProfileFromUser,
      clearProviderSelectionFromUser,
      workingDirIsEmpty,
      persistFormPreferences,
    }),
    [
      serverId,
      getSelectedProvider,
      formState.provider,
      formState.modeId,
      formState.model,
      formState.thinkingOptionId,
      formState.systemPrompt,
      workingDir,
      setModeFromUser,
      setModelFromUser,
      setThinkingOptionFromUser,
      providerDefinitions,
      providerDefinitionMap,
      agentDefinition,
      allProviderEntries,
      modeOptions,
      availableModels,
      allProviderModels,
      modelSelectorProviders,
      isAllModelsLoading,
      snapshotIsRefreshing,
      availableThinkingOptions,
      isModelLoading,
      modelError,
      refreshProviderModels,
      refetchProviderModelsIfStale,
      setProviderAndModelFromUser,
      applyProfileFromUser,
      clearProviderSelectionFromUser,
      workingDirIsEmpty,
      persistFormPreferences,
    ],
  );
}

export type CreateAgentInitialValues = FormInitialValues;
