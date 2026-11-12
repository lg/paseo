import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { AgentProvider, AgentSessionConfig } from "@getpaseo/protocol/agent-types";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { mergeProviderPreferences, useProjectFormPreferences } from "./use-form-preferences";
import { checkDraftFeatureValue } from "./check-draft-feature-value";
import {
  applyFeatureValues,
  pruneFeatureValues,
  resolveFeatureValues,
} from "./feature-preferences";

const EMPTY_VALUES: Record<string, unknown> = {};

type DraftFeatureConfig = Pick<
  AgentSessionConfig,
  "provider" | "cwd" | "modeId" | "model" | "thinkingOptionId"
>;

export function useDraftAgentFeatures(input: {
  serverId: string | null | undefined;
  provider: AgentProvider | null;
  cwd: string | null | undefined;
  projectScope?: string | null;
  modeId: string | null | undefined;
  modelId: string | null | undefined;
  thinkingOptionId: string | null | undefined;
  initialFeatureValues?: Record<string, unknown>;
}) {
  const { t } = useTranslation();
  const { serverId, provider, cwd, modeId, modelId, thinkingOptionId, initialFeatureValues } =
    input;
  // Values picked on this draft belong to the provider they were picked for. A profile that
  // switches provider sets both at once, so its values must outlive the switch, while values
  // picked for the previous provider must not carry over.
  const [localFeatures, setLocalFeatures] = useState<{
    provider: AgentProvider | null;
    values: Record<string, unknown>;
  }>(() => ({ provider: input.provider ?? null, values: initialFeatureValues ?? {} }));
  const client = useHostRuntimeClient(serverId ?? "");
  const isConnected = useHostRuntimeIsConnected(serverId ?? "");
  const { preferences, updatePreferences } = useProjectFormPreferences(input.projectScope ?? null);
  const normalizedCwd = cwd?.trim() || "";
  const normalizedProvider = provider ?? null;
  const localFeatureValues = useMemo(
    () =>
      localFeatures.provider === null || localFeatures.provider === normalizedProvider
        ? localFeatures.values
        : EMPTY_VALUES,
    [localFeatures, normalizedProvider],
  );
  // Values set before the draft had a provider belong to the first one it gets.
  useEffect(() => {
    if (normalizedProvider === null) return;
    setLocalFeatures((current) =>
      current.provider === null ? { ...current, provider: normalizedProvider } : current,
    );
  }, [normalizedProvider]);
  const persistedFeatureValues = useMemo(
    () => (provider ? (preferences.providerPreferences?.[provider]?.featureValues ?? {}) : {}),
    [preferences.providerPreferences, provider],
  );

  const draftConfig = useMemo<DraftFeatureConfig | null>(() => {
    if (!normalizedProvider || !normalizedCwd) {
      return null;
    }

    return {
      provider: normalizedProvider,
      cwd: normalizedCwd,
      ...(modeId ? { modeId } : {}),
      ...(modelId ? { model: modelId } : {}),
      ...(thinkingOptionId ? { thinkingOptionId } : {}),
    };
  }, [modeId, modelId, normalizedCwd, normalizedProvider, thinkingOptionId]);

  const featuresQuery = useQuery({
    queryKey: [
      "providerFeatures",
      serverId ?? null,
      normalizedProvider,
      normalizedCwd || null,
      modeId ?? null,
      modelId ?? null,
      thinkingOptionId ?? null,
    ],
    enabled: Boolean(serverId && client && isConnected && draftConfig),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (!client || !draftConfig) {
        throw new Error(t("workspace.terminal.hostDisconnected"));
      }
      const payload = await client.listProviderFeatures(draftConfig);
      if (payload.error) {
        throw new Error(payload.error);
      }
      return payload.features ?? [];
    },
  });
  const availableFeaturesRaw = featuresQuery.data;
  const availableFeatures = useMemo(() => availableFeaturesRaw ?? [], [availableFeaturesRaw]);
  const featureValues = useMemo(
    () =>
      resolveFeatureValues({
        features: availableFeatures,
        persistedFeatureValues,
        localFeatureValues,
      }),
    [availableFeatures, localFeatureValues, persistedFeatureValues],
  );

  const features = useMemo(() => {
    return applyFeatureValues(availableFeatures, featureValues);
  }, [availableFeatures, featureValues]);

  useEffect(() => {
    if (availableFeaturesRaw === undefined) {
      return;
    }
    const next = pruneFeatureValues(localFeatureValues, availableFeatures);
    if (next !== localFeatureValues) {
      setLocalFeatures({ provider: normalizedProvider, values: next });
    }
  }, [availableFeatures, availableFeaturesRaw, localFeatureValues, normalizedProvider]);

  const effectiveFeatureValues = Object.keys(featureValues).length > 0 ? featureValues : undefined;
  const storeFeatureValue = useCallback(
    (featureId: string, value: unknown) => {
      setLocalFeatures((current) => {
        const values =
          current.provider === null || current.provider === normalizedProvider
            ? current.values
            : EMPTY_VALUES;
        if (Object.is(values[featureId], value)) {
          return current;
        }

        return { provider: normalizedProvider, values: { ...values, [featureId]: value } };
      });
      if (!provider) {
        return;
      }
      void updatePreferences((current) =>
        mergeProviderPreferences({
          preferences: current,
          provider,
          updates: {
            featureValues: {
              [featureId]: value,
            },
          },
        }),
      ).catch((error) => {
        console.warn("[useDraftAgentFeatures] persist feature preference failed", error);
      });
    },
    [normalizedProvider, provider, updatePreferences],
  );

  // A caller that passes onError shows a rejected value itself, so only it gets the daemon check.
  // The toggle turns on right away and goes back off if the daemon rejects it. Returns the check.
  const setFeatureValue = useCallback(
    (
      featureId: string,
      value: unknown,
      onError?: (message: string) => void,
    ): Promise<void> | undefined => {
      storeFeatureValue(featureId, value);
      if (value !== true || !onError || !client || !draftConfig) {
        return undefined;
      }
      return (async () => {
        const error = await checkDraftFeatureValue({ client, draftConfig, featureId, value });
        if (error !== null) {
          storeFeatureValue(featureId, false);
          onError(error);
        }
      })();
    },
    [client, draftConfig, storeFeatureValue],
  );

  const applyProfileFeatureValues = useCallback(
    (profileProvider: AgentProvider, values: Record<string, unknown>) => {
      setLocalFeatures({ provider: profileProvider, values });
    },
    [],
  );

  return {
    features,
    featureValues: effectiveFeatureValues,
    isLoading: featuresQuery.isLoading,
    setFeatureValue,
    applyProfileFeatureValues,
  };
}
