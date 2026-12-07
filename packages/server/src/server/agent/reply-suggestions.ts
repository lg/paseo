import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

export const REPLY_SUGGESTIONS_OPEN_PREFIX = "<paseo-replies";
export const REPLY_SUGGESTIONS_OPEN_TAG = "<paseo-replies>";
export const REPLY_SUGGESTIONS_CLOSE_TAG = "</paseo-replies>";
export const MAX_REPLY_SUGGESTIONS = 3;
export const MAX_REPLY_SUGGESTION_LENGTH = 120;
export const REPLY_SUGGESTIONS_LOG_FILENAME = "reply-suggestions.jsonl";

export const REPLY_SUGGESTIONS_SYSTEM_PROMPT = [
  "## Reply suggestions",
  "Paseo can display 1 to 3 clickable follow-up reply pills above the user's composer after your turn finishes.",
  "When and ONLY when the user's next reply is genuinely predictable from the conversation, append a single XML block at the very end of your final message, after all visible text (and after any closing markdown code fence):",
  '<paseo-replies>["Short reply 1", "Short reply 2"]</paseo-replies>',
  "Rules:",
  "- Only emit this on your final response of a turn, never before or between tool calls.",
  "- Omit the block completely (do not emit an empty block) when no specific reply is clearly likely: standalone factual Q&A, explanations with no pending action, open-ended brainstorming, or tasks that are cleanly finished with nothing left to ask.",
  '- Emit 1 reply when you ended with a clear yes/no offer or obvious single next step (for example offering to implement a plan, run checks, or commit changes), or when this turn only answered a side question while an earlier plan or proposal in the thread is still waiting for the user\'s go-ahead. Write the concrete action the user would say (e.g. "Go ahead and implement it", "Run typecheck and lint", "Commit and push"), never generic filler like "Yes", "Thanks", "Sounds good", or "Continue".',
  '- Emit 2 or 3 replies ONLY when you explicitly presented distinct options or a fork for the user to choose between. Each reply should clearly name the chosen option (e.g. "Use in-memory TTL cache", "Persist snapshots to disk").',
  "- Keep each reply concise (ideally 2 to 8 words, max 60 characters), written in the user's voice as an actual prompt they would send to you.",
  "- Valid JSON array of strings only inside <paseo-replies>...</paseo-replies>. Nothing may appear after </paseo-replies>.",
  "- Never mention <paseo-replies>, reply pills, or suggested replies anywhere in your visible prose.",
].join("\n");

export interface ParsedReplySuggestionsResult {
  visibleText: string;
  rawBlock: string | null;
  suggestions: string[];
  parseError: string | null;
  leakedMeta: boolean;
}

export function normalizeReplySuggestions(raw: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.replace(/\s+/g, " ").trim();
    if (!trimmed || trimmed.length > MAX_REPLY_SUGGESTION_LENGTH) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(trimmed);
    if (normalized.length >= MAX_REPLY_SUGGESTIONS) break;
  }
  return normalized;
}

export function parseReplySuggestionsPayload(payload: string): {
  suggestions: string[];
  parseError: string | null;
} {
  const trimmed = payload.trim();
  if (!trimmed) {
    return { suggestions: [], parseError: "Empty <paseo-replies> payload" };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      return { suggestions: [], parseError: "Payload is not a JSON array" };
    }
    if (!parsed.every((item) => typeof item === "string")) {
      return { suggestions: [], parseError: "Payload array contains non-string entries" };
    }
    return { suggestions: normalizeReplySuggestions(parsed), parseError: null };
  } catch (error) {
    return {
      suggestions: [],
      parseError: error instanceof Error ? error.message : String(error),
    };
  }
}

export function detectReplySuggestionsMetaLeak(visibleText: string): boolean {
  return (
    /<\/?paseo-replies\b/i.test(visibleText) ||
    /\breply pills?\b|\bsuggested repl(y|ies)\b/i.test(visibleText)
  );
}

function isInsideOpenCodeFence(text: string): boolean {
  let inFence = false;
  let lineStart = 0;
  while (lineStart <= text.length) {
    const nl = text.indexOf("\n", lineStart);
    const lineEnd = nl === -1 ? text.length : nl;
    const line = text.slice(lineStart, lineEnd).trimStart();
    if (line.startsWith("```")) {
      inFence = !inFence;
    }
    if (nl === -1) break;
    lineStart = nl + 1;
  }
  return inFence;
}

