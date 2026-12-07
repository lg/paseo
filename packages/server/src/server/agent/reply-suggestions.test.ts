import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyReplySuggestionOutcome,
  ReplySuggestionsLogger,
  ReplySuggestionStreamFilter,
  stripReplySuggestionsFromText,
} from "./reply-suggestions.js";

describe("stripReplySuggestionsFromText", () => {
  it("extracts valid trailing reply suggestions and trims preceding whitespace", () => {
    const raw =
      'Want me to run typecheck and lint?\n\n<paseo-replies>["Run typecheck and lint", "Commit and push"]</paseo-replies>\n';
    const result = stripReplySuggestionsFromText(raw);
    expect(result).toEqual({
      visibleText: "Want me to run typecheck and lint?",
      rawBlock: '<paseo-replies>["Run typecheck and lint", "Commit and push"]</paseo-replies>',
      suggestions: ["Run typecheck and lint", "Commit and push"],
      parseError: null,
      leakedMeta: false,
    });
  });

  it("leaves text untouched when no tag is present", () => {
    const raw = "Every 15 minutes from 9 AM to 5 PM, Monday through Friday.";
    const result = stripReplySuggestionsFromText(raw);
    expect(result.visibleText).toBe(raw);
    expect(result.rawBlock).toBeNull();
    expect(result.suggestions).toEqual([]);
    expect(result.parseError).toBeNull();
    expect(result.leakedMeta).toBe(false);
  });

  it("ignores tags inside fenced code blocks", () => {
    const raw = [
      "Here is an example:",
      "```xml",
      '<paseo-replies>["Example"]</paseo-replies>',
      "```",
    ].join("\n");
    const result = stripReplySuggestionsFromText(raw);
    expect(result.visibleText).toBe(raw);
    expect(result.suggestions).toEqual([]);
    expect(result.rawBlock).toBeNull();
  });

  it("extracts a trailing tag that appears right after a closed code fence", () => {
    const raw = [
      "Want me to add this to `math.ts`?",
      "",
      "```ts",
      "export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);",
      "```",
      "",
      '<paseo-replies>["Add clamp to math.ts"]</paseo-replies>',
    ].join("\n");
    const result = stripReplySuggestionsFromText(raw);
    expect(result.visibleText).toBe(
      [
        "Want me to add this to `math.ts`?",
        "",
        "```ts",
        "export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);",
        "```",
      ].join("\n"),
    );
    expect(result.suggestions).toEqual(["Add clamp to math.ts"]);
    expect(result.parseError).toBeNull();
  });

  it("deduplicates, normalizes whitespace, and caps at 3 suggestions", () => {
    const raw =
      'Pick one:\n\n<paseo-replies>["  Option A ", "option a", "Option B", "Option C", "Option D"]</paseo-replies>';
    const result = stripReplySuggestionsFromText(raw);
    expect(result.suggestions).toEqual(["Option A", "Option B", "Option C"]);
  });

  it("strips unclosed tags and reports parseError", () => {
    const raw = 'Done. Ready to commit?\n\n<paseo-replies>["Commit and push"';
    const result = stripReplySuggestionsFromText(raw);
    expect(result.visibleText).toBe("Done. Ready to commit?");
    expect(result.suggestions).toEqual([]);
    expect(result.parseError).toContain("Unclosed");
  });

  it("extracts Qwen-style <paseo-replies=[...]</paseo-replies> and self-closed variants", () => {
    const qwenClosed =
      'Let me know if you want it reverted.\n\n<paseo-replies=["Draft a reply to Daniel with the DTC form", "Find the DTC form attachment"]</paseo-replies>';
    const closedResult = stripReplySuggestionsFromText(qwenClosed);
    expect(closedResult).toEqual({
      visibleText: "Let me know if you want it reverted.",
      rawBlock:
        '<paseo-replies=["Draft a reply to Daniel with the DTC form", "Find the DTC form attachment"]</paseo-replies>',
      suggestions: ["Draft a reply to Daniel with the DTC form", "Find the DTC form attachment"],
      parseError: null,
      leakedMeta: false,
    });

    const selfClosed = 'Pick one:\n\n<paseo-replies=["Option A", "Option B"]>';
    const selfClosedResult = stripReplySuggestionsFromText(selfClosed);
    expect(selfClosedResult.visibleText).toBe("Pick one:");
    expect(selfClosedResult.suggestions).toEqual(["Option A", "Option B"]);
    expect(selfClosedResult.parseError).toBeNull();
    expect(selfClosedResult.leakedMeta).toBe(false);
  });
});

