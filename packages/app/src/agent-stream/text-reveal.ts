import { createMarkdownParser } from "@/utils/markdown-parser";

/**
 * Paced reveal for streaming assistant text.
 *
 * Deltas arrive lumpy: the daemon coalesces one message per 60ms window, carrying
 * however many characters the model happened to produce in that window. Painting
 * each delta as it lands makes the size of those lumps visible, which is what
 * reads as jagged. So arrival changes the *target* and the reveal rate is derived
 * from the backlog instead — a burst makes the text catch up faster, it doesn't
 * make it jump.
 *
 * The store keeps the full text. Only the rendered slice is paced, so copy,
 * selection, the chat outline, and scroll geometry all stay consistent with what
 * is on screen.
 *
 * Everything here is pure. The only thing the React hook adds is a frame clock,
 * which keeps the policy testable without a renderer.
 */

// Backlog is drained over this horizon. Shorter feels more like the raw arrival
// pattern; longer adds lag the user can notice at the end of a turn.
export const TEXT_REVEAL_HORIZON_MS = 150;

/** Reveal at most once per 60Hz frame, even on high-refresh displays. */
export const TEXT_REVEAL_FRAME_INTERVAL_MS = 1000 / 60;

// A frame's elapsed time is clamped to this before it is used, so a long stall
// (backgrounded tab, blocked main thread) doesn't produce a wild step from one
// enormous delta.
const MAX_ELAPSED_MS = 250;

/**
 * Characters to reveal on this frame. Proportional to the backlog, so the reveal
 * accelerates when the model runs ahead and settles when it doesn't, with a
 * one-character floor so the tail always finishes.
 */
export function computeRevealStep(input: {
  backlog: number;
  elapsedMs: number;
  horizonMs?: number;
}): number {
  const { backlog } = input;
  if (backlog <= 0) {
    return 0;
  }

  const horizonMs = input.horizonMs ?? TEXT_REVEAL_HORIZON_MS;
  if (horizonMs <= 0) {
    return backlog;
  }

  const elapsedMs = Math.min(Math.max(input.elapsedMs, 0), MAX_ELAPSED_MS);
  if (elapsedMs <= 0) {
    return 0;
  }
  if (elapsedMs >= horizonMs) {
    return backlog;
  }

  const step = Math.ceil((backlog * elapsedMs) / horizonMs);
  return Math.min(backlog, Math.max(1, step));
}

const ZERO_WIDTH_JOINER = 0x200d;

const graphemeSegmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/**
 * Pacing needs a conformant grapheme segmenter. Older runtimes paint each
 * arrival whole instead of risking a transient broken glyph.
 */
export function isTextRevealPacingSupported(): boolean {
  return graphemeSegmenter !== null;
}

/**
 * Pull a cut index back to somewhere it is safe to slice.
 *
 * A raw `slice` at an arbitrary index can split a grapheme cluster, which makes
 * one visible glyph briefly render as separate parts while the text is streaming.
 *
 * This only moves the *rendered* boundary. The reveal counter stays monotonic, so
 * a long cluster can never stall the reveal — the next frame steps past it.
 */
export function clampToSafeRevealBoundary(text: string, index: number): number {
  if (index <= 0) {
    return 0;
  }
  if (index >= text.length) {
    return text.length;
  }

  const segment = graphemeSegmenter?.segment(text).containing(index);
  return segment?.index ?? 0;
}

export interface TextRevealFrame {
  elapsedMs: number;
  frameAtMs: number;
}

/**
 * Keep reveal commits at 60Hz while carrying timing remainder forward so a
 * high-refresh display does not make the reveal render at hardware frame rate.
 */
export function nextTextRevealFrame(
  previousFrameAtMs: number | null,
  timestampMs: number,
): TextRevealFrame | null {
  const elapsedMs =
    previousFrameAtMs === null ? TEXT_REVEAL_FRAME_INTERVAL_MS : timestampMs - previousFrameAtMs;
  if (elapsedMs < TEXT_REVEAL_FRAME_INTERVAL_MS) {
    return null;
  }
  return {
    elapsedMs,
    frameAtMs: timestampMs - (elapsedMs % TEXT_REVEAL_FRAME_INTERVAL_MS),
  };
}

