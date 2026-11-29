import { describe, expect, it } from "vitest";
import { CreateAgentPreferencesService } from "./service";
import {
  MAX_STORED_RECENT_MODELS,
  applyAgentProfilePreferences,
  applyProjectPreferenceUpdate,
  clearProjectModelOverride,
  mergeCreateAgentSelectionPreferences,
  mergeProviderPreferences,
  parseFormPreferences,
  recordRecentModel,
  rememberProjectIsolation,
  resolveProjectIsolation,
  resolveProjectPreferences,
  selectionMatchesHostDefault,
  type FormPreferences,
} from "./preferences";
import { FakeCreateAgentPreferenceStorage } from "./test-utils/fake-preference-storage";

describe("create agent preferences", () => {
  it("keeps the selected mode after saving model and thinking", async () => {
    const storage = new FakeCreateAgentPreferenceStorage();
    const preferences = new CreateAgentPreferencesService(storage);

    const modelWrite = preferences.update((current) =>
      mergeProviderPreferences({
        preferences: current,
        provider: "codex",
        updates: { model: "gpt-5.5", thinkingByModel: { "gpt-5.5": "high" } },
      }),
    );
    await storage.nextWrite();

    const modeWrite = preferences.update((current) =>
      mergeProviderPreferences({
        preferences: current,
        provider: "codex",
        updates: { mode: "full-access" },
      }),
    );

    expect(storage.pendingWriteCount()).toBe(1);
    storage.finishOldestWrite();
    await modelWrite;

    await storage.nextWrite();
    storage.finishOldestWrite();
    await modeWrite;

    expect(storage.savedPreferences()).toEqual({
      provider: "codex",
      providerPreferences: {
        codex: {
          model: "gpt-5.5",
          thinkingByModel: { "gpt-5.5": "high" },
          mode: "full-access",
        },
      },
    });
  });

  it("does not commit a failed write or leak it into the next update", async () => {
    const storage = new FakeCreateAgentPreferenceStorage();
    const preferences = new CreateAgentPreferencesService(storage);

    const failedWrite = preferences.update({ provider: "claude" });
    await storage.nextWrite();
    storage.failOldestWrite(new Error("disk full"));
    await expect(failedWrite).rejects.toThrow("disk full");

    expect(await preferences.load()).toEqual({});

    const successfulWrite = preferences.update({ isolation: "worktree" });
    await storage.nextWrite();
    storage.finishOldestWrite();
    await successfulWrite;

    expect(storage.savedPreferences()).toEqual({ isolation: "worktree" });
  });

  it("flushes the full create-agent selection into provider preferences", async () => {
    const storage = new FakeCreateAgentPreferenceStorage();
    const preferences = new CreateAgentPreferencesService(storage);

    const saveSelection = preferences.update((current) =>
      mergeCreateAgentSelectionPreferences({
        preferences: current,
        provider: "codex",
        modelId: "gpt-5.5",
        modeId: "full-access",
        thinkingOptionId: "high",
        options: { service_tier: "fast" },
      }),
    );

    await storage.nextWrite();
    storage.finishOldestWrite();
    await saveSelection;

    expect(storage.savedPreferences()).toEqual({
      provider: "codex",
      providerPreferences: {
        codex: {
          model: "gpt-5.5",
          mode: "full-access",
          thinkingByModel: { "gpt-5.5": "high" },
          options: { service_tier: "fast" },
        },
      },
    });
  });

  it("does not erase a saved mode when a later partial update has no mode", () => {
    expect(
      mergeProviderPreferences({
        preferences: {
          provider: "codex",
          providerPreferences: {
            codex: {
              model: "gpt-5.5",
              mode: "full-access",
              thinkingByModel: { "gpt-5.5": "high" },
            },
          },
        },
        provider: "codex",
        updates: {
          model: "gpt-5.6",
          mode: undefined,
          thinkingByModel: undefined,
          options: undefined,
        },
      }),
    ).toEqual({
      provider: "codex",
      providerPreferences: {
        codex: {
          model: "gpt-5.6",
          mode: "full-access",
          thinkingByModel: { "gpt-5.5": "high" },
        },
      },
    });
  });

  it("erases a saved mode when a complete selection explicitly has no mode", () => {
    expect(
      mergeCreateAgentSelectionPreferences({
        preferences: {
          provider: "pi",
          providerPreferences: { pi: { model: "anthropic/sonnet", mode: "full-access" } },
        },
        provider: "pi",
        modelId: "anthropic/sonnet",
        modeId: null,
      }),
    ).toEqual({
      provider: "pi",
      providerPreferences: { pi: { model: "anthropic/sonnet" } },
    });
  });

  it("repairs the previous provider while applying a profile", () => {
    expect(
      applyAgentProfilePreferences({
        preferences: {
          provider: "pi",
          providerPreferences: {
            pi: { model: "anthropic/sonnet", mode: "full-access" },
            mock: { model: "ten-second-stream", mode: "load-test" },
          },
        },
        previousProvider: "pi",
        previousProviderModeIds: [],
        provider: "mock",
        modelId: "one-minute-stream",
        modeId: "approval-test",
        thinkingOptionId: "",
        options: {},
      }),
    ).toEqual({
      provider: "mock",
      providerPreferences: {
        pi: { model: "anthropic/sonnet" },
        mock: { model: "one-minute-stream", mode: "approval-test", options: {} },
      },
    });
  });

  it("loads invalid stored preferences as empty preferences", () => {
    expect(parseFormPreferences({ providerPreferences: { codex: { mode: 42 } } })).toEqual({});
  });

  it("strips the explicitly supported legacy location fields", () => {
    expect(
      parseFormPreferences({
        workingDir: "/old/workspace",
        provider: "codex",
        providerPreferences: {
          codex: {
            model: "gpt-5.4-mini",
            mode: "full-access",
            thinkingOptionId: "high",
          },
        },
        serverId: "old-host",
      }),
    ).toEqual({
      provider: "codex",
      providerPreferences: {
        codex: {
          model: "gpt-5.4-mini",
          mode: "full-access",
          thinkingByModel: { "gpt-5.4-mini": "high" },
        },
      },
    });
  });

  it("reads preferences saved as featureValues as options", () => {
    expect(
      parseFormPreferences({
        provider: "codex",
        providerPreferences: { codex: { featureValues: { service_tier: "priority" } } },
      }),
    ).toEqual({
      provider: "codex",
      providerPreferences: { codex: { options: { service_tier: "priority" } } },
    });
  });

  it("reads a remembered Codex fast_mode as the service tier it meant, so the draft shows Fast", () => {
    expect(
      parseFormPreferences({
        provider: "codex",
        providerPreferences: {
          codex: { options: { fast_mode: true, sandbox_mode: "read-only" } },
          claude: { options: { fast_mode: true } },
        },
      }),
    ).toEqual({
      provider: "codex",
      providerPreferences: {
        codex: { options: { service_tier: "fast", sandbox_mode: "read-only" } },
        claude: { options: { fast_mode: true } },
      },
    });

    expect(
      parseFormPreferences({
        providerPreferences: { codex: { featureValues: { fast_mode: false } } },
      }),
    ).toEqual({ providerPreferences: { codex: { options: { service_tier: "default" } } } });

    // A tier already remembered wins over the key it replaced.
    expect(
      parseFormPreferences({
        providerPreferences: { codex: { options: { fast_mode: true, service_tier: "default" } } },
      }),
    ).toEqual({ providerPreferences: { codex: { options: { service_tier: "default" } } } });
  });

  it("keeps options that are not booleans or strings, such as a profile's sandbox settings", () => {
    const options = {
      sandbox_workspace_write: { network_access: true, writable_roots: ["/tmp"] },
      max_turns: 3,
    };

    expect(
      parseFormPreferences({ provider: "codex", providerPreferences: { codex: { options } } }),
    ).toEqual({ provider: "codex", providerPreferences: { codex: { options } } });
  });

  it("rejects unknown persisted fields outside the explicit legacy shape", () => {
    expect(parseFormPreferences({ provider: "codex", surprise: true })).toEqual({});
  });

  it("persists and reloads the workspace isolation choice", async () => {
    const storage = new FakeCreateAgentPreferenceStorage();
    const preferences = new CreateAgentPreferencesService(storage);

    const save = preferences.update({ isolation: "worktree" });
    await storage.nextWrite();
    storage.finishOldestWrite();
    await save;

    expect(storage.savedPreferences()).toEqual({ isolation: "worktree" });
    expect(await new CreateAgentPreferencesService(storage).load()).toEqual({
      isolation: "worktree",
    });
  });

  it("preserves legacy favourites across preference writes until host migration", async () => {
    const favoriteModels = [{ provider: "claude", modelId: "opus" }];
    const storage = new FakeCreateAgentPreferenceStorage({ stored: { favoriteModels } });
    const preferences = new CreateAgentPreferencesService(storage);

    const save = preferences.update({ isolation: "worktree" });
    await storage.nextWrite();
    storage.finishOldestWrite();
    await save;

    expect(storage.savedPreferences()).toEqual({ favoriteModels, isolation: "worktree" });
  });

  it("treats stored preferences without an isolation choice as undefined", () => {
    expect(parseFormPreferences({ provider: "codex" }).isolation).toBeUndefined();
  });

  it("rejects an unknown isolation value as invalid stored preferences", () => {
    expect(parseFormPreferences({ provider: "codex", isolation: "sandbox" })).toEqual({});
  });

  it("persists and reloads a terminal launch target", async () => {
    const storage = new FakeCreateAgentPreferenceStorage();
    const preferences = new CreateAgentPreferencesService(storage);

    const save = preferences.update({ launchTarget: { kind: "terminal", profileId: "claude" } });
    await storage.nextWrite();
    storage.finishOldestWrite();
    await save;

    expect(storage.savedPreferences()).toEqual({
      launchTarget: { kind: "terminal", profileId: "claude" },
    });
    expect(await new CreateAgentPreferencesService(storage).load()).toEqual({
      launchTarget: { kind: "terminal", profileId: "claude" },
    });
  });

  it("treats stored preferences without a launch target as undefined, defaulting to chat", () => {
    expect(parseFormPreferences({ provider: "codex" }).launchTarget).toBeUndefined();
  });

  it("rejects a terminal launch target missing a profileId as invalid stored preferences", () => {
    expect(parseFormPreferences({ launchTarget: { kind: "terminal" } })).toEqual({});
  });

  it("rejects an unknown launch target kind as invalid stored preferences", () => {
    expect(parseFormPreferences({ launchTarget: { kind: "shell" } })).toEqual({});
  });
});

