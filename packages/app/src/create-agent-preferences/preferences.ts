import { z } from "zod";
import type { AgentProvider } from "@getpaseo/protocol/agent-types";
import type { DefaultModelConfig } from "@getpaseo/protocol/messages";
import type { FormPreferenceUpdate } from "./service";

const optionsSchema = z.record(z.string(), z.json());

export interface ProviderPreferences {
  model?: string;
  mode?: string;
  thinkingByModel?: Record<string, string>;
  /** Last-used values of the provider's option controls, by option key. */
  options?: Record<string, unknown>;
}

// What was last picked in one project.
export interface ProjectPreferences {
  provider?: string;
  modelByProvider?: Record<string, string>;
  modeByProvider?: Record<string, string>;
  thinkingByModel?: Record<string, string>;
  featureValuesByProvider?: Record<string, Record<string, unknown>>;
  isolation?: "local" | "worktree";
}

export type LaunchTarget = { kind: "chat" } | { kind: "terminal"; profileId: string };

export interface RecentModelPreference {
  provider: string;
  modelId: string;
}

export const MAX_STORED_RECENT_MODELS = 12;

export interface FormPreferences {
  provider?: string;
  providerPreferences?: Record<string, ProviderPreferences>;
  favoriteModels?: Array<{ provider: string; modelId: string }>;
  recentModels?: RecentModelPreference[];
  isolation?: "local" | "worktree";
  launchTarget?: LaunchTarget;
  projectPreferences?: Record<string, ProjectPreferences>;
}

// COMPAT(providerOptionControls): added in v0.15.0, remove after 2027-05-01. Preferences written
// before the rename stored the same record as `featureValues`.
function renameLegacyFeatureValues(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("featureValues" in value)) return value;
  const { featureValues, ...rest } = value as { featureValues: unknown } & Record<string, unknown>;
  return "options" in rest ? rest : { ...rest, options: featureValues };
}

const providerPreferencesSchema: z.ZodType<ProviderPreferences> = z.preprocess(
  renameLegacyFeatureValues,
  z.strictObject({
    model: z.string().optional(),
    mode: z.string().optional(),
    thinkingByModel: z.record(z.string(), z.string()).optional(),
    options: optionsSchema.optional(),
  }),
);

// COMPAT(featureValues): added in v0.15.0, remove after 2027-05-01. Codex took `fast_mode`
// before `service_tier`; the daemon converts the option on every agent and profile it touches,
// and this is the one place the app reads a remembered value without the daemon in between. Keyed
// on the built-in provider id: a custom provider extending Codex keeps the old key and the daemon
// still converts it on create.
function convertLegacyCodexOptions(
  preferences: Record<string, ProviderPreferences>,
): Record<string, ProviderPreferences> {
  const codex = preferences.codex;
  if (!codex?.options || !("fast_mode" in codex.options)) return preferences;
  const { fast_mode: legacy, ...rest } = codex.options;
  const options =
    "service_tier" in rest || typeof legacy !== "boolean"
      ? rest
      : { ...rest, service_tier: legacy ? "fast" : "default" };
  return { ...preferences, codex: { ...codex, options } };
}

const projectPreferencesSchema: z.ZodType<ProjectPreferences> = z.strictObject({
  provider: z.string().optional(),
  modelByProvider: z.record(z.string(), z.string()).optional(),
  modeByProvider: z.record(z.string(), z.string()).optional(),
  thinkingByModel: z.record(z.string(), z.string()).optional(),
  featureValuesByProvider: z.record(z.string(), optionsSchema).optional(),
  isolation: z.enum(["local", "worktree"]).optional(),
});

const launchTargetSchema: z.ZodType<LaunchTarget> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("chat") }),
  z.strictObject({ kind: z.literal("terminal"), profileId: z.string() }),
]);

const recentModelPreferenceSchema: z.ZodType<RecentModelPreference> = z.strictObject({
  provider: z.string(),
  modelId: z.string(),
});

export const FormPreferencesSchema = z.strictObject({
  provider: z.string().optional(),
  providerPreferences: z
    .record(z.string(), providerPreferencesSchema)
    .transform(convertLegacyCodexOptions)
    .optional(),
  // COMPAT(agentProfileFavoriteMigration): favourites were removed in v0.3.2.
  // Keep the legacy payload alive until every capable host has had a chance to
  // import it; ordinary preference writes must not erase it first.
  favoriteModels: z.array(recentModelPreferenceSchema).optional(),
  recentModels: z.array(recentModelPreferenceSchema).optional(),
  isolation: z.enum(["local", "worktree"]).optional(),
  // What the New workspace composer submits to: the chat agent (default) or a
  // terminal profile. See `@/new-workspace-launch` for resolution/fallback.
  launchTarget: launchTargetSchema.optional(),
  // Keyed by `buildProjectPreferenceScope`.
  projectPreferences: z.record(z.string(), projectPreferencesSchema).optional(),
}) satisfies z.ZodType<FormPreferences>;