interface OpenTagMatch {
  index: number;
  length: number;
  openTag: string;
}

/**
 * Matches `<paseo-replies>` as well as Qwen-style `<paseo-replies=` (with optional horizontal
 * whitespace before `>` or `=`).
 */
function matchOpenTagAt(text: string, index: number): OpenTagMatch | null {
  if (!text.startsWith(REPLY_SUGGESTIONS_OPEN_PREFIX, index)) {
    return null;
  }
  let pos = index + REPLY_SUGGESTIONS_OPEN_PREFIX.length;
  while (pos < text.length && (text[pos] === " " || text[pos] === "\t")) {
    pos += 1;
  }
  if (pos >= text.length) {
    return null;
  }
  const delim = text[pos];
  if (delim !== ">" && delim !== "=") {
    return null;
  }
  const length = pos + 1 - index;
  return { index, length, openTag: text.slice(index, index + length) };
}

function findNextOpenTag(text: string, fromIndex: number): OpenTagMatch | null {
  let cursor = fromIndex;
  while (cursor < text.length) {
    const idx = text.indexOf(REPLY_SUGGESTIONS_OPEN_PREFIX, cursor);
    if (idx === -1) return null;
    const match = matchOpenTagAt(text, idx);
    if (match) return match;
    cursor = idx + REPLY_SUGGESTIONS_OPEN_PREFIX.length;
  }
  return null;
}

function findLastOpenTag(text: string): OpenTagMatch | null {
  let cursor = text.length;
  while (cursor > 0) {
    const idx = text.lastIndexOf(REPLY_SUGGESTIONS_OPEN_PREFIX, cursor - 1);
    if (idx === -1) return null;
    const match = matchOpenTagAt(text, idx);
    if (match) return match;
    cursor = idx;
  }
  return null;
}

function parseUnclosedReplySuggestions(
  openTag: string,
  blockContent: string,
): { suggestions: string[]; parseError: string | null } {
  const trimmed = blockContent.trim();
  const candidate =
    openTag.endsWith("=") && trimmed.endsWith(">") ? trimmed.slice(0, -1).trim() : trimmed;
  const recovered = parseReplySuggestionsPayload(candidate);
  if (!recovered.parseError && recovered.suggestions.length > 0) {
    return recovered;
  }
  return { suggestions: [], parseError: "Unclosed <paseo-replies> tag" };
}

/**
 * Strips a trailing `<paseo-replies>...</paseo-replies>` (or `<paseo-replies=...`) block
 * outside fenced code blocks from a completed assistant message, used both for history replay
 * and final verification.
 */
export function stripReplySuggestionsFromText(text: string): ParsedReplySuggestionsResult {
  const openMatch = findLastOpenTag(text);
  if (!openMatch) {
    return {
      visibleText: text,
      rawBlock: null,
      suggestions: [],
      parseError: null,
      leakedMeta: detectReplySuggestionsMetaLeak(text),
    };
  }

  const before = text.slice(0, openMatch.index);
  if (isInsideOpenCodeFence(before)) {
    return {
      visibleText: text,
      rawBlock: null,
      suggestions: [],
      parseError: null,
      leakedMeta: false,
    };
  }

  const afterOpen = text.slice(openMatch.index + openMatch.length);
  const closeRelIdx = afterOpen.indexOf(REPLY_SUGGESTIONS_CLOSE_TAG);
  if (closeRelIdx === -1) {
    const visibleText = before.trimEnd();
    const { suggestions, parseError } = parseUnclosedReplySuggestions(openMatch.openTag, afterOpen);
    return {
      visibleText,
      rawBlock: text.slice(openMatch.index).trim(),
      suggestions,
      parseError,
      leakedMeta: detectReplySuggestionsMetaLeak(visibleText),
    };
  }

  const afterClose = afterOpen.slice(closeRelIdx + REPLY_SUGGESTIONS_CLOSE_TAG.length);
  if (afterClose.trim().length > 0) {
    // Trailing prose appeared after the tag: still avoid showing the tag if it's clearly ours,
    // or leave untouched if mid-message. Here we only extract trailing blocks.
    return {
      visibleText: text,
      rawBlock: null,
      suggestions: [],
      parseError: "Unexpected trailing text after </paseo-replies>",
      leakedMeta: detectReplySuggestionsMetaLeak(text),
    };
  }

  const payload = afterOpen.slice(0, closeRelIdx);
  const { suggestions, parseError } = parseReplySuggestionsPayload(payload);
  const visibleText = before.trimEnd();
  return {
    visibleText,
    rawBlock: text
      .slice(
        openMatch.index,
        openMatch.index + openMatch.length + closeRelIdx + REPLY_SUGGESTIONS_CLOSE_TAG.length,
      )
      .trim(),
    suggestions,
    parseError,
    leakedMeta: detectReplySuggestionsMetaLeak(visibleText),
  };
}

