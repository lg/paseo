import { getClaudeModelRates } from "@getpaseo/protocol/claude-pricing";

/** Opus 5.5 is the only model the composer shows the cost for, at any context size. */
export function showsCostForModel(model: string | null): boolean {
  return model !== null && getClaudeModelRates(model)?.label === "Opus 5.5";
}
