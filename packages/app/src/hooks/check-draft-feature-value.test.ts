import { describe, expect, it, vi } from "vitest";
import { checkDraftFeatureValue } from "./check-draft-feature-value";

const draftConfig = { provider: "claude", cwd: "/repo", model: "claude-opus-4-8" };

function createClient(result: { error?: string } | Error) {
  return {
    listProviderControls: vi.fn(async () => {
      if (result instanceof Error) {
        throw result;
      }
      return {
        provider: "claude",
        controls: [],
        options: {},
        error: result.error ?? null,
        fetchedAt: "2026-10-10T00:00:00.000Z",
        requestId: "request",
      };
    }),
  };
}

describe("checkDraftFeatureValue", () => {
  it("asks the daemon for the draft's controls with the new value", async () => {
    const client = createClient({});

    await expect(
      checkDraftFeatureValue({ client, draftConfig, key: "fast_mode", value: true }),
    ).resolves.toBeNull();
    expect(client.listProviderControls).toHaveBeenCalledWith({
      ...draftConfig,
      providerOptions: { fast_mode: true },
    });
  });

  it("returns the daemon's reason when it rejects the value", async () => {
    const client = createClient({ error: "Fast mode needs extra usage on your Claude account." });

    await expect(
      checkDraftFeatureValue({ client, draftConfig, key: "fast_mode", value: true }),
    ).resolves.toBe("Fast mode needs extra usage on your Claude account.");
  });

  it("returns the request failure when the daemon can't be asked", async () => {
    const client = createClient(new Error("Host disconnected"));

    await expect(
      checkDraftFeatureValue({ client, draftConfig, key: "fast_mode", value: true }),
    ).resolves.toBe("Host disconnected");
  });
});