/**
 * Computes the longest suffix of `text` that could still become
 * `[whitespace]*<paseo-replies[ \t]*(>|=)` once more chunks arrive.
 */
function findHoldbackSplitIndex(text: string): number {
  let tagStart = text.length;

  // Check if `text` ends with `<paseo-replies` followed by optional spaces/tabs awaiting `>` or `=`.
  let endWithoutSpaces = text.length;
  while (
    endWithoutSpaces > 0 &&
    (text[endWithoutSpaces - 1] === " " || text[endWithoutSpaces - 1] === "\t")
  ) {
    endWithoutSpaces -= 1;
  }
  if (text.slice(0, endWithoutSpaces).endsWith(REPLY_SUGGESTIONS_OPEN_PREFIX)) {
    tagStart = endWithoutSpaces - REPLY_SUGGESTIONS_OPEN_PREFIX.length;
  } else {
    // Otherwise check if `text` ends with a non-empty strict prefix of `<paseo-replies`.
    const maxPrefix = Math.min(text.length, REPLY_SUGGESTIONS_OPEN_PREFIX.length - 1);
    for (let len = maxPrefix; len >= 1; len -= 1) {
      if (text.endsWith(REPLY_SUGGESTIONS_OPEN_PREFIX.slice(0, len))) {
        tagStart = text.length - len;
        break;
      }
    }
  }

  // Walk backwards across any whitespace immediately before that potential tag (or at the end).
  let split = tagStart;
  while (split > 0) {
    const ch = text[split - 1];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      split -= 1;
    } else {
      break;
    }
  }
  return split;
}

export interface ReplySuggestionStreamFlush {
  trailingVisible: string;
  rawBlock: string | null;
  suggestions: string[];
  parseError: string | null;
  leakedMeta: boolean;
}

/**
 * Stateful per-turn stream filter that strips a trailing `<paseo-replies>...</paseo-replies>`
 * block before assistant text chunks reach the timeline or connected clients.
 */
export class ReplySuggestionStreamFilter {
  private pending = "";
  private insideBlock = false;
  private currentOpenTag = REPLY_SUGGESTIONS_OPEN_TAG;
  private blockContent = "";
  private inCodeFence = false;
  private atLineStart = true;
  private linePrefix = "";
  private visibleText = "";
  private capturedRawBlock: string | null = null;
  private capturedSuggestions: string[] = [];
  private capturedParseError: string | null = null;

