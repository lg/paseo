import { getClaudeModelRates } from "@getpaseo/protocol/claude-pricing";

/** `fast` is gold beside the fast mode bolt, `api` is green for a model billed per token. */
export type CostDisplay = "fast" | "api";

interface CostDisplayInput {
  model: string | null;
  isFastModeOn: boolean;
}

/**
 * API models show their cost on every turn. Claude models show it only for Opus 5.5 in fast mode,
 * at any context size.
 */
export function resolveCostDisplay({ model, isFastModeOn }: CostDisplayInput): CostDisplay | null {
  const rates = model === null ? undefined : getClaudeModelRates(model);
  if (rates?.isApiModel) {
    return "api";
  }
  return isFastModeOn && rates?.label === "Opus 5.5" ? "fast" : null;
}