export interface TextRevealState {
  /** The full text as the store knows it. */
  readonly target: string;
  /** How much of it has been released. Monotonic within a message. */
  readonly revealed: number;
}

/**
 * First sight of a text is revealed whole. Only growth is paced, which is what
 * makes history hydration, timeline replay, a virtualized row remounting on
 * scroll, and an already-finished message all render complete on first paint
 * without a special case for each.
 */
export function beginTextReveal(text: string): TextRevealState {
  return { target: text, revealed: text.length };
}

/** Point the reveal at newly arrived text without changing how much is shown. */
export function retargetTextReveal(state: TextRevealState, text: string): TextRevealState {
  if (state.target === text) {
    return state;
  }
  // A shorter string means this slot is showing a different message than the one
  // the reveal position belongs to.
  return { target: text, revealed: Math.min(state.revealed, text.length) };
}

/** Release one frame's worth of characters. */
export function advanceTextReveal(
  state: TextRevealState,
  elapsedMs: number,
  horizonMs?: number,
): TextRevealState {
  const step = computeRevealStep({
    backlog: state.target.length - state.revealed,
    elapsedMs,
    ...(horizonMs !== undefined ? { horizonMs } : {}),
  });
  if (step <= 0) {
    return state;
  }
  return { target: state.target, revealed: Math.min(state.target.length, state.revealed + step) };
}

/** Release everything, for when the turn ends and nothing may be held back. */
export function completeTextReveal(state: TextRevealState): TextRevealState {
  if (state.revealed >= state.target.length) {
    return state;
  }
  return { target: state.target, revealed: state.target.length };
}

export function isTextRevealSettled(state: TextRevealState): boolean {
  return state.revealed >= state.target.length;
}

/**
 * Hold back a trailing fragment that cannot stand on its own.
 *
 * The reveal boundary is not the only place a cluster gets cut. The daemon's
 * coalescing window ends a delta wherever the window closes, so a caught-up
 * reveal can be handed half a flag and paint it — measured on a mixed-script
 * stream as frames ending in a single regional indicator. Only fragments that
 * are certainly waiting on more input are withheld: a dangling high surrogate, a
 * trailing joiner, or an odd regional indicator.
 */
function trimIncompleteTrailingCluster(text: string): string {
  if (text.length === 0) {
    return text;
  }

  const lastUnit = text.charCodeAt(text.length - 1);
  if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) {
    return text.slice(0, -1);
  }
  if (lastUnit === ZERO_WIDTH_JOINER) {
    return text.slice(0, -1);
  }

  const trailingRegionalIndicators = countTrailingRegionalIndicators(text);
  if (trailingRegionalIndicators % 2 === 1) {
    return text.slice(0, -2);
  }

  return text;
}