const LegacyProviderPreferencesSchema = z.strictObject({
  model: z.string().optional(),
  mode: z.string().optional(),
  thinkingOptionId: z.string().optional(),
});

const LegacyFormPreferencesSchema = z
  .strictObject({
    workingDir: z.string().optional(),
    provider: z.string().optional(),
    serverId: z.string().optional(),
    providerPreferences: z.record(z.string(), LegacyProviderPreferencesSchema).optional(),
  })
  .transform(({ provider, providerPreferences }): FormPreferences => {
    const migratedProviderPreferences: Record<string, ProviderPreferences> = {};
    for (const [providerId, legacy] of Object.entries(providerPreferences ?? {})) {
      const model = legacy.model;
      migratedProviderPreferences[providerId] = {
        ...(model !== undefined ? { model } : {}),
        ...(legacy.mode !== undefined ? { mode: legacy.mode } : {}),
        ...(model !== undefined && legacy.thinkingOptionId !== undefined
          ? { thinkingByModel: { [model]: legacy.thinkingOptionId } }
          : {}),
      };
    }
    return {
      ...(provider !== undefined ? { provider } : {}),
      ...(providerPreferences !== undefined
        ? { providerPreferences: migratedProviderPreferences }
        : {}),
    };
  });

export const StoredFormPreferencesSchema: z.ZodType<FormPreferences> = z.union([
  FormPreferencesSchema,
  LegacyFormPreferencesSchema,
]);

export const DEFAULT_FORM_PREFERENCES: FormPreferences = {};

export function parseFormPreferences(value: unknown): FormPreferences {
  const result = StoredFormPreferencesSchema.safeParse(value);
  return result.success ? result.data : DEFAULT_FORM_PREFERENCES;
}

export function buildProjectPreferenceScope(
  serverId: string | null,
  projectId: string | null | undefined,
): string | null {
  return serverId && projectId ? `${serverId}:${projectId}` : null;
}

function buildHostDefaultFormPreferences(
  preferences: FormPreferences,
  hostDefaultModel: DefaultModelConfig,
): FormPreferences {
  const existingProviderPrefs = preferences.providerPreferences?.[hostDefaultModel.provider];
  const defaultProviderPrefs: ProviderPreferences = {
    ...(existingProviderPrefs?.options ? { options: existingProviderPrefs.options } : {}),
    ...(hostDefaultModel.model ? { model: hostDefaultModel.model } : {}),
    ...(hostDefaultModel.modeId ? { mode: hostDefaultModel.modeId } : {}),
    ...(hostDefaultModel.model && hostDefaultModel.thinkingOptionId
      ? { thinkingByModel: { [hostDefaultModel.model]: hostDefaultModel.thinkingOptionId } }
      : {}),
  };
  return {
    ...preferences,
    provider: hostDefaultModel.provider,
    providerPreferences: {
      ...preferences.providerPreferences,
      [hostDefaultModel.provider]: defaultProviderPrefs,
    },
  };
}

function mergeProjectProviderPreferences(
  globalPrefs: ProviderPreferences | undefined,
  project: ProjectPreferences,
  provider: string,
): ProviderPreferences {
  const global = globalPrefs ?? {};
  const model = project.modelByProvider?.[provider] ?? global.model;
  const mode = project.modeByProvider?.[provider] ?? global.mode;
  const featureValues = project.featureValuesByProvider?.[provider];
  const thinkingByModel = project.thinkingByModel
    ? { ...global.thinkingByModel, ...project.thinkingByModel }
    : global.thinkingByModel;
  return {
    ...global,
    ...(model !== undefined ? { model } : {}),
    ...(mode !== undefined ? { mode } : {}),
    ...(thinkingByModel !== undefined ? { thinkingByModel } : {}),
    ...(featureValues ? { options: { ...global.options, ...featureValues } } : {}),
  };
}

// What the composer reads in a project: the project's remembered non-default
// choices if set, otherwise the host's default model (when configured),
// otherwise the last choice made anywhere.
export function resolveProjectPreferences(
  preferences: FormPreferences,
  scope: string | null,
  hostDefaultModel?: DefaultModelConfig | null,
): FormPreferences {
  const project = scope ? preferences.projectPreferences?.[scope] : undefined;
  if (!project?.provider && hostDefaultModel?.provider) {
    return buildHostDefaultFormPreferences(preferences, hostDefaultModel);
  }
  if (!project) {
    return preferences;
  }
  const providerPreferences = { ...preferences.providerPreferences };
  const providers = new Set([
    ...(project.provider ? [project.provider] : []),
    ...Object.keys(project.modelByProvider ?? {}),
    ...Object.keys(project.modeByProvider ?? {}),
    ...Object.keys(project.featureValuesByProvider ?? {}),
  ]);
  for (const provider of providers) {
    providerPreferences[provider] = mergeProjectProviderPreferences(
      providerPreferences[provider],
      project,
      provider,
    );
  }
  return {
    ...preferences,
    provider: project.provider ?? preferences.provider,
    providerPreferences,
  };
}

