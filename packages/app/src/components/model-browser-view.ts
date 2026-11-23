import type { RecentModelPreference } from "@/create-agent-preferences/preferences";
import {
  filterAndRankModelRows,
  getAllProviderModelRows,
  getProviderModelRows,
  type ProviderSelectionModelRow,
  type ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";

export const MAX_RECENT_MODELS = 3;
export const MIN_PROVIDER_MODELS_FOR_RECENT = 5;

export type ModelBrowserView =
  | { kind: "all" }
  | { kind: "provider"; providerId: string; providerLabel: string };

export function resolveModelBrowserScrolling({
  isNative,
  isCompact,
}: {
  isNative: boolean;
  isCompact: boolean;
}): "sheet" | "independent" {
  return isNative && isCompact ? "sheet" : "independent";
}

/** A profile's model reference; used to match profiles back to model rows. */
export interface ModelProfileRef {
  provider: string;
  modelId: string;
}

/**
 * Groups profiles by `provider:modelId`, skipping profiles that name no model.
 * Pure so the model browser can test it apart from the component tree.
 */
export function groupProfilesByProviderModel<T extends ModelProfileRef>(
  refs: readonly T[],
): Map<string, T[]> {
  const lookup = new Map<string, T[]>();
  for (const ref of refs) {
    const modelId = ref.modelId.trim();
    if (!modelId) {
      continue;
    }
    const key = `${ref.provider}:${modelId}`;
    const existing = lookup.get(key);
    if (existing) {
      existing.push(ref);
    } else {
      lookup.set(key, [ref]);
    }
  }
  return lookup;
}

/** What the root view shows: the provider drill-down, or ranked cross-provider results. */
export type ModelBrowserAllView =
  | { kind: "browse" }
  | { kind: "searchResults"; rows: ProviderSelectionModelRow[] }
  | { kind: "noSearchMatches" };

export function resolveModelBrowserAllView({
  providers,
  normalizedQuery,
  isSearchFocused,
}: {
  providers: ProviderSelectorProvider[];
  normalizedQuery: string;
  isSearchFocused: boolean;
}): ModelBrowserAllView {
  if (!normalizedQuery && !isSearchFocused) {
    return { kind: "browse" };
  }
  const allRows = getAllProviderModelRows(providers);
  const rows = normalizedQuery ? filterAndRankModelRows(allRows, normalizedQuery) : allRows;
  if (rows.length === 0) {
    return { kind: "noSearchMatches" };
  }
  return { kind: "searchResults", rows };
}

/**
 * Resolves stored recent model refs against the live provider catalog, preserving
 * most-recently-used order while skipping missing, unavailable, or duplicate entries.
 */
export function resolveRecentModelRows({
  providers,
  recentModels,
  providerId,
  limit = MAX_RECENT_MODELS,
}: {
  providers: readonly ProviderSelectorProvider[];
  recentModels: readonly RecentModelPreference[];
  providerId?: string;
  limit?: number;
}): ProviderSelectionModelRow[] {
  if (recentModels.length === 0 || limit <= 0) {
    return [];
  }

  const catalogByKey = new Map<string, ProviderSelectionModelRow>();
  for (const provider of providers) {
    if (providerId && provider.id !== providerId) {
      continue;
    }
    for (const row of getProviderModelRows(provider)) {
      if (!row.modelId.trim()) {
        continue;
      }
      catalogByKey.set(`${row.provider}:${row.modelId}`, row);
    }
  }

  const resolved: ProviderSelectionModelRow[] = [];
  const seen = new Set<string>();
  for (const entry of recentModels) {
    if (providerId && entry.provider !== providerId) {
      continue;
    }
    const key = `${entry.provider}:${entry.modelId}`;
    if (seen.has(key)) {
      continue;
    }
    const row = catalogByKey.get(key);
    if (!row) {
      continue;
    }
    seen.add(key);
    resolved.push(row);
    if (resolved.length >= limit) {
      break;
    }
  }

  return resolved;
}

/**
 * Inside a single-provider model list, only pin a Recent section when the list is
 * long enough that repeating the top models actually saves scrolling.
 */
export function shouldShowProviderRecentModels({
  providerModelCount,
  recentCount,
}: {
  providerModelCount: number;
  recentCount: number;
}): boolean {
  return recentCount > 0 && providerModelCount >= MIN_PROVIDER_MODELS_FOR_RECENT;
}

/** Where the picker lands when it opens. A sole provider skips the redundant root view. */
export function resolveInitialModelBrowserView({
  providers,
  selectedProvider,
  selectedModel,
  hasProfiles,
  hasRecentModels,
}: {
  providers: ProviderSelectorProvider[];
  selectedProvider: string;
  selectedModel: string;
  hasProfiles: boolean;
  hasRecentModels: boolean;
}): ModelBrowserView {
  const singleProvider = providers.length === 1 ? providers[0] : undefined;
  if (singleProvider) {
    return {
      kind: "provider",
      providerId: singleProvider.id,
      providerLabel: singleProvider.label,
    };
  }

  if (hasProfiles || hasRecentModels) {
    return { kind: "all" };
  }

  if (selectedProvider.length > 0 && selectedModel.length > 0) {
    const provider = providers.find((entry) => entry.id === selectedProvider);
    if (provider) {
      return { kind: "provider", providerId: provider.id, providerLabel: provider.label };
    }
  }

  return { kind: "all" };
}
