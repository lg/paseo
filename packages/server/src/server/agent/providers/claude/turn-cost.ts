import {
  type ClaudeRequestTokens,
  estimateClaudeRequestCostUsd,
} from "@getpaseo/protocol/claude-pricing";

interface OpenRequest {
  model: string;
  fast: boolean;
  tokens: ClaudeRequestTokens;
}

interface ClaudeTurnCostOptions {
  /** Model to price a request with when its `message_start` does not name one. */
  fallbackModel: () => string | null;
  /** Whether the session runs in fast mode, for requests whose usage does not report `speed`. */
  fastMode: () => boolean;
}

function toRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readCount(record: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = record?.[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** A counter present on the usage replaces the current value; a missing counter keeps it. */
function mergeRequestTokens(
  current: ClaudeRequestTokens,
  usage: Record<string, unknown>,
): ClaudeRequestTokens {
  const cacheWriteTotal = readCount(usage, "cache_creation_input_tokens");
  const cacheWrite1h =
    readCount(toRecord(usage.cache_creation), "ephemeral_1h_input_tokens") ??
    (cacheWriteTotal === undefined ? current.cacheWrite1hTokens : 0);
  return {
    inputTokens: readCount(usage, "input_tokens") ?? current.inputTokens,
    cacheWrite5mTokens:
      cacheWriteTotal === undefined
        ? current.cacheWrite5mTokens
        : Math.max(0, cacheWriteTotal - cacheWrite1h),
    cacheWrite1hTokens: cacheWrite1h,
    cacheReadTokens: readCount(usage, "cache_read_input_tokens") ?? current.cacheReadTokens,
    outputTokens: readCount(usage, "output_tokens") ?? current.outputTokens,
  };
}

const EMPTY_TOKENS: ClaudeRequestTokens = {
  inputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
  outputTokens: 0,
};

/**
 * Prices the API requests of one turn as their stream events arrive. Each request reports its
 * input on `message_start` and its output on `message_delta`, so the total rises once per request
 * start and again as output is counted. Main-thread and subagent requests stream concurrently, so
 * each stream key holds its own open request. Finished turns add up into the session total.
 */
export class ClaudeTurnCost {
  private settledUsd = 0;
  private priced = false;
  private previousTurnsUsd: number | undefined;
  private readonly openRequests = new Map<string, OpenRequest>();

  constructor(private readonly options: ClaudeTurnCostOptions) {}

  beginTurn(): void {
    const lastTurnUsd = this.totalUsd;
    if (lastTurnUsd !== undefined) {
      this.previousTurnsUsd = (this.previousTurnsUsd ?? 0) + lastTurnUsd;
    }
    this.settledUsd = 0;
    this.priced = false;
    this.openRequests.clear();
  }

  /** Feeds one raw stream event. Returns whether the turn cost changed. */
  observe(event: unknown, streamKey: string): boolean {
    const before = this.totalUsd ?? 0;
    this.apply(event, streamKey);
    return (this.totalUsd ?? 0) !== before;
  }

  private apply(event: unknown, streamKey: string): void {
    const record = toRecord(event);
    if (record?.type === "message_start") {
      this.settle(streamKey);
      const message = toRecord(record.message);
      const usage = toRecord(message?.usage);
      const model =
        (typeof message?.model === "string" ? message.model : null) ?? this.options.fallbackModel();
      if (usage && model) {
        const fast =
          typeof usage.speed === "string" ? usage.speed === "fast" : this.options.fastMode();
        this.openRequests.set(streamKey, {
          model,
          fast,
          tokens: mergeRequestTokens(EMPTY_TOKENS, usage),
        });
      }
    } else if (record?.type === "message_delta") {
      const open = this.openRequests.get(streamKey);
      const usage = toRecord(record.usage);
      if (open && usage) {
        open.tokens = mergeRequestTokens(open.tokens, usage);
      }
    } else if (record?.type === "message_stop") {
      this.settle(streamKey);
    }
  }

  /** The turn's cost so far, or undefined when no request had a known price. */
  get totalUsd(): number | undefined {
    let total = this.settledUsd;
    let priced = this.priced;
    for (const open of this.openRequests.values()) {
      const cost = this.requestCost(open);
      if (cost !== undefined) {
        total += cost;
        priced = true;
      }
    }
    return priced ? total : undefined;
  }

  /** Every turn of this session including the current one, or undefined before any priced request. */
  get sessionUsd(): number | undefined {
    const turnUsd = this.totalUsd;
    return turnUsd === undefined ? this.previousTurnsUsd : (this.previousTurnsUsd ?? 0) + turnUsd;
  }

  private settle(streamKey: string): void {
    const cost = this.requestCost(this.openRequests.get(streamKey));
    this.openRequests.delete(streamKey);
    if (cost !== undefined) {
      this.settledUsd += cost;
      this.priced = true;
    }
  }

  private requestCost(request: OpenRequest | undefined): number | undefined {
    if (!request) {
      return undefined;
    }
    return estimateClaudeRequestCostUsd(request.model, request.tokens, { fast: request.fast });
  }
}