  push(chunk: string): string {
    if (!chunk) return "";

    if (this.insideBlock) {
      this.blockContent += chunk;
      return this.consumeInsideBlock();
    }

    const combined = this.pending + chunk;
    this.pending = "";

    let emit = "";
    let cursor = 0;

    while (cursor < combined.length) {
      if (this.insideBlock) {
        this.blockContent += combined.slice(cursor);
        emit += this.consumeInsideBlock();
        return emit;
      }

      if (this.inCodeFence) {
        const nextNl = combined.indexOf("\n", cursor);
        if (nextNl === -1) {
          const rest = combined.slice(cursor);
          this.advanceFenceTracker(rest);
          emit += rest;
          this.visibleText += rest;
          return emit;
        }
        const lineContent = combined.slice(cursor, nextNl);
        this.advanceFenceTracker(lineContent);
        emit += lineContent;
        this.visibleText += lineContent;
        if (this.inCodeFence) {
          // Still inside the fence: emit the newline too.
          this.advanceFenceTracker("\n");
          emit += "\n";
          this.visibleText += "\n";
          cursor = nextNl + 1;
        } else {
          // Fence just closed on this line: let the trailing newline be handled outside the fence
          // so whitespace between the closing fence and a trailing <paseo-replies> can be trimmed.
          cursor = nextNl;
        }
        continue;
      }

      const openMatch = findNextOpenTag(combined, cursor);
      if (openMatch) {
        const beforeTag = combined.slice(cursor, openMatch.index);
        // Check whether a code fence opened inside `beforeTag`.
        const fenceProbe = this.cloneFenceState();
        this.advanceFenceTrackerOn(fenceProbe, beforeTag);
        if (fenceProbe.inCodeFence) {
          // The tag falls inside a code fence: emit up through the tag verbatim.
          const throughTag = combined.slice(cursor, openMatch.index + openMatch.length);
          this.advanceFenceTracker(throughTag);
          emit += throughTag;
          this.visibleText += throughTag;
          cursor = openMatch.index + openMatch.length;
          continue;
        }

        // Genuine tag outside a code fence: trim trailing whitespace immediately before it.
        const visibleBefore = beforeTag.trimEnd();
        if (visibleBefore) {
          this.advanceFenceTracker(visibleBefore);
          emit += visibleBefore;
          this.visibleText += visibleBefore;
        }
        this.insideBlock = true;
        this.currentOpenTag = openMatch.openTag;
        this.blockContent = "";
        cursor = openMatch.index + openMatch.length;
        continue;
      }

      // No complete opening tag in `combined.slice(cursor)`.
      // Advance line-by-line until the tail that might hold a partial tag or trailing whitespace.
      const remaining = combined.slice(cursor);
      const split = findHoldbackSplitIndex(remaining);
      const safe = remaining.slice(0, split);
      const held = remaining.slice(split);

      if (safe) {
        // If `safe` opens a code fence, `held` is inside that fence and can also be emitted.
        this.advanceFenceTracker(safe);
        emit += safe;
        this.visibleText += safe;
        if (this.inCodeFence && held) {
          this.advanceFenceTracker(held);
          emit += held;
          this.visibleText += held;
          this.pending = "";
          return emit;
        }
      }
      this.pending = held;
      return emit;
    }

    return emit;
  }

  /**
   * Flushes any held text at a tool-call boundary or turn completion.
   * Pass `discardSuggestions: true` on mid-turn tool calls so premature blocks are ignored.
   */
  flush(options?: { discardSuggestions?: boolean }): ReplySuggestionStreamFlush {
    let trailingVisible = "";

    if (this.insideBlock) {
      // Unclosed tag at end of stream: recover valid JSON arrays (e.g. `<paseo-replies=[...]>`)
      // or strip and record the parse error.
      const { suggestions, parseError } = parseUnclosedReplySuggestions(
        this.currentOpenTag,
        this.blockContent,
      );
      this.capturedRawBlock = `${this.currentOpenTag}${this.blockContent}`.trim();
      this.capturedSuggestions = suggestions;
      this.capturedParseError = parseError;
      this.insideBlock = false;
      this.blockContent = "";
    } else if (this.pending) {
      if (this.capturedRawBlock && this.pending.trim().length === 0) {
        // Drop pure trailing whitespace that arrived after </paseo-replies>.
        this.pending = "";
      } else {
        trailingVisible = this.pending;
        this.advanceFenceTracker(trailingVisible);
        this.visibleText += trailingVisible;
        this.pending = "";
      }
    }

    const result: ReplySuggestionStreamFlush = {
      trailingVisible,
      rawBlock: options?.discardSuggestions ? null : this.capturedRawBlock,
      suggestions: options?.discardSuggestions ? [] : this.capturedSuggestions,
      parseError: options?.discardSuggestions ? null : this.capturedParseError,
      leakedMeta: detectReplySuggestionsMetaLeak(this.visibleText),
    };

    if (options?.discardSuggestions) {
      this.capturedRawBlock = null;
      this.capturedSuggestions = [];
      this.capturedParseError = null;
    }

    return result;
  }

  getVisibleText(): string {
    return this.visibleText;
  }

  private consumeInsideBlock(): string {
    const closeIdx = this.blockContent.indexOf(REPLY_SUGGESTIONS_CLOSE_TAG);
    if (closeIdx === -1) {
      return "";
    }

    const payload = this.blockContent.slice(0, closeIdx);
    const trailingAfterClose = this.blockContent.slice(
      closeIdx + REPLY_SUGGESTIONS_CLOSE_TAG.length,
    );
    const { suggestions, parseError } = parseReplySuggestionsPayload(payload);
    this.capturedRawBlock = `${this.currentOpenTag}${payload}${REPLY_SUGGESTIONS_CLOSE_TAG}`;
    this.capturedSuggestions = suggestions;
    this.capturedParseError = parseError;
    this.insideBlock = false;
    this.blockContent = "";

    // Ignore pure whitespace after the closing tag; if real text follows unexpectedly, emit it.
    if (trailingAfterClose.trim().length > 0) {
      this.advanceFenceTracker(trailingAfterClose);
      this.visibleText += trailingAfterClose;
      return trailingAfterClose;
    }
    return "";
  }