export function clearProjectModelOverride(
  preferences: FormPreferences,
  scope: string | null,
): FormPreferences {
  if (!scope) {
    return preferences;
  }
  const project = preferences.projectPreferences?.[scope];
  if (!project) {
    return preferences;
  }
  const nextProject: ProjectPreferences =
    project.isolation !== undefined ? { isolation: project.isolation } : {};
  const nextProjectPreferences = withEntry(
    preferences.projectPreferences,
    scope,
    Object.keys(nextProject).length > 0 ? nextProject : undefined,
  );
  if (nextProjectPreferences === undefined) {
    const { projectPreferences: _removed, ...rest } = preferences;
    return rest;
  }
  return {
    ...preferences,
    projectPreferences: nextProjectPreferences,
  };
}

export function selectionMatchesHostDefault(args: {
  selection: {
    provider: string;
    model: string;
    modeId: string;
    thinkingOptionId: string;
  };
  hostDefaultModel: DefaultModelConfig;
  resolvedDefaults: {
    model: string;
    modeId: string;
    thinkingOptionId: string;
  };
}): boolean {
  const { selection, hostDefaultModel, resolvedDefaults } = args;
  if (selection.provider !== hostDefaultModel.provider) {
    return false;
  }
  const expectedModel = hostDefaultModel.model?.trim() || resolvedDefaults.model;
  const expectedMode = hostDefaultModel.modeId?.trim() || resolvedDefaults.modeId;
  const expectedThinking =
    hostDefaultModel.thinkingOptionId?.trim() || resolvedDefaults.thinkingOptionId;
  return (
    selection.model === expectedModel &&
    selection.modeId === expectedMode &&
    selection.thinkingOptionId === expectedThinking
  );
}

function withEntry<T>(
  record: Record<string, T> | undefined,
  key: string,
  value: T | undefined,
): Record<string, T> | undefined {
  const { [key]: _previous, ...rest } = record ?? {};
  const next = value === undefined ? rest : { ...rest, [key]: value };
  return Object.keys(next).length > 0 ? next : undefined;
}

function withProjectEntry(
  preferences: FormPreferences,
  scope: string,
  update: (current: ProjectPreferences) => ProjectPreferences,
): FormPreferences {
  return {
    ...preferences,
    projectPreferences: {
      ...preferences.projectPreferences,
      [scope]: update(preferences.projectPreferences?.[scope] ?? {}),
    },
  };
}

// Applies an update to the global preferences, so new projects inherit it, and
// records the resulting provider, model, mode, thinking and feature values for the project.
export function applyProjectPreferenceUpdate(
  preferences: FormPreferences,
  scope: string | null,
  update: FormPreferenceUpdate,
  hostDefaultModel?: DefaultModelConfig | null,
): FormPreferences {
  const apply = (current: FormPreferences) =>
    typeof update === "function" ? update(current) : { ...current, ...update };
  const next = apply(preferences);
  if (!scope) {
    return next;
  }
  const view = apply(resolveProjectPreferences(preferences, scope, hostDefaultModel));
  const provider = view.provider;
  if (!provider) {
    return next;
  }
  const selected = view.providerPreferences?.[provider];
  const selectedModel = selected?.model;
  const selectedThinking =
    selectedModel && selected?.thinkingByModel?.[selectedModel]
      ? selected.thinkingByModel[selectedModel]
      : undefined;
  const base = hostDefaultModel?.provider
    ? {
        ...preferences,
        ...(next.recentModels !== undefined ? { recentModels: next.recentModels } : {}),
        ...(next.favoriteModels !== undefined ? { favoriteModels: next.favoriteModels } : {}),
      }
    : next;
  return withProjectEntry(base, scope, (project) => ({
    ...project,
    provider,
    modelByProvider: withEntry(project.modelByProvider, provider, selectedModel),
    modeByProvider: withEntry(project.modeByProvider, provider, selected?.mode),
    thinkingByModel: selectedModel
      ? withEntry(project.thinkingByModel, selectedModel, selectedThinking)
      : project.thinkingByModel,
    featureValuesByProvider: withEntry(
      project.featureValuesByProvider,
      provider,
      selected?.options,
    ),
  }));
}