describe("project preferences", () => {
  const pickModel = (provider: string, model: string) => (current: FormPreferences) =>
    mergeProviderPreferences({ preferences: current, provider, updates: { model } });

  it("remembers the last model per project and falls back to the global choice", () => {
    let preferences: FormPreferences = {};
    preferences = applyProjectPreferenceUpdate(
      preferences,
      "host:prj_a",
      pickModel("claude", "opus"),
    );
    preferences = applyProjectPreferenceUpdate(
      preferences,
      "host:prj_b",
      pickModel("codex", "gpt-5.5"),
    );

    expect(resolveProjectPreferences(preferences, "host:prj_a")).toMatchObject({
      provider: "claude",
      providerPreferences: { claude: { model: "opus" } },
    });
    expect(resolveProjectPreferences(preferences, "host:prj_b")).toMatchObject({
      provider: "codex",
      providerPreferences: { codex: { model: "gpt-5.5" } },
    });
    expect(resolveProjectPreferences(preferences, "host:prj_new")).toMatchObject({
      provider: "codex",
    });
    expect(parseFormPreferences(preferences)).toEqual(preferences);
  });

  it("remembers mode and feature values per project while thinking stays global", () => {
    const pick =
      (updates: Parameters<typeof mergeProviderPreferences>[0]["updates"]) =>
      (current: FormPreferences) =>
        mergeProviderPreferences({ preferences: current, provider: "claude", updates });
    let preferences: FormPreferences = {};
    preferences = applyProjectPreferenceUpdate(
      preferences,
      "host:prj_a",
      pick({ model: "opus", mode: "plan", options: { fast: true } }),
    );
    preferences = applyProjectPreferenceUpdate(
      preferences,
      "host:prj_b",
      pick({
        model: "haiku",
        mode: "bypassPermissions",
        options: { fast: false },
        thinkingByModel: { opus: "max" },
      }),
    );

    expect(
      resolveProjectPreferences(preferences, "host:prj_a").providerPreferences?.claude,
    ).toEqual({
      model: "opus",
      mode: "plan",
      options: { fast: true },
      thinkingByModel: { opus: "max" },
    });
    expect(
      resolveProjectPreferences(preferences, "host:prj_new").providerPreferences?.claude,
    ).toMatchObject({ model: "haiku", mode: "bypassPermissions", options: { fast: false } });
  });

  it("remembers isolation per project with no global fallback", () => {
    let preferences: FormPreferences = {};
    preferences = rememberProjectIsolation(preferences, "host:prj_a", "worktree");
    preferences = applyProjectPreferenceUpdate(
      preferences,
      "host:prj_a",
      pickModel("claude", "opus"),
    );

    expect(resolveProjectIsolation(preferences, "host:prj_a")).toBe("worktree");
    expect(resolveProjectIsolation(preferences, "host:prj_b")).toBeNull();
    expect(parseFormPreferences(preferences)).toEqual(preferences);
  });
});

