import { describe, expect, it } from "vitest";
import type {
  ProviderSelectionModelRow,
  ProviderSelectorProvider,
} from "@/provider-selection/provider-selection";
import {
  resolveInitialModelBrowserView,
  resolveModelBrowserAllView,
  resolveRecentModelRows,
  shouldShowProviderRecentModels,
  groupProfilesByProviderModel,
  resolveModelBrowserScrolling,
} from "./model-browser-view";

function provider(
  id: string,
  label: string,
  rows: ProviderSelectionModelRow[] = [],
): ProviderSelectorProvider {
  return {
    id,
    label,
    modelSelection: { kind: "models", rows },
  };
}

function modelRow(
  providerId: string,
  providerLabel: string,
  modelId: string,
  modelLabel: string,
): ProviderSelectionModelRow {
  return {
    favoriteKey: `${providerId}:${modelId}`,
    provider: providerId,
    providerLabel,
    modelId,
    modelLabel,
    description: modelId,
  };
}

describe("model browser scrolling", () => {
  it("participates in native compact bottom-sheet scrolling", () => {
    expect(resolveModelBrowserScrolling({ isNative: true, isCompact: true })).toBe("sheet");
  });

  it.each([
    { platform: "native wide", isNative: true, isCompact: false },
    { platform: "compact web", isNative: false, isCompact: true },
    { platform: "wide web", isNative: false, isCompact: false },
  ])("owns scrolling on $platform surfaces", ({ isNative, isCompact }) => {
    expect(resolveModelBrowserScrolling({ isNative, isCompact })).toBe("independent");
  });
});

describe("model browser initial view", () => {
  const codex = provider("codex", "Codex");
  const pi = provider("pi", "Pi");

  it("opens a sole provider directly", () => {
    expect(
      resolveInitialModelBrowserView({
        providers: [pi],
        selectedProvider: "",
        selectedModel: "",
        hasProfiles: false,
        hasRecentModels: false,
      }),
    ).toEqual({ kind: "provider", providerId: "pi", providerLabel: "Pi" });
  });

  it("opens the selected provider when there is one", () => {
    expect(
      resolveInitialModelBrowserView({
        providers: [codex, pi],
        selectedProvider: "pi",
        selectedModel: "pi-pro",
        hasProfiles: false,
        hasRecentModels: false,
      }),
    ).toEqual({ kind: "provider", providerId: "pi", providerLabel: "Pi" });
  });

  it("opens the root so pinned profiles are reachable", () => {
    expect(
      resolveInitialModelBrowserView({
        providers: [codex, pi],
        selectedProvider: "pi",
        selectedModel: "pi-pro",
        hasProfiles: true,
        hasRecentModels: false,
      }),
    ).toEqual({ kind: "all" });
  });

  it("opens the root so recent models are reachable without clicking back", () => {
    expect(
      resolveInitialModelBrowserView({
        providers: [codex, pi],
        selectedProvider: "pi",
        selectedModel: "pi-pro",
        hasProfiles: false,
        hasRecentModels: true,
      }),
    ).toEqual({ kind: "all" });
  });

  it("opens a sole provider directly regardless of root content", () => {
    expect(
      resolveInitialModelBrowserView({
        providers: [pi],
        selectedProvider: "pi",
        selectedModel: "pi-pro",
        hasProfiles: true,
        hasRecentModels: true,
      }),
    ).toEqual({ kind: "provider", providerId: "pi", providerLabel: "Pi" });
  });

  it("falls back to the root when the selected provider is gone", () => {
    expect(
      resolveInitialModelBrowserView({
        providers: [codex, pi],
        selectedProvider: "gemini",
        selectedModel: "gemini-3",
        hasProfiles: false,
        hasRecentModels: false,
      }),
    ).toEqual({ kind: "all" });
  });
});

describe("resolveRecentModelRows", () => {
  const claude = provider("claude", "Claude Code", [
    modelRow("claude", "Claude Code", "opus-4.6", "Opus 4.6"),
    modelRow("claude", "Claude Code", "sonnet-4.6", "Sonnet 4.6"),
    modelRow("claude", "Claude Code", "", "Default"),
  ]);
  const codex = provider("codex", "Codex", [
    modelRow("codex", "Codex", "gpt-5.4", "GPT-5.4"),
    modelRow("codex", "Codex", "gpt-5.4-mini", "GPT-5.4 Mini"),
  ]);
  const loading: ProviderSelectorProvider = {
    id: "pi",
    label: "Pi",
    modelSelection: { kind: "loading" },
  };
  const providers = [claude, codex, loading];

  it("returns up to 3 recent models in MRU order and skips unavailable or duplicate entries", () => {
    const rows = resolveRecentModelRows({
      providers,
      recentModels: [
        { provider: "pi", modelId: "gemini-2.5" },
        { provider: "claude", modelId: "opus-4.6" },
        { provider: "codex", modelId: "gpt-5.4" },
        { provider: "claude", modelId: "opus-4.6" },
        { provider: "claude", modelId: "removed-model" },
        { provider: "claude", modelId: "sonnet-4.6" },
        { provider: "codex", modelId: "gpt-5.4-mini" },
      ],
    });

    expect(rows.map((row) => row.favoriteKey)).toEqual([
      "claude:opus-4.6",
      "codex:gpt-5.4",
      "claude:sonnet-4.6",
    ]);
  });

  it("filters recent models to a single provider when providerId is set", () => {
    const rows = resolveRecentModelRows({
      providers,
      providerId: "codex",
      recentModels: [
        { provider: "claude", modelId: "opus-4.6" },
        { provider: "codex", modelId: "gpt-5.4" },
        { provider: "codex", modelId: "gpt-5.4-mini" },
      ],
    });

    expect(rows.map((row) => row.favoriteKey)).toEqual(["codex:gpt-5.4", "codex:gpt-5.4-mini"]);
  });

  it("ignores synthetic empty-id default rows", () => {
    expect(
      resolveRecentModelRows({
        providers,
        recentModels: [{ provider: "claude", modelId: "" }],
      }),
    ).toEqual([]);
  });
});

