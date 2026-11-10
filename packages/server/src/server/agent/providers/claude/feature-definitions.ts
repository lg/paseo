import type { AgentFeature, AgentFeatureToggle } from "../../agent-sdk-types.js";
import type { ClaudeModelCatalog } from "./model-catalog.js";

export const CLAUDE_FAST_MODE_FEATURE: Omit<AgentFeatureToggle, "value"> = {
  type: "toggle",
  id: "fast_mode",
  label: "Fast",
  description: "Lower latency Opus responses at higher token cost",
  tooltip: "Toggle fast mode",
  icon: "zap",
};

export class ClaudeFastModeUnavailableError extends Error {
  constructor(public readonly reason: "extra_usage_disabled") {
    super(
      "Fast mode needs extra usage on your Claude account. Turn it on at claude.ai/settings/usage",
    );
    this.name = "ClaudeFastModeUnavailableError";
  }
}

export function buildClaudeFeatures(input: {
  catalog: ClaudeModelCatalog;
  modelId: string | null | undefined;
  fastModeEnabled: boolean;
}): AgentFeature[] {
  if (!input.catalog.supportsFastMode(input.modelId)) {
    return [];
  }

  return [
    {
      ...CLAUDE_FAST_MODE_FEATURE,
      value: input.fastModeEnabled,
    },
  ];
}