describe("recent models", () => {
  it("records most-recently-selected models first and moves duplicates to the front", () => {
    let preferences: FormPreferences = {};
    preferences = recordRecentModel(preferences, { provider: "claude", modelId: "opus-4.6" });
    preferences = recordRecentModel(preferences, { provider: "codex", modelId: "gpt-5.4" });
    preferences = recordRecentModel(preferences, { provider: "claude", modelId: "sonnet-4.6" });
    preferences = recordRecentModel(preferences, { provider: "claude", modelId: "opus-4.6" });

    expect(preferences.recentModels).toEqual([
      { provider: "claude", modelId: "opus-4.6" },
      { provider: "claude", modelId: "sonnet-4.6" },
      { provider: "codex", modelId: "gpt-5.4" },
    ]);
  });

  it("ignores empty provider or model ids and trims whitespace", () => {
    const initial: FormPreferences = { provider: "claude" };

    expect(recordRecentModel(initial, { provider: "", modelId: "opus-4.6" })).toBe(initial);
    expect(recordRecentModel(initial, { provider: "claude", modelId: "   " })).toBe(initial);
    expect(
      recordRecentModel(initial, { provider: " codex ", modelId: " gpt-5.4 " }).recentModels,
    ).toEqual([{ provider: "codex", modelId: "gpt-5.4" }]);
  });

  it("caps stored recent models at MAX_STORED_RECENT_MODELS", () => {
    let preferences: FormPreferences = {};
    for (let index = 0; index < MAX_STORED_RECENT_MODELS + 4; index += 1) {
      preferences = recordRecentModel(preferences, {
        provider: "codex",
        modelId: `model-${index}`,
      });
    }

    expect(preferences.recentModels).toHaveLength(MAX_STORED_RECENT_MODELS);
    expect(preferences.recentModels?.[0]).toEqual({
      provider: "codex",
      modelId: `model-${MAX_STORED_RECENT_MODELS + 3}`,
    });
    expect(preferences.recentModels?.[MAX_STORED_RECENT_MODELS - 1]).toEqual({
      provider: "codex",
      modelId: "model-4",
    });
  });

  it("persists, reloads, and keeps recent models global across project preference updates", async () => {
    const storage = new FakeCreateAgentPreferenceStorage();
    const service = new CreateAgentPreferencesService(storage);
    const selectOpus = (projectCurrent: FormPreferences) =>
      recordRecentModel(
        mergeProviderPreferences({
          preferences: projectCurrent,
          provider: "claude",
          updates: { model: "opus-4.6" },
        }),
        { provider: "claude", modelId: "opus-4.6" },
      );

    const save = service.update((current) =>
      applyProjectPreferenceUpdate(current, "host:prj_a", selectOpus),
    );
    await storage.nextWrite();
    storage.finishOldestWrite();
    await save;

    const reloaded = await new CreateAgentPreferencesService(storage).load();
    expect(reloaded.recentModels).toEqual([{ provider: "claude", modelId: "opus-4.6" }]);
    expect(resolveProjectPreferences(reloaded, "host:prj_b").recentModels).toEqual([
      { provider: "claude", modelId: "opus-4.6" },
    ]);
  });

  it("rejects malformed recentModels payloads as invalid stored preferences", () => {
    expect(parseFormPreferences({ recentModels: [{ provider: "claude" }] })).toEqual({});
  });
});

