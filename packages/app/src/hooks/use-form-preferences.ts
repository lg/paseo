import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DefaultModelConfig } from "@getpaseo/protocol/messages";
import {
  DEFAULT_FORM_PREFERENCES,
  applyProjectPreferenceUpdate,
  clearProjectModelOverride,
  mergeProviderPreferences,
  resolveProjectPreferences,
  type FormPreferences,
  type ProviderPreferences,
} from "@/create-agent-preferences/preferences";
import {
  createAgentPreferencesService,
  type FormPreferenceUpdate,
} from "@/create-agent-preferences/service";

const FORM_PREFERENCES_QUERY_KEY = ["form-preferences"];

export type { FormPreferences, ProviderPreferences };

export { mergeProviderPreferences };

async function loadFormPreferences(): Promise<FormPreferences> {
  return createAgentPreferencesService.load();
}

export interface UseFormPreferencesReturn {
  preferences: FormPreferences;
  isLoading: boolean;
  updatePreferences: (updates: FormPreferenceUpdate) => Promise<FormPreferences>;
}

export function useFormPreferences(): UseFormPreferencesReturn {
  const queryClient = useQueryClient();
  const { data, isPending } = useQuery({
    queryKey: FORM_PREFERENCES_QUERY_KEY,
    queryFn: loadFormPreferences,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const preferences = data ?? DEFAULT_FORM_PREFERENCES;

  const updatePreferences = useCallback(
    async (updates: FormPreferenceUpdate) => {
      const next = await createAgentPreferencesService.update(updates);
      queryClient.setQueryData<FormPreferences>(FORM_PREFERENCES_QUERY_KEY, next);
      return next;
    },
    [queryClient],
  );

  return {
    preferences,
    isLoading: isPending,
    updatePreferences,
  };
}

// Preferences as seen from one project: reads include the project's remembered
// choices (falling back to the host default when set) and writes record them.
// A null scope reads and writes the global ones.
export function useProjectFormPreferences(
  projectScope: string | null,
  hostDefaultModel?: DefaultModelConfig | null,
): UseFormPreferencesReturn & {
  clearProjectOverride: (updates?: FormPreferenceUpdate) => Promise<FormPreferences>;
} {
  const { preferences, isLoading, updatePreferences } = useFormPreferences();
  const projectPreferences = useMemo(
    () => resolveProjectPreferences(preferences, projectScope, hostDefaultModel),
    [hostDefaultModel, preferences, projectScope],
  );
  const updateProjectPreferences = useCallback(
    async (updates: FormPreferenceUpdate) =>
      resolveProjectPreferences(
        await updatePreferences((current) =>
          applyProjectPreferenceUpdate(current, projectScope, updates, hostDefaultModel),
        ),
        projectScope,
        hostDefaultModel,
      ),
    [hostDefaultModel, projectScope, updatePreferences],
  );
  const clearProjectOverride = useCallback(
    async (updates?: FormPreferenceUpdate) =>
      resolveProjectPreferences(
        await updatePreferences((current) => {
          const cleared = clearProjectModelOverride(current, projectScope);
          if (!updates) return cleared;
          const next =
            typeof updates === "function" ? updates(cleared) : { ...cleared, ...updates };
          return {
            ...cleared,
            ...(next.recentModels !== undefined ? { recentModels: next.recentModels } : {}),
            ...(next.favoriteModels !== undefined ? { favoriteModels: next.favoriteModels } : {}),
          };
        }),
        projectScope,
        hostDefaultModel,
      ),
    [hostDefaultModel, projectScope, updatePreferences],
  );
  return {
    preferences: projectPreferences,
    isLoading,
    updatePreferences: updateProjectPreferences,
    clearProjectOverride,
  };
}
