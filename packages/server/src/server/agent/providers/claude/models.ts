import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Logger } from "pino";

import type { AgentModelDefinition } from "../../agent-sdk-types.js";
import { getClaudeCustomModelThinkingOptions, type ClaudeModelCatalog } from "./model-catalog.js";

const CLAUDE_SETTINGS_MODEL_ENV_KEYS = [
  "ANTHROPIC_MODEL",
  "ANTHROPIC_SMALL_FAST_MODEL",
  "ANTHROPIC_DEFAULT_FABLE_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
] as const;

export function resolveConfiguredClaudeModel(
  model: AgentModelDefinition,
  catalog: ClaudeModelCatalog,
): AgentModelDefinition {
  if (model.thinkingOptions !== undefined) return model;
  const catalogModel = catalog.find(model.id);
  if (catalogModel) {
    return catalogModel.thinkingOptions
      ? { ...model, thinkingOptions: catalogModel.thinkingOptions }
      : model;
  }
  return { ...model, thinkingOptions: getClaudeCustomModelThinkingOptions() };
}

/** The models Claude Code reports, plus any named in its settings.json that it doesn't. */
export async function getClaudeModelsWithSettings(
  logger: Logger,
  configDir: string,
  catalog: ClaudeModelCatalog,
): Promise<AgentModelDefinition[]> {
  const models = catalog.list();
  for (const model of await readClaudeSettingsModels(logger, configDir)) {
    if (models.some((candidate) => candidate.id === model.id)) continue;
    const catalogModel = catalog.find(model.id);
    models.push({
      ...model,
      ...(catalogModel?.thinkingOptions && {
        thinkingOptions: catalogModel.thinkingOptions,
        defaultThinkingOptionId: catalogModel.defaultThinkingOptionId,
      }),
    });
  }
  return models;
}

async function readClaudeSettingsModels(
  logger: Logger,
  configDir: string,
): Promise<AgentModelDefinition[]> {
  const settingsPath = path.join(configDir, "settings.json");

  let parsed: unknown;
  try {
    const rawSettings = await fs.readFile(settingsPath, "utf8");
    parsed = JSON.parse(rawSettings);
  } catch (error) {
    logger.debug({ err: error, settingsPath }, "Failed to read Claude settings models");
    return [];
  }

  if (!isRecord(parsed)) {
    logger.debug({ settingsPath }, "Claude settings.json is not an object");
    return [];
  }

  const models: AgentModelDefinition[] = [];
  addSettingsModel(models, parsed.model, "model");

  const env = parsed.env;
  if (env === undefined) {
    return models;
  }
  if (!isRecord(env)) {
    logger.debug({ settingsPath }, "Claude settings.json env is not an object");
    return models;
  }

  for (const envKey of CLAUDE_SETTINGS_MODEL_ENV_KEYS) {
    addSettingsModel(models, env[envKey], `env.${envKey}`);
  }

  return models;
}

function addSettingsModel(
  models: AgentModelDefinition[],
  value: unknown,
  settingsKey: string,
): void {
  if (typeof value !== "string") {
    return;
  }

  const id = value.trim();
  if (id.length === 0 || models.some((model) => model.id === id)) {
    return;
  }

  models.push({
    provider: "claude",
    id,
    label: id,
    description: `From Claude settings.json ${settingsKey}`,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Placeholder model values Claude Code writes on frames with no real inference behind them.
 * These are not models and must never be displayed.
 */
const CLAUDE_PLACEHOLDER_MODEL_IDS = new Set(["<synthetic>"]);

/**
 * Resolve a model id observed on a Claude assistant frame, for display. Kept as reported:
 * subagents routinely run models that are not Anthropic's, such as Z.AI GLM ids through
 * `ANTHROPIC_BASE_URL` (docs/custom-providers.md).
 *
 * Returns null for placeholders and empty values, meaning "not observed".
 */
export function resolveObservedClaudeModelId(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || CLAUDE_PLACEHOLDER_MODEL_IDS.has(trimmed)) {
    return null;
  }
  return trimmed;
}