describe("ReplySuggestionStreamFilter", () => {
  it("strips the tag cleanly even when streamed one character at a time", () => {
    const raw =
      'Which approach do you prefer?\n\n<paseo-replies>["Use in-memory TTL cache", "Use SQLite"]</paseo-replies>\n';
    const filter = new ReplySuggestionStreamFilter();
    let visible = "";
    for (const ch of raw) {
      const piece = filter.push(ch);
      expect(piece).not.toContain("<paseo-replies");
      expect(piece).not.toContain("</paseo-replies");
      visible += piece;
    }
    const flushed = filter.flush();
    visible += flushed.trailingVisible;
    expect(visible).toBe("Which approach do you prefer?");
    expect(flushed.suggestions).toEqual(["Use in-memory TTL cache", "Use SQLite"]);
    expect(flushed.parseError).toBeNull();
    expect(flushed.leakedMeta).toBe(false);
  });

  it("flushes normal '<' text immediately once it diverges from <paseo-replies>", () => {
    const filter = new ReplySuggestionStreamFilter();
    let visible = "";
    visible += filter.push("Use <");
    visible += filter.push("Button> here.");
    const flushed = filter.flush();
    visible += flushed.trailingVisible;
    expect(visible).toBe("Use <Button> here.");
    expect(flushed.suggestions).toEqual([]);
  });

  it("preserves tags inside code fences while stripping a real trailing tag after the fence", () => {
    const raw = [
      "Format:",
      "```xml",
      '<paseo-replies>["Demo"]</paseo-replies>',
      "```",
      "",
      '<paseo-replies>["Apply the change"]</paseo-replies>',
    ].join("\n");

    const filter = new ReplySuggestionStreamFilter();
    let visible = "";
    for (let i = 0; i < raw.length; i += 3) {
      visible += filter.push(raw.slice(i, i + 3));
    }
    const flushed = filter.flush();
    visible += flushed.trailingVisible;
    expect(visible).toBe(
      ["Format:", "```xml", '<paseo-replies>["Demo"]</paseo-replies>', "```"].join("\n"),
    );
    expect(flushed.suggestions).toEqual(["Apply the change"]);
  });

  it("discards premature suggestions when flushed before a tool call", () => {
    const filter = new ReplySuggestionStreamFilter();
    let visible = "";
    visible += filter.push('Checking file...\n<paseo-replies>["Premature"]</paseo-replies>');
    const mid = filter.flush({ discardSuggestions: true });
    visible += mid.trailingVisible;
    expect(mid.suggestions).toEqual([]);

    visible += filter.push(
      '\nDone. Want me to commit?\n\n<paseo-replies>["Commit changes"]</paseo-replies>',
    );
    const end = filter.flush();
    visible += end.trailingVisible;
    expect(visible).toBe("Checking file...\nDone. Want me to commit?");
    expect(end.suggestions).toEqual(["Commit changes"]);
  });

  it("strips Qwen-style <paseo-replies=[...]</paseo-replies> when streamed character by character", () => {
    const raw =
      'Let me know if you want it reverted.\n\n<paseo-replies=["Draft a reply", "Find the attachment"]</paseo-replies>';
    const filter = new ReplySuggestionStreamFilter();
    let visible = "";
    for (const ch of raw) {
      const piece = filter.push(ch);
      expect(piece).not.toContain("<paseo-replies");
      expect(piece).not.toContain("</paseo-replies");
      visible += piece;
    }
    const flushed = filter.flush();
    visible += flushed.trailingVisible;
    expect(visible).toBe("Let me know if you want it reverted.");
    expect(flushed.rawBlock).toBe(
      '<paseo-replies=["Draft a reply", "Find the attachment"]</paseo-replies>',
    );
    expect(flushed.suggestions).toEqual(["Draft a reply", "Find the attachment"]);
    expect(flushed.parseError).toBeNull();
    expect(flushed.leakedMeta).toBe(false);
  });

  it("emits non-matching <paseo-replies-... text without hanging", () => {
    const raw = "Mentioning <paseo-replies-example> in prose.";
    const filter = new ReplySuggestionStreamFilter();
    let visible = "";
    for (const ch of raw) {
      visible += filter.push(ch);
    }
    const flushed = filter.flush();
    visible += flushed.trailingVisible;
    expect(visible).toBe(raw);
    expect(flushed.suggestions).toEqual([]);
  });
});

describe("classifyReplySuggestionOutcome", () => {
  it("classifies exact match, edited selection, and ignored replies", () => {
    expect(
      classifyReplySuggestionOutcome({
        suggestions: ["Run typecheck and lint", "Commit and push"],
        selectedIndex: 0,
        selectedText: "Run typecheck and lint",
        actualUserPrompt: "  Run typecheck and lint ",
      }),
    ).toBe("accepted_exact");

    expect(
      classifyReplySuggestionOutcome({
        suggestions: ["Run typecheck and lint"],
        selectedIndex: 0,
        selectedText: "Run typecheck and lint",
        actualUserPrompt: "Run typecheck and lint, then stage",
      }),
    ).toBe("edited_after_select");

    expect(
      classifyReplySuggestionOutcome({
        suggestions: ["Run typecheck and lint"],
        selectedIndex: null,
        selectedText: null,
        actualUserPrompt: "Actually revert that file",
      }),
    ).toBe("ignored_sent_other");
  });
});

describe("ReplySuggestionsLogger", () => {
  it("appends JSONL entries in order", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "paseo-reply-log-"));
    try {
      const logPath = path.join(dir, "nested", "reply-suggestions.jsonl");
      const logger = new ReplySuggestionsLogger(logPath);
      await logger.log({
        kind: "turn_completed",
        timestamp: "2026-12-06T00:00:00.000Z",
        agentId: "agent-1",
        workspaceId: "wks-1",
        provider: "claude",
        model: "claude-opus-5-5",
        turnId: "turn-1",
        userPrompt: "Fix test",
        assistantText: "Fixed. Want me to run checks?",
        rawBlock: '<paseo-replies>["Run checks"]</paseo-replies>',
        suggestions: ["Run checks"],
        parseError: null,
        leakedMeta: false,
        durationMs: 1200,
      });
      await logger.log({
        kind: "feedback",
        timestamp: "2026-12-06T00:01:00.000Z",
        agentId: "agent-1",
        workspaceId: "wks-1",
        provider: "claude",
        model: "claude-opus-5-5",
        turnId: "turn-1",
        rating: "good",
        comment: "Spot on",
        suggestions: ["Run checks"],
        userPrompt: "Fix test",
        assistantText: "Fixed. Want me to run checks?",
      });
      await logger.flush();

      const lines = (await readFile(logPath, "utf8")).trim().split("\n");
      expect(lines).toHaveLength(2);
      expect(JSON.parse(lines[0]!).kind).toBe("turn_completed");
      expect(JSON.parse(lines[1]!).comment).toBe("Spot on");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