export function resolveProjectIsolation(
  preferences: FormPreferences,
  scope: string | null,
): "local" | "worktree" | null {
  return (scope && preferences.projectPreferences?.[scope]?.isolation) || null;
}

export function rememberProjectIsolation(
  preferences: FormPreferences,
  scope: string | null,
  isolation: "local" | "worktree",
): FormPreferences {
  if (!scope) {
    return preferences;
  }
  return withProjectEntry(preferences, scope, (project) => ({ ...project, isolation }));
}

export function recordRecentModel(
  preferences: FormPreferences,
  entry: RecentModelPreference,
): FormPreferences {
  const provider = entry.provider.trim();
  const modelId = entry.modelId.trim();
  if (!provider || !modelId) {
    return preferences;
  }
  const existing = preferences.recentModels ?? [];
  const filtered = existing.filter(
    (item) => item.provider !== provider || item.modelId !== modelId,
  );
  return {
    ...preferences,
    recentModels: [{ provider, modelId }, ...filtered].slice(0, MAX_STORED_RECENT_MODELS),
  };
}

function mergeDefinedRecord<T>(
  existing: Record<string, T> | undefined,
  updates: Record<string, T> | undefined,
): Record<string, T> | undefined {
  if (updates === undefined) {
    return existing;
  }
  return {
    ...existing,
    ...updates,
  };
}

function applyProviderPreferenceUpdates(
  existing: ProviderPreferences,
  updates: Omit<Partial<ProviderPreferences>, "mode"> & { mode?: string | null },
): ProviderPreferences {
  const next: ProviderPreferences = { ...existing };
  const nextThinkingByModel = mergeDefinedRecord(existing.thinkingByModel, updates.thinkingByModel);
  const nextOptions = mergeDefinedRecord(existing.options, updates.options);

  if (updates.model !== undefined) {
    next.model = updates.model;
  }
  if (updates.mode === null) {
    delete next.mode;
  } else if (updates.mode !== undefined) {
    next.mode = updates.mode;
  }
  if (nextThinkingByModel !== undefined) {
    next.thinkingByModel = nextThinkingByModel;
  }
  if (nextOptions !== undefined) {
    next.options = nextOptions;
  }

  return next;
}

export function mergeProviderPreferences(args: {
  preferences: FormPreferences;
  provider: AgentProvider;
  updates: Omit<Partial<ProviderPreferences>, "mode"> & { mode?: string | null };
}): FormPreferences {
  const { preferences, provider, updates } = args;
  const existingProviderPreferences = preferences.providerPreferences ?? {};
  const existing = existingProviderPreferences[provider] ?? {};

  return {
    ...preferences,
    provider,
    providerPreferences: {
      ...existingProviderPreferences,
      [provider]: applyProviderPreferenceUpdates(existing, updates),
    },
  };
}

export function mergeCreateAgentSelectionPreferences(args: {
  preferences: FormPreferences;
  provider: AgentProvider | null;
  modelId?: string | null;
  modeId?: string | null;
  thinkingOptionId?: string | null;
  options?: Record<string, unknown>;
}): FormPreferences {
  if (!args.provider) {
    return args.preferences;
  }

  const modelId = args.modelId?.trim() ?? "";
  const modeId = args.modeId?.trim() ?? "";
  const thinkingOptionId = args.thinkingOptionId?.trim() ?? "";
  const options = optionsSchema.safeParse(args.options);

  return mergeProviderPreferences({
    preferences: args.preferences,
    provider: args.provider,
    updates: {
      model: modelId || undefined,
      mode: args.modeId === undefined ? undefined : modeId || null,
      ...(modelId && thinkingOptionId ? { thinkingByModel: { [modelId]: thinkingOptionId } } : {}),
      ...(options.success ? { options: options.data } : {}),
    },
  });
}

export function applyAgentProfilePreferences(args: {
  preferences: FormPreferences;
  previousProvider: AgentProvider | null;
  previousProviderModeIds: readonly string[];
  provider: AgentProvider;
  modelId: string;
  modeId: string;
  thinkingOptionId: string;
  options: Record<string, unknown>;
}): FormPreferences {
  let next = args.preferences;
  if (args.previousProvider) {
    const previousMode = next.providerPreferences?.[args.previousProvider]?.mode;
    if (previousMode && !args.previousProviderModeIds.includes(previousMode)) {
      next = mergeProviderPreferences({
        preferences: next,
        provider: args.previousProvider,
        updates: { mode: null },
      });
    }
  }

  return mergeProviderPreferences({
    preferences: next,
    provider: args.provider,
    updates: {
      model: args.modelId || undefined,
      mode: args.modeId || null,
      ...(args.modelId && args.thinkingOptionId
        ? { thinkingByModel: { [args.modelId]: args.thinkingOptionId } }
        : {}),
      options: args.options,
    },
  });
}