describe("host default model precedence", () => {
  const hostDefault = {
    provider: "antigravity",
    model: "gemini-4-neon",
    thinkingOptionId: "high",
    modeId: "auto",
  };

  it("uses the host default model for projects without a project override, even when global preferences exist", () => {
    const preferences: FormPreferences = {
      provider: "claude",
      providerPreferences: {
        claude: { model: "claude-opus-4-6", mode: "plan" },
      },
    };

    const resolved = resolveProjectPreferences(preferences, "host:prj_fresh", hostDefault);
    expect(resolved.provider).toBe("antigravity");
    expect(resolved.providerPreferences?.antigravity).toEqual({
      model: "gemini-4-neon",
      mode: "auto",
      thinkingByModel: { "gemini-4-neon": "high" },
    });
  });

  it("saves non-default changes per project without overriding untouched projects", () => {
    let preferences: FormPreferences = {};
    preferences = applyProjectPreferenceUpdate(
      preferences,
      "host:prj_a",
      (current) =>
        mergeProviderPreferences({
          preferences: current,
          provider: "claude",
          updates: {
            model: "claude-opus-4-6",
            mode: "plan",
            thinkingByModel: { "claude-opus-4-6": "medium" },
          },
        }),
      hostDefault,
    );

    const projectA = resolveProjectPreferences(preferences, "host:prj_a", hostDefault);
    expect(projectA.provider).toBe("claude");
    expect(projectA.providerPreferences?.claude).toEqual({
      model: "claude-opus-4-6",
      mode: "plan",
      thinkingByModel: { "claude-opus-4-6": "medium" },
    });

    const projectB = resolveProjectPreferences(preferences, "host:prj_b", hostDefault);
    expect(projectB.provider).toBe("antigravity");
    expect(projectB.providerPreferences?.antigravity?.model).toBe("gemini-4-neon");
  });

  it("clears project model overrides while preserving isolation", () => {
    let preferences: FormPreferences = {};
    preferences = rememberProjectIsolation(preferences, "host:prj_a", "worktree");
    preferences = applyProjectPreferenceUpdate(
      preferences,
      "host:prj_a",
      (current) =>
        mergeProviderPreferences({
          preferences: current,
          provider: "claude",
          updates: { model: "claude-opus-4-6" },
        }),
      hostDefault,
    );

    const cleared = clearProjectModelOverride(preferences, "host:prj_a");
    expect(resolveProjectIsolation(cleared, "host:prj_a")).toBe("worktree");
    expect(resolveProjectPreferences(cleared, "host:prj_a", hostDefault).provider).toBe(
      "antigravity",
    );
  });

  it("detects when a composer selection matches the host default", () => {
    expect(
      selectionMatchesHostDefault({
        selection: {
          provider: "antigravity",
          model: "gemini-4-neon",
          modeId: "auto",
          thinkingOptionId: "high",
        },
        hostDefaultModel: hostDefault,
        resolvedDefaults: { model: "gemini-4-neon", modeId: "default", thinkingOptionId: "high" },
      }),
    ).toBe(true);

    expect(
      selectionMatchesHostDefault({
        selection: {
          provider: "antigravity",
          model: "gemini-4-neon",
          modeId: "plan",
          thinkingOptionId: "high",
        },
        hostDefaultModel: hostDefault,
        resolvedDefaults: { model: "gemini-4-neon", modeId: "default", thinkingOptionId: "high" },
      }),
    ).toBe(false);
  });
});