// Only parse block context when the current line can still become a closer or
// might sit inside a code block.
const UNFINISHED_FENCE_RUN = /^ {0,3}(`+|~+)$/;
const POSSIBLE_CODE_BLOCK_LINE = /^[\t >]*(?: {4}|\t|`{3}|~{3})/;
const LINE_STRUCTURAL_PREFIX = /^(?:[\t >]|(?:[-+*]|\d{1,9}[.)])[\t ]+)*(?:`{3,}|~{3,})?/;
const fenceParser = createMarkdownParser({ linkify: false }).disable("inline");

let cachedCodeBlockKey: string | null = null;
let cachedCodeBlockResult = false;

/**
 * Check whether the final line of `text` sits inside a fenced or indented code
 * block (or is itself an opening fence line). Cached by the preceding lines plus
 * the current line's structural prefix so streaming along a single line parses
 * block context at most once.
 */
function isLastLineInCodeBlock(text: string, lineStart: number): boolean {
  const prefix = text.slice(0, lineStart);
  const line = text.slice(lineStart);
  if (!prefix.includes("```") && !prefix.includes("~~~") && !POSSIBLE_CODE_BLOCK_LINE.test(line)) {
    return false;
  }

  let structuralPrefix = LINE_STRUCTURAL_PREFIX.exec(line)?.[0] ?? "";
  // A backtick fence info string cannot contain backticks, so ```` ```code``` ````
  // at line start is an inline code span inside a paragraph, not a fence opener.
  if (structuralPrefix.endsWith("`") && line.slice(structuralPrefix.length).includes("`")) {
    structuralPrefix = structuralPrefix.replace(/`+$/, "");
  }
  const cacheKey = `${prefix}\0${structuralPrefix}`;
  if (cacheKey === cachedCodeBlockKey) {
    return cachedCodeBlockResult;
  }

  const probe = `${prefix}${structuralPrefix}x`;
  const lastLine = probe.split("\n").length - 1;
  const inCodeBlock = fenceParser
    .parse(probe, {})
    .some(
      (token) =>
        (token.type === "fence" || token.type === "code_block") &&
        token.map !== null &&
        token.map[0] <= lastLine &&
        token.map[1] > lastLine,
    );

  cachedCodeBlockKey = cacheKey;
  cachedCodeBlockResult = inCodeBlock;
  return inCodeBlock;
}

function isAsciiPunctuation(char: string): boolean {
  const code = char.charCodeAt(0);
  return (
    (code >= 0x21 && code <= 0x2f) ||
    (code >= 0x3a && code <= 0x40) ||
    (code >= 0x5b && code <= 0x60) ||
    (code >= 0x7b && code <= 0x7e)
  );
}

/**
 * Advance past an inline code span starting at `start` (a backtick).
 * Returns the index immediately after the closing backtick run, or `-1` when the
 * code span is still open at the end of the line.
 */
function scanInlineCodeSpan(line: string, start: number): number {
  let tickEnd = start;
  while (tickEnd < line.length && line[tickEnd] === "`") {
    tickEnd += 1;
  }
  const tickLength = tickEnd - start;
  let cursor = tickEnd;
  while (cursor < line.length) {
    if (line[cursor] === "`") {
      let runEnd = cursor;
      while (runEnd < line.length && line[runEnd] === "`") {
        runEnd += 1;
      }
      if (runEnd - cursor === tickLength) {
        return runEnd;
      }
      cursor = runEnd;
    } else {
      cursor += 1;
    }
  }
  return -1;
}

