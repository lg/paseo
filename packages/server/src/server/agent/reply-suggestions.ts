import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

export const REPLY_SUGGESTIONS_OPEN_PREFIX = "<paseo-replies";
export const REPLY_SUGGESTIONS_OPEN_TAG = "<paseo-replies>";
export const REPLY_SUGGESTIONS_CLOSE_TAG = "</paseo-replies>";
export const MAX_REPLY_SUGGESTIONS = 3;
export const MAX_REPLY_SUGGESTION_LENGTH = 120;
const MAX_REPLY_SUGGESTIONS_BLOCK_LENGTH = 1024;
const MAX_NON_ARRAY_BLOCK_PROBE_LENGTH = 160;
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

interface MarkdownCodeState {
  inCodeFence: boolean;
  fenceLen: number;
  atLineStart: boolean;
  lineHasNonSpace: boolean;
  tickRunCount: number;
  tickRunAtLineStart: boolean;
  closingFenceCandidate: boolean;
  inlineCodeTicks: number;
}

function createMarkdownCodeState(): MarkdownCodeState {
  return {
    inCodeFence: false,
    fenceLen: 0,
    atLineStart: true,
    lineHasNonSpace: false,
    tickRunCount: 0,
    tickRunAtLineStart: false,
    closingFenceCandidate: false,
    inlineCodeTicks: 0,
  };
}

function cloneMarkdownCodeState(state: MarkdownCodeState): MarkdownCodeState {
  return { ...state };
}

function flushPendingTickRun(state: MarkdownCodeState, nextCharIsNewline: boolean): void {
  if (state.tickRunCount === 0) return;
  const count = state.tickRunCount;
  const startedAtLineStart = state.tickRunAtLineStart;
  state.tickRunCount = 0;
  state.tickRunAtLineStart = false;

  if (state.inCodeFence) {
    if (startedAtLineStart && count >= state.fenceLen) {
      if (nextCharIsNewline) {
        state.inCodeFence = false;
        state.fenceLen = 0;
        state.closingFenceCandidate = false;
      } else {
        state.closingFenceCandidate = true;
      }
    } else {
      state.atLineStart = false;
    }
    return;
  }

  if (startedAtLineStart && state.inlineCodeTicks === 0 && count >= 3) {
    state.inCodeFence = true;
    state.fenceLen = count;
    state.atLineStart = false;
    return;
  }

  state.atLineStart = false;
  if (state.inlineCodeTicks === 0) {
    state.inlineCodeTicks = count;
  } else if (state.inlineCodeTicks === count) {
    state.inlineCodeTicks = 0;
  }
}

function advanceMarkdownCodeState(state: MarkdownCodeState, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "`") {
      if (state.tickRunCount === 0) {
        state.tickRunAtLineStart = state.atLineStart && !state.closingFenceCandidate;
      }
      state.tickRunCount += 1;
      state.lineHasNonSpace = true;
      state.closingFenceCandidate = false;
      continue;
    }
    if (ch === "\n") {
      flushPendingTickRun(state, true);
      if (state.inCodeFence && state.closingFenceCandidate) {
        state.inCodeFence = false;
        state.fenceLen = 0;
      }
      if (!state.inCodeFence && !state.lineHasNonSpace) {
        // Blank lines end Markdown paragraphs and reset any unclosed inline backticks.
        state.inlineCodeTicks = 0;
      }
      state.atLineStart = true;
      state.lineHasNonSpace = false;
      state.closingFenceCandidate = false;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      if (state.tickRunCount > 0) {
        flushPendingTickRun(state, false);
        state.atLineStart = false;
      }
      continue;
    }
    flushPendingTickRun(state, false);
    state.closingFenceCandidate = false;
    state.atLineStart = false;
    state.lineHasNonSpace = true;
  }
}

function isInsideCodeBeforeNonBacktick(state: MarkdownCodeState): boolean {
  const probe = cloneMarkdownCodeState(state);
  flushPendingTickRun(probe, false);
  return probe.inCodeFence || probe.inlineCodeTicks > 0;
}

