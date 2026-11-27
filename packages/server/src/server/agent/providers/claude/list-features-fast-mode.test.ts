import { describe, expect, test, vi } from "vitest";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { createTestLogger } from "../../../../test-utils/test-logger.js";
import { ClaudeAgentClient } from "./agent.js";

describe("ClaudeAgentClient.listControls fast mode check", () => {
  const logger = createTestLogger();

  function createClient(fastModeDisabledReason?: string) {
    const queryMock = {
      close: vi.fn(),
      return: vi.fn(async () => undefined),
      applyFlagSettings: vi.fn(async () => undefined),
      reinitialize: vi.fn(async () => ({ fast_mode_disabled_reason: fastModeDisabledReason })),
      [Symbol.asyncIterator](): AsyncIterator<SDKMessage, void> {
        return { next: async () => ({ value: undefined, done: true }) };
      },
    };
    const queryFactory = vi.fn(() => queryMock);
    const client = new ClaudeAgentClient({
      logger,
      queryFactory,
      resolveBinary: async () => "/test/claude/bin",
    });
    return { client, queryFactory, queryMock };
  }

  const draft = { provider: "claude", cwd: process.cwd(), model: "claude-opus-4-8" };

  test("rejects a draft asking for fast mode when the account has no extra usage", async () => {
    const { client, queryMock } = createClient("extra_usage_disabled");

    await expect(
      client.listControls({ ...draft, providerOptions: { fast_mode: true } }),
    ).rejects.toThrow("Fast mode needs extra usage");
    expect(queryMock.reinitialize).toHaveBeenCalledTimes(1);
    expect(queryMock.close).toHaveBeenCalled();
  });

  test("lists fast mode on when the account can use it", async () => {
    const { client } = createClient();

    await expect(
      client.listControls({ ...draft, providerOptions: { fast_mode: true } }),
    ).resolves.toEqual({
      controls: expect.arrayContaining([expect.objectContaining({ key: "fast_mode" })]),
      options: { fast_mode: true },
    });
  });

  test("starts no Claude process when the draft doesn't ask for fast mode", async () => {
    const { client, queryFactory } = createClient("extra_usage_disabled");

    await expect(client.listControls(draft)).resolves.toEqual({
      controls: expect.arrayContaining([expect.objectContaining({ key: "fast_mode" })]),
      options: {},
    });
    expect(queryFactory).not.toHaveBeenCalled();
  });

  test("answers requests that arrive together from one Claude process", async () => {
    const { client, queryFactory } = createClient("extra_usage_disabled");
    const request = { ...draft, providerOptions: { fast_mode: true } };

    const results = await Promise.allSettled([
      client.listControls(request),
      client.listControls(request),
    ]);

    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(queryFactory).toHaveBeenCalledTimes(1);
  });
});