describe("shouldShowProviderRecentModels", () => {
  it("only shows a Recent section inside a provider view when the list has at least 5 models", () => {
    expect(shouldShowProviderRecentModels({ providerModelCount: 4, recentCount: 2 })).toBe(false);
    expect(shouldShowProviderRecentModels({ providerModelCount: 5, recentCount: 0 })).toBe(false);
    expect(shouldShowProviderRecentModels({ providerModelCount: 5, recentCount: 1 })).toBe(true);
  });
});

describe("groupProfilesByProviderModel", () => {
  it("groups profiles by provider and model, skipping profiles without a model", () => {
    const lookup = groupProfilesByProviderModel([
      { provider: "claude", modelId: "opus-5" },
      { provider: "claude", modelId: "opus-5" },
      { provider: "claude", modelId: "sonnet-4.6" },
      { provider: "claude", modelId: "" },
      { provider: "codex", modelId: "gpt-5.4" },
    ]);

    expect(lookup.get("claude:opus-5")).toHaveLength(2);
    expect(lookup.get("claude:sonnet-4.6")).toHaveLength(1);
    expect(lookup.get("codex:gpt-5.4")).toHaveLength(1);
    expect(lookup.has("claude:")).toBe(false);
  });

  it("trims model ids so whitespace cannot create a separate key", () => {
    const lookup = groupProfilesByProviderModel([
      { provider: "claude", modelId: "opus-5" },
      { provider: "claude", modelId: "  opus-5  " },
    ]);

    expect(lookup.get("claude:opus-5")).toHaveLength(2);
  });

  it("returns an empty map for no refs", () => {
    expect(groupProfilesByProviderModel([]).size).toBe(0);
  });
});

describe("model browser all view", () => {
  const claude = provider("claude", "Claude Code", [
    modelRow("claude", "Claude Code", "opus-5", "Opus 5"),
    modelRow("claude", "Claude Code", "sonnet-4.6", "Sonnet 4.6"),
  ]);
  const copilot = provider("copilot", "Copilot", [
    modelRow("copilot", "Copilot", "claude-opus-5", "Opus 5"),
  ]);
  const codex = provider("codex", "Codex", [modelRow("codex", "Codex", "gpt-5.4", "GPT-5.4")]);
  const providers = [claude, copilot, codex];

  it("browses providers while the query is empty", () => {
    expect(
      resolveModelBrowserAllView({ providers, normalizedQuery: "", isSearchFocused: false }),
    ).toEqual({
      kind: "browse",
    });
  });

  it("shows every searchable model as soon as empty search receives focus", () => {
    const view = resolveModelBrowserAllView({
      providers,
      normalizedQuery: "",
      isSearchFocused: true,
    });

    expect(view.kind).toBe("searchResults");
    expect(view.kind === "searchResults" ? view.rows.map((row) => row.favoriteKey) : []).toEqual([
      "claude:opus-5",
      "claude:sonnet-4.6",
      "copilot:claude-opus-5",
      "codex:gpt-5.4",
    ]);
  });

  it("ranks the same model label across every provider that offers it", () => {
    const view = resolveModelBrowserAllView({
      providers,
      normalizedQuery: "opus",
      isSearchFocused: true,
    });

    expect(view.kind).toBe("searchResults");
    expect(view.kind === "searchResults" ? view.rows.map((row) => row.favoriteKey) : []).toEqual([
      "claude:opus-5",
      "copilot:claude-opus-5",
    ]);
  });

  it("matches models by their provider label", () => {
    const view = resolveModelBrowserAllView({
      providers,
      normalizedQuery: "codex",
      isSearchFocused: true,
    });

    expect(view.kind === "searchResults" ? view.rows.map((row) => row.modelId) : []).toEqual([
      "gpt-5.4",
    ]);
  });

  it("reports no matches instead of falling back to the provider list", () => {
    expect(
      resolveModelBrowserAllView({
        providers,
        normalizedQuery: "zzzz",
        isSearchFocused: true,
      }),
    ).toEqual({ kind: "noSearchMatches" });
  });

  it("ignores providers that are still loading or errored", () => {
    const loading: ProviderSelectorProvider = {
      id: "opencode",
      label: "OpenCode",
      modelSelection: { kind: "loading" },
    };
    const failed: ProviderSelectorProvider = {
      id: "pi",
      label: "Pi",
      modelSelection: { kind: "error", message: "unavailable" },
    };

    expect(
      resolveModelBrowserAllView({
        providers: [loading, failed],
        normalizedQuery: "opus",
        isSearchFocused: true,
      }),
    ).toEqual({ kind: "noSearchMatches" });
  });
});