function closesFenceBeforeNewline(state: MarkdownCodeState): boolean {
  return (
    state.inCodeFence &&
    (state.closingFenceCandidate ||
      (state.tickRunAtLineStart && state.tickRunCount >= state.fenceLen))
  );
}

function closeFenceBeforeNewline(state: MarkdownCodeState): void {
  state.inCodeFence = false;
  state.fenceLen = 0;
  state.tickRunCount = 0;
  state.tickRunAtLineStart = false;
  state.closingFenceCandidate = false;
  state.atLineStart = false;
}

function wouldEnterCodeFence(state: MarkdownCodeState, nextText: string): boolean {
  if (state.inCodeFence) return true;
  if (
    state.tickRunAtLineStart &&
    state.inlineCodeTicks === 0 &&
    state.tickRunCount >= 3 &&
    nextText.length > 0 &&
    nextText[0] !== "`"
  ) {
    return true;
  }
  return false;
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

function findLastOpenTagOutsideCode(text: string): OpenTagMatch | null {
  const codeState = createMarkdownCodeState();
  let scanPos = 0;
  let lastMatch: OpenTagMatch | null = null;

  while (scanPos < text.length) {
    const idx = text.indexOf(REPLY_SUGGESTIONS_OPEN_PREFIX, scanPos);
    if (idx === -1) break;
    advanceMarkdownCodeState(codeState, text.slice(scanPos, idx));
    scanPos = idx;

    const match = matchOpenTagAt(text, idx);
    if (match && !isInsideCodeBeforeNonBacktick(codeState)) {
      lastMatch = match;
      advanceMarkdownCodeState(codeState, text.slice(idx, idx + match.length));
      scanPos = idx + match.length;
    } else {
      advanceMarkdownCodeState(codeState, REPLY_SUGGESTIONS_OPEN_PREFIX);
      scanPos = idx + REPLY_SUGGESTIONS_OPEN_PREFIX.length;
    }
  }
  return lastMatch;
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

function looksLikeTruncatedReplyPayload(blockContent: string): boolean {
  const trimmed = blockContent.trim();
  return trimmed.length === 0 || trimmed.startsWith("[");
}

/**
 * Strips a trailing `<paseo-replies>...</paseo-replies>` (or `<paseo-replies=...`) block
 * outside fenced code blocks and inline code spans from a completed assistant message, used both
 * for history replay and final verification.
 */
export function stripReplySuggestionsFromText(text: string): ParsedReplySuggestionsResult {
  const openMatch = findLastOpenTagOutsideCode(text);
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
  const afterOpen = text.slice(openMatch.index + openMatch.length);
  const closeRelIdx = afterOpen.indexOf(REPLY_SUGGESTIONS_CLOSE_TAG);
  if (closeRelIdx === -1) {
    const { suggestions, parseError } = parseUnclosedReplySuggestions(openMatch.openTag, afterOpen);
    if (suggestions.length === 0 && !looksLikeTruncatedReplyPayload(afterOpen)) {
      return {
        visibleText: text,
        rawBlock: null,
        suggestions: [],
        parseError: null,
        leakedMeta: detectReplySuggestionsMetaLeak(text),
      };
    }
    const visibleText = before.trimEnd();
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
  private blockAtLineStart = false;
  private blockLeadingWhitespace = "";
  private currentOpenTag = REPLY_SUGGESTIONS_OPEN_TAG;
  private blockContent = "";
  private codeState = createMarkdownCodeState();
  private visibleText = "";
  private capturedRawBlock: string | null = null;
  private capturedSuggestions: string[] = [];
  private capturedParseError: string | null = null;

  push(chunk: string): string {
    if (!chunk) return "";

    let emit = "";
    let combined: string;

    if (this.insideBlock) {
      this.blockContent += chunk;
      const outcome = this.consumeInsideBlock();
      emit += outcome.emit;
      if (!outcome.reprocess) {
        return emit;
      }
      combined = outcome.reprocess;
    } else {
      combined = this.pending + chunk;
      this.pending = "";
    }

    let cursor = 0;

    while (cursor < combined.length) {
      if (this.insideBlock) {
        this.blockContent += combined.slice(cursor);
        const outcome = this.consumeInsideBlock();
        emit += outcome.emit;
        if (!outcome.reprocess) {
          return emit;
        }
        combined = outcome.reprocess;
        cursor = 0;
        continue;
      }

      if (this.codeState.inCodeFence) {
        const nextNl = combined.indexOf("\n", cursor);
        if (nextNl === -1) {
          const rest = combined.slice(cursor);
          advanceMarkdownCodeState(this.codeState, rest);
          emit += rest;
          this.visibleText += rest;
          return emit;
        }
        const lineContent = combined.slice(cursor, nextNl);
        advanceMarkdownCodeState(this.codeState, lineContent);
        emit += lineContent;
        this.visibleText += lineContent;
        if (closesFenceBeforeNewline(this.codeState)) {
          // Fence just closed on this line: let the trailing newline be handled outside the fence
          // so whitespace between the closing fence and a trailing <paseo-replies> can be trimmed.
          closeFenceBeforeNewline(this.codeState);
          cursor = nextNl;
        } else {
          // Still inside the fence: emit the newline too.
          advanceMarkdownCodeState(this.codeState, "\n");
          emit += "\n";
          this.visibleText += "\n";
          cursor = nextNl + 1;
        }
        continue;
      }

      const openMatch = findNextOpenTag(combined, cursor);
      if (openMatch) {
        const beforeTag = combined.slice(cursor, openMatch.index);
        // Check whether a fenced code block or inline code span is open right before the tag.
        const codeProbe = cloneMarkdownCodeState(this.codeState);
        advanceMarkdownCodeState(codeProbe, beforeTag);
        if (isInsideCodeBeforeNonBacktick(codeProbe)) {
          // The tag falls inside code: emit up through the tag verbatim.
          const throughTag = combined.slice(cursor, openMatch.index + openMatch.length);
          advanceMarkdownCodeState(this.codeState, throughTag);
          emit += throughTag;
          this.visibleText += throughTag;
          cursor = openMatch.index + openMatch.length;
          continue;
        }

        // Potential tag outside code: hold trailing whitespace in case we need to bail out.
        const visibleBefore = beforeTag.trimEnd();
        const leadingWhitespace = beforeTag.slice(visibleBefore.length);
        if (visibleBefore) {
          advanceMarkdownCodeState(this.codeState, visibleBefore);
          emit += visibleBefore;
          this.visibleText += visibleBefore;
        }
        this.insideBlock = true;
        this.blockAtLineStart = codeProbe.atLineStart;
        this.blockLeadingWhitespace = leadingWhitespace;
        this.currentOpenTag = openMatch.openTag;
        this.blockContent = "";
        cursor = openMatch.index + openMatch.length;
        continue;
      }

      // No complete opening tag in `combined.slice(cursor)`.
      // Advance up to the tail that might hold a partial tag or trailing whitespace.
      const remaining = combined.slice(cursor);
      const split = findHoldbackSplitIndex(remaining);
      const safe = remaining.slice(0, split);
      const held = remaining.slice(split);

      if (safe) {
        // If `safe` opens a code fence, `held` is inside that fence and can also be emitted.
        advanceMarkdownCodeState(this.codeState, safe);
        emit += safe;
        this.visibleText += safe;
        if (held && wouldEnterCodeFence(this.codeState, held)) {
          advanceMarkdownCodeState(this.codeState, held);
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
      // or strip truncated JSON payloads; restore non-array prose verbatim.
      const { suggestions, parseError } = parseUnclosedReplySuggestions(
        this.currentOpenTag,
        this.blockContent,
      );
      if (suggestions.length === 0 && !looksLikeTruncatedReplyPayload(this.blockContent)) {
        trailingVisible = `${this.blockLeadingWhitespace}${this.currentOpenTag}${this.blockContent}`;
        advanceMarkdownCodeState(this.codeState, trailingVisible);
        this.visibleText += trailingVisible;
      } else {
        advanceMarkdownCodeState(this.codeState, this.blockLeadingWhitespace);
        this.capturedRawBlock = `${this.currentOpenTag}${this.blockContent}`.trim();
        this.capturedSuggestions = suggestions;
        this.capturedParseError = parseError;
      }
      this.insideBlock = false;
      this.blockAtLineStart = false;
      this.blockLeadingWhitespace = "";
      this.blockContent = "";
    } else if (this.pending) {
      if (this.capturedRawBlock && this.pending.trim().length === 0) {
        // Drop pure trailing whitespace that arrived after </paseo-replies>.
        this.pending = "";
      } else {
        trailingVisible = this.pending;
        advanceMarkdownCodeState(this.codeState, trailingVisible);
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

  private bailOutFromBlock(): { emit: string; reprocess: string } {
    const restored = `${this.blockLeadingWhitespace}${this.currentOpenTag}`;
    const remainder = this.blockContent;
    this.insideBlock = false;
    this.blockAtLineStart = false;
    this.blockLeadingWhitespace = "";
    this.blockContent = "";
    advanceMarkdownCodeState(this.codeState, restored);
    this.visibleText += restored;
    return { emit: restored, reprocess: remainder };
  }

  private consumeInsideBlock(): { emit: string; reprocess: string | null } {
    const closeIdx = this.blockContent.indexOf(REPLY_SUGGESTIONS_CLOSE_TAG);
    const searchRegion = closeIdx === -1 ? this.blockContent : this.blockContent.slice(0, closeIdx);
    const trimmedStart = searchRegion.trimStart();

    // A mid-line tag whose payload does not start with `[` is prose, not a JSON array block.
    if (!this.blockAtLineStart && trimmedStart.length > 0 && !trimmedStart.startsWith("[")) {
      return this.bailOutFromBlock();
    }

    if (closeIdx === -1) {
      // Bail out early if an unclosed match is clearly prose rather than a JSON array block.
      const hasSecondOpenTag = findNextOpenTag(searchRegion, 0) !== null;
      const nonArrayProse =
        trimmedStart.length > 0 &&
        !trimmedStart.startsWith("[") &&
        (searchRegion.includes("\n") || searchRegion.length > MAX_NON_ARRAY_BLOCK_PROBE_LENGTH);
      const exceededLimit =
        searchRegion.length > MAX_REPLY_SUGGESTIONS_BLOCK_LENGTH || searchRegion.includes("\n\n");
      if (hasSecondOpenTag || nonArrayProse || exceededLimit) {
        return this.bailOutFromBlock();
      }
      return { emit: "", reprocess: null };
    }

    const trailingAfterClose = this.blockContent.slice(
      closeIdx + REPLY_SUGGESTIONS_CLOSE_TAG.length,
    );
    const { suggestions, parseError } = parseReplySuggestionsPayload(searchRegion);
    if (parseError !== null) {
      const hasSecondOpenTag = findNextOpenTag(searchRegion, 0) !== null;
      const clearlyNotReplyBlock =
        hasSecondOpenTag ||
        searchRegion.length > MAX_REPLY_SUGGESTIONS_BLOCK_LENGTH ||
        searchRegion.includes("\n\n") ||
        (!trimmedStart.startsWith("[") && trailingAfterClose.trim().length > 0);
      if (clearlyNotReplyBlock) {
        return this.bailOutFromBlock();
      }
    }

    advanceMarkdownCodeState(this.codeState, this.blockLeadingWhitespace);
    this.capturedRawBlock = `${this.currentOpenTag}${searchRegion}${REPLY_SUGGESTIONS_CLOSE_TAG}`;
    this.capturedSuggestions = suggestions;
    this.capturedParseError = parseError;
    this.insideBlock = false;
    this.blockAtLineStart = false;
    this.blockLeadingWhitespace = "";
    this.blockContent = "";

    // Ignore pure whitespace after the closing tag; if real text follows unexpectedly, reprocess it.
    if (trailingAfterClose.trim().length > 0) {
      return { emit: "", reprocess: trailingAfterClose };
    }
    return { emit: "", reprocess: null };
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