const COMPLETE_AUTOLINK = /^[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*>/;
const PARTIAL_AUTOLINK_PREFIX =
  /^(?:(?:https?:\/\/|mailto:|file:\/\/)[^\s<>]*|h(?:t(?:t(?:p(?:s?:?\/?\/?)?)?)?)?|m(?:a(?:i(?:l(?:t(?:o:?)?)?)?)?)?|f(?:i(?:l(?:e:?\/?\/?)?)?)?)$/;

function canStartStandaloneDelimiter(line: string, index: number): boolean {
  if (index === 0) return true;
  const previous = line[index - 1];
  return (
    previous === " " ||
    previous === "\t" ||
    previous === "(" ||
    previous === "[" ||
    previous === ">" ||
    previous === "-" ||
    previous === "*" ||
    previous === "+"
  );
}

/**
 * Sentinel destination used while a Markdown link's label is streaming in place
 * before its real URL completes. MarkdownRenderer styles it as a link from the
 * first character while keeping it inert until the real destination arrives.
 */
export const PENDING_MARKDOWN_LINK = "paseo-pending-link:";

type LinkCandidateResult =
  | { status: "complete"; end: number }
  | { status: "incomplete"; labelStart?: number; labelEnd?: number; hasDestination?: boolean }
  | { status: "not-a-link"; resumeAt: number };

type IncompleteLinkMatch =
  | { kind: "withhold"; start: number }
  | {
      kind: "inline-label";
      start: number;
      labelStart: number;
      labelEnd: number;
      hasDestination: boolean;
    };

type ScanStep =
  | { status: "ok"; next: number }
  | { status: "complete"; end: number }
  | { status: "incomplete" }
  | { status: "invalid" };

function skipHorizontalSpace(line: string, cursor: number): number {
  let index = cursor;
  while (index < line.length && (line[index] === " " || line[index] === "\t")) {
    index += 1;
  }
  return index;
}

function scanAngleDestination(line: string, start: number): ScanStep {
  let cursor = start + 1;
  while (cursor < line.length) {
    if (line[cursor] === "\\" && cursor + 1 < line.length) {
      cursor += 2;
      continue;
    }
    if (line[cursor] === "<") return { status: "invalid" };
    if (line[cursor] === ">") return { status: "ok", next: cursor + 1 };
    cursor += 1;
  }
  return { status: "incomplete" };
}

function scanBareDestination(line: string, start: number): ScanStep {
  let cursor = start;
  let parenDepth = 0;
  while (cursor < line.length) {
    const char = line[cursor];
    if (char === "\\" && cursor + 1 < line.length) {
      cursor += 2;
      continue;
    }
    if (char === " " || char === "\t") {
      return parenDepth > 0 ? { status: "invalid" } : { status: "ok", next: cursor };
    }
    if (char === "(") {
      parenDepth += 1;
    } else if (char === ")") {
      if (parenDepth === 0) return { status: "complete", end: cursor + 1 };
      parenDepth -= 1;
    } else if (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f) {
      return { status: "invalid" };
    }
    cursor += 1;
  }
  return { status: "incomplete" };
}

function scanLinkTitle(line: string, start: number): ScanStep {
  const quote = line[start];
  if (quote !== '"' && quote !== "'" && quote !== "(") return { status: "invalid" };
  const closeQuote = quote === "(" ? ")" : quote;
  let cursor = start + 1;
  while (cursor < line.length) {
    if (line[cursor] === "\\" && cursor + 1 < line.length) {
      cursor += 2;
      continue;
    }
    if (closeQuote === ")" && line[cursor] === "(") return { status: "invalid" };
    if (line[cursor] === closeQuote) return { status: "ok", next: cursor + 1 };
    cursor += 1;
  }
  return { status: "incomplete" };
}

function scanInlineLinkDestination(
  line: string,
  openParenIndex: number,
  bracketCloseIndex: number,
): LinkCandidateResult {
  const notALink: LinkCandidateResult = { status: "not-a-link", resumeAt: bracketCloseIndex + 1 };
  let cursor = skipHorizontalSpace(line, openParenIndex + 1);
  if (cursor === line.length) return { status: "incomplete" };
  if (line[cursor] === ")") return { status: "complete", end: cursor + 1 };

  const dest =
    line[cursor] === "<" ? scanAngleDestination(line, cursor) : scanBareDestination(line, cursor);
  if (dest.status === "incomplete" || dest.status === "complete") return dest;
  if (dest.status === "invalid") return notALink;

  const afterSpace = skipHorizontalSpace(line, dest.next);
  const hadSpace = afterSpace > dest.next;
  cursor = afterSpace;
  if (cursor === line.length) return { status: "incomplete" };
  if (line[cursor] === ")") return { status: "complete", end: cursor + 1 };
  if (!hadSpace) return notALink;

  const title = scanLinkTitle(line, cursor);
  if (title.status === "incomplete") return title;
  if (title.status !== "ok") return notALink;

  cursor = skipHorizontalSpace(line, title.next);
  if (cursor === line.length) return { status: "incomplete" };
  return line[cursor] === ")" ? { status: "complete", end: cursor + 1 } : notALink;
}

function scanLinkLabel(line: string, bracketOpen: number): number {
  let cursor = bracketOpen + 1;
  let bracketDepth = 1;
  while (cursor < line.length && bracketDepth > 0) {
    const char = line[cursor];
    if (char === "\\" && cursor + 1 < line.length) {
      cursor += 2;
      continue;
    }
    if (char === "`") {
      const next = scanInlineCodeSpan(line, cursor);
      if (next === -1) return -1;
      cursor = next;
      continue;
    }
    if (char === "<") {
      const autolink = COMPLETE_AUTOLINK.exec(line.slice(cursor + 1));
      if (autolink) {
        cursor += 1 + autolink[0].length;
        continue;
      }
    }
    if (char === "[") bracketDepth += 1;
    else if (char === "]") bracketDepth -= 1;
    cursor += 1;
  }
  return bracketDepth === 0 ? cursor : -1;
}

function scanReferenceLabel(line: string, openBracket: number): LinkCandidateResult {
  let cursor = openBracket + 1;
  while (cursor < line.length) {
    if (line[cursor] === "\\" && cursor + 1 < line.length) {
      cursor += 2;
      continue;
    }
    if (line[cursor] === "[") return { status: "not-a-link", resumeAt: openBracket };
    if (line[cursor] === "]") {
      cursor += 1;
      // If `(` follows `[label][ref]`, `[ref](...)` is an inline link after literal `[label]`.
      if (cursor === line.length) return { status: "incomplete" };
      if (line[cursor] === "(") return { status: "not-a-link", resumeAt: openBracket };
      return { status: "complete", end: cursor };
    }
    cursor += 1;
  }
  return { status: "incomplete" };
}

function scanLinkCandidate(line: string, start: number): LinkCandidateResult {
  const isImage = line[start] === "!";
  const bracketOpen = isImage ? start + 1 : start;
  const isPossibleLinkedImage =
    !isImage &&
    line[bracketOpen + 1] === "!" &&
    (bracketOpen + 2 === line.length || line[bracketOpen + 2] === "[");
  const incompleteWithLabel = (labelEnd: number, hasDestination: boolean): LinkCandidateResult =>
    isImage || isPossibleLinkedImage
      ? { status: "incomplete" }
      : { status: "incomplete", labelStart: bracketOpen + 1, labelEnd, hasDestination };

  const afterLabel = scanLinkLabel(line, bracketOpen);
  if (afterLabel === -1) {
    return incompleteWithLabel(line.length, false);
  }
  if (afterLabel === line.length) {
    // Wait one character after `]` so `[label]` does not flash before `(` arrives.
    return incompleteWithLabel(afterLabel - 1, false);
  }
  const labelEnd = afterLabel - 1;
  if (line[afterLabel] === "(") {
    const dest = scanInlineLinkDestination(line, afterLabel, labelEnd);
    return dest.status === "incomplete" ? incompleteWithLabel(labelEnd, true) : dest;
  }
  if (line[afterLabel] === "[") {
    const ref = scanReferenceLabel(line, afterLabel);
    return ref.status === "incomplete" ? incompleteWithLabel(labelEnd, true) : ref;
  }
  return { status: "not-a-link", resumeAt: afterLabel };
}

function scanAutolinkAt(line: string, cursor: number): number | "incomplete" {
  const rest = line.slice(cursor + 1);
  const autolink = COMPLETE_AUTOLINK.exec(rest);
  if (autolink) return cursor + 1 + autolink[0].length;
  if (
    canStartStandaloneDelimiter(line, cursor) &&
    (rest.length === 0 || PARTIAL_AUTOLINK_PREFIX.test(rest))
  ) {
    return "incomplete";
  }
  return cursor + 1;
}

/**
 * Find an incomplete Markdown link, image, or autolink at the end of a single
 * line, or `null` when nothing at the end of the line needs special handling.
 */
function findIncompleteLink(line: string): IncompleteLinkMatch | null {
  let cursor = 0;
  while (cursor < line.length) {
    const char = line[cursor];
    if (char === "\\" && cursor + 1 < line.length && isAsciiPunctuation(line[cursor + 1])) {
      cursor += 2;
      continue;
    }
    if (char === "`") {
      const next = scanInlineCodeSpan(line, cursor);
      // Inside an unclosed inline code span: brackets here are code, not links.
      if (next === -1) return null;
      cursor = next;
      continue;
    }
    if (char === "!" && cursor + 1 === line.length && canStartStandaloneDelimiter(line, cursor)) {
      return { kind: "withhold", start: cursor };
    }
    if (char === "[" || (char === "!" && line[cursor + 1] === "[")) {
      const result = scanLinkCandidate(line, cursor);
      if (result.status === "incomplete") {
        return result.labelStart !== undefined && result.labelEnd !== undefined
          ? {
              kind: "inline-label",
              start: cursor,
              labelStart: result.labelStart,
              labelEnd: result.labelEnd,
              hasDestination: result.hasDestination === true,
            }
          : { kind: "withhold", start: cursor };
      }
      cursor = result.status === "complete" ? result.end : result.resumeAt;
      continue;
    }
    if (char === "<") {
      const next = scanAutolinkAt(line, cursor);
      if (next === "incomplete") return { kind: "withhold", start: cursor };
      cursor = next;
      continue;
    }
    cursor += 1;
  }
  return null;
}

const LINE_START_CONTAINER = /^[ \t>]*$/;
const LIST_ITEM_PREFIX = /^[\t >]*(?:[-+*]|\d{1,9}[.)])[\t ]+$/;
// Stripping `[` from a link at line start must not expose block-level Markdown syntax.
const LEADING_BLOCK_SYNTAX =
  /^[ \t]*(?:[>=]|#{1,6}(?:[ \t]|$)|[-+*](?:[ \t]|$)|-{2,}|={2,}|\d{1,9}[.)](?:[ \t]|$)|`{3}|~{3})/;

function trimTrailingUnescapedBackslash(text: string): string {
  let backslashes = 0;
  for (let index = text.length - 1; index >= 0 && text[index] === "\\"; index -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1 ? text.slice(0, -1) : text;
}

/**
 * Escape unescaped `[` and `]` outside closed inline code spans so wrapping a
 * partial label in `[label](paseo-pending-link:)` always parses as one link.
 */
function escapePendingLinkLabel(label: string): string {
  let output = "";
  let cursor = 0;
  while (cursor < label.length) {
    const char = label[cursor];
    if (char === "\\" && cursor + 1 < label.length) {
      output += label.slice(cursor, cursor + 2);
      cursor += 2;
      continue;
    }
    if (char === "`") {
      const next = scanInlineCodeSpan(label, cursor);
      if (next !== -1) {
        output += label.slice(cursor, next);
        cursor = next;
        continue;
      }
    }
    output += char === "[" || char === "]" ? `\\${char}` : char;
    cursor += 1;
  }
  return output;
}

/**
 * Stabilize an incomplete Markdown link, image, or autolink while it is still
 * being typed.
 *
 * For text links (`[label](url)` and `[label][ref]`), the label streams in
 * place without the opening `[` or partial destination. When `markdown` is
 * enabled, it is wrapped with `PENDING_MARKDOWN_LINK` so Markdown surfaces
 * highlight it as a link from the very first character and seamlessly attach
 * the real destination once `)` arrives. Images, linked images, and autolinks
 * wait until they close.
 */
export function withholdPartialLink(text: string, options?: { markdown?: boolean }): string {
  const lineStart = text.lastIndexOf("\n") + 1;
  const line = text.slice(lineStart);
  if (
    !line.includes("[") &&
    !line.includes("<") &&
    !(line.endsWith("!") && canStartStandaloneDelimiter(line, line.length - 1))
  ) {
    return text;
  }

  const incomplete = findIncompleteLink(line);
  if (!incomplete) return text;
  if (isLastLineInCodeBlock(text, lineStart)) return text;

  const prefix = text.slice(0, lineStart + incomplete.start);
  if (incomplete.kind === "withhold") {
    return prefix;
  }

  const label = trimTrailingUnescapedBackslash(
    line.slice(incomplete.labelStart, incomplete.labelEnd),
  );
  if (label.length === 0) {
    return prefix;
  }

  const lineBefore = line.slice(0, incomplete.start);
  if (options?.markdown) {
    // Avoid highlighting task list checkboxes (`- [ ]`, `- [x]`) or blockquote
    // admonitions (`> [!NOTE]`) as pending links before they disambiguate.
    if (
      !incomplete.hasDestination &&
      ((LIST_ITEM_PREFIX.test(lineBefore) && (label === " " || label === "x" || label === "X")) ||
        (/^[\t >]+$/.test(lineBefore) && label.startsWith("!")))
    ) {
      return prefix;
    }
    return `${prefix}[${escapePendingLinkLabel(label)}](${PENDING_MARKDOWN_LINK})`;
  }

  if (LINE_START_CONTAINER.test(lineBefore) && LEADING_BLOCK_SYNTAX.test(label)) {
    return prefix;
  }
  return `${prefix}${label}`;
}

/**
 * Hold back the closing fence of a code block while it is still being typed.
 *
 * Inside an open fence, a last line holding one or two backticks is code until
 * the third one arrives and closes the block. Painted, it adds a line of code
 * that vanishes a frame later, so the block grows and shrinks and every row
 * below it shifts twice. A paced reveal hands out these prefixes one character
 * at a time, and an arrival boundary can end on one too. The line waits until it
 * either closes the block or turns out to be code.
 */
export function withholdPartialClosingFence(text: string): string {
  const lineStart = text.lastIndexOf("\n") + 1;
  if (lineStart === 0) return text;
  const run = UNFINISHED_FENCE_RUN.exec(text.slice(lineStart))?.[1];
  if (!run) return text;
  // Source maps include container boundaries: a list closer must not become a
  // new top-level opener, and a fence-looking line in indented code is not one.
  const lastLine = text.split("\n").length - 1;
  const open = fenceParser
    .parse(text, {})
    .findLast(
      (token) =>
        token.type === "fence" &&
        token.map !== null &&
        token.map[0] < lastLine &&
        token.map[1] === lastLine + 1,
    );
  if (!open || open.markup[0] !== run[0] || run.length >= open.markup.length) return text;
  return text.slice(0, lineStart);
}

// A trailing `-` (or `- `) right under a paragraph is parsed as a setext H2
// underline until text follows on that line.
const SETEXT_DASH_UNDERLINE = /^[\t >]*-+[ \t]*$/;

/**
 * Hold back a lone `-` line when it would temporarily turn the preceding
 * paragraph into a setext heading — for example when a bullet list item starts
 * right after a paragraph and its link is still being withheld.
 */
function withholdPartialSetextDash(text: string): string {
  const lineStart = text.lastIndexOf("\n") + 1;
  if (lineStart === 0) return text;
  if (!SETEXT_DASH_UNDERLINE.test(text.slice(lineStart))) return text;

  const lastLine = text.split("\n").length - 1;
  const isSetextHeading = fenceParser
    .parse(text, {})
    .some(
      (token) =>
        token.type === "heading_open" &&
        token.markup === "-" &&
        token.map !== null &&
        token.map[1] === lastLine + 1,
    );
  return isSetextHeading ? text.slice(0, lineStart) : text;
}

/** Hold back incomplete streaming syntax that would reflow once completed. */
export function withholdStreamingTail(text: string, options?: { markdown?: boolean }): string {
  return withholdPartialSetextDash(withholdPartialLink(withholdPartialClosingFence(text), options));
}

/** Number of regional indicators at the end of `text`. A flag is a pair. */
function countTrailingRegionalIndicators(text: string): number {
  let count = 0;
  let cursor = text.length;
  while (cursor >= 2) {
    const codePoint = text.codePointAt(cursor - 2);
    if (codePoint === undefined || codePoint < 0x1f1e6 || codePoint > 0x1f1ff) {
      break;
    }
    count += 1;
    cursor -= 2;
  }
  return count;
}

/**
 * What should actually be painted this frame.
 *
 * `streaming` says whether more text is still expected. While it is, a trailing
 * fragment waits for the rest of its cluster; once the turn ends everything
 * received is painted, because nothing more is coming.
 */
export function visibleRevealedText(
  state: TextRevealState,
  options?: { streaming?: boolean; markdown?: boolean },
): string {
  if (state.revealed >= state.target.length) {
    return options?.streaming
      ? withholdStreamingTail(trimIncompleteTrailingCluster(state.target), options)
      : state.target;
  }
  // More text is already here, so a partial fence or link at the cut is certainly unfinished.
  return withholdStreamingTail(
    state.target.slice(0, clampToSafeRevealBoundary(state.target, state.revealed)),
    options,
  );
}