  private cloneFenceState() {
    return {
      inCodeFence: this.inCodeFence,
      atLineStart: this.atLineStart,
      linePrefix: this.linePrefix,
    };
  }

  private advanceFenceTracker(text: string): void {
    const state = this.cloneFenceState();
    this.advanceFenceTrackerOn(state, text);
    this.inCodeFence = state.inCodeFence;
    this.atLineStart = state.atLineStart;
    this.linePrefix = state.linePrefix;
  }

  private advanceFenceTrackerOn(
    state: { inCodeFence: boolean; atLineStart: boolean; linePrefix: string },
    text: string,
  ): void {
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i]!;
      if (ch === "\n") {
        state.atLineStart = true;
        state.linePrefix = "";
        continue;
      }
      if (!state.atLineStart) continue;
      if (ch === " " || ch === "\t" || ch === "\r") {
        if (state.linePrefix.length === 0) continue;
      }
      if (ch === "`") {
        state.linePrefix += "`";
        if (state.linePrefix === "```") {
          state.inCodeFence = !state.inCodeFence;
          state.atLineStart = false;
          state.linePrefix = "";
        }
      } else {
        state.atLineStart = false;
        state.linePrefix = "";
      }
    }
  }
}

export type ReplySuggestionsLogEvent =
  | {
      kind: "turn_completed";
      timestamp: string;
      agentId: string;
      workspaceId: string | null;
      provider: string;
      model: string | null;
      turnId: string;
      userPrompt: string | null;
      assistantText: string;
      rawBlock: string | null;
      suggestions: string[];
      parseError: string | null;
      leakedMeta: boolean;
      durationMs: number | null;
    }
  | {
      kind: "action";
      timestamp: string;
      agentId: string;
      workspaceId: string | null;
      provider: string;
      model: string | null;
      turnId: string;
      action: "selected" | "dismissed";
      suggestionIndex: number | null;
      suggestionText: string | null;
      suggestions: string[];
    }
  | {
      kind: "outcome";
      timestamp: string;
      agentId: string;
      workspaceId: string | null;
      provider: string;
      model: string | null;
      turnId: string;
      outcome: "accepted_exact" | "edited_after_select" | "ignored_sent_other";
      suggestions: string[];
      selectedIndex: number | null;
      selectedText: string | null;
      actualUserPrompt: string;
    }
  | {
      kind: "feedback";
      timestamp: string;
      agentId: string;
      workspaceId: string | null;
      provider: string;
      model: string | null;
      turnId: string;
      rating: "good" | "bad" | "missing" | null;
      comment: string;
      suggestions: string[];
      userPrompt: string | null;
      assistantText: string | null;
    };

export class ReplySuggestionsLogger {
  private writeChain: Promise<void> = Promise.resolve();
  private dirEnsured = false;

  constructor(
    private readonly filePath: string,
    private readonly onError?: (error: unknown) => void,
  ) {}

  log(event: ReplySuggestionsLogEvent): Promise<void> {
    const line = `${JSON.stringify(event)}\n`;
    const next = this.writeChain
      .then(async () => {
        if (!this.dirEnsured) {
          await mkdir(path.dirname(this.filePath), { recursive: true });
          this.dirEnsured = true;
        }
        await appendFile(this.filePath, line, "utf8");
        return undefined;
      })
      .catch((error) => {
        this.onError?.(error);
      });
    this.writeChain = next;
    return next;
  }

  flush(): Promise<void> {
    return this.writeChain;
  }
}

export function classifyReplySuggestionOutcome(input: {
  suggestions: readonly string[];
  selectedIndex: number | null;
  selectedText: string | null;
  actualUserPrompt: string;
}): "accepted_exact" | "edited_after_select" | "ignored_sent_other" {
  const actual = input.actualUserPrompt.replace(/\s+/g, " ").trim();
  if (input.suggestions.some((candidate) => candidate.replace(/\s+/g, " ").trim() === actual)) {
    return "accepted_exact";
  }
  if (input.selectedIndex !== null || input.selectedText !== null) {
    return "edited_after_select";
  }
  return "ignored_sent_other";
}
