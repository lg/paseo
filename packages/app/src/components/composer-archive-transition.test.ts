import { describe, expect, it } from "vitest";
import {
  resolveAgentFooterMode,
  shouldAnimateAgentFooterSwap,
} from "@/components/composer-archive-transition";

describe("resolveAgentFooterMode", () => {
  it("returns none when no agent id is present", () => {
    expect(
      resolveAgentFooterMode({
        agentId: undefined,
        isWorkspaceArchiveSettling: false,
        showArchivedWorkspaceCallout: false,
        archivedAt: null,
        isArchivingCurrentAgent: false,
      }),
    ).toBe("none");
  });

  it("holds composer mode while workspace archive is settling", () => {
    expect(
      resolveAgentFooterMode({
        agentId: "agent-1",
        isWorkspaceArchiveSettling: true,
        showArchivedWorkspaceCallout: true,
        archivedAt: new Date("2026-11-30T00:00:00.000Z"),
        isArchivingCurrentAgent: true,
      }),
    ).toBe("composer");
  });

  it("prefers archived-workspace callout over archived-agent callout once settled", () => {
    expect(
      resolveAgentFooterMode({
        agentId: "agent-1",
        isWorkspaceArchiveSettling: false,
        showArchivedWorkspaceCallout: true,
        archivedAt: new Date("2026-11-30T00:00:00.000Z"),
        isArchivingCurrentAgent: false,
      }),
    ).toBe("archived-workspace");
  });

  it("returns archived-agent when only the agent is archived", () => {
    expect(
      resolveAgentFooterMode({
        agentId: "agent-1",
        isWorkspaceArchiveSettling: false,
        showArchivedWorkspaceCallout: false,
        archivedAt: new Date("2026-11-30T00:00:00.000Z"),
        isArchivingCurrentAgent: false,
      }),
    ).toBe("archived-agent");
  });

  it("returns none when archiving the current agent directly", () => {
    expect(
      resolveAgentFooterMode({
        agentId: "agent-1",
        isWorkspaceArchiveSettling: false,
        showArchivedWorkspaceCallout: false,
        archivedAt: null,
        isArchivingCurrentAgent: true,
      }),
    ).toBe("none");
  });
});

describe("shouldAnimateAgentFooterSwap", () => {
  it("animates between composer and archived callout modes in both directions", () => {
    expect(shouldAnimateAgentFooterSwap("composer", "archived-workspace")).toBe(true);
    expect(shouldAnimateAgentFooterSwap("archived-workspace", "composer")).toBe(true);
    expect(shouldAnimateAgentFooterSwap("composer", "archived-agent")).toBe(true);
    expect(shouldAnimateAgentFooterSwap("archived-agent", "composer")).toBe(true);
  });

  it("skips animation for identical modes, callout-to-callout changes, and none", () => {
    expect(shouldAnimateAgentFooterSwap("composer", "composer")).toBe(false);
    expect(shouldAnimateAgentFooterSwap("archived-workspace", "archived-workspace")).toBe(false);
    expect(shouldAnimateAgentFooterSwap("archived-workspace", "archived-agent")).toBe(false);
    expect(shouldAnimateAgentFooterSwap("archived-agent", "archived-workspace")).toBe(false);
    expect(shouldAnimateAgentFooterSwap("none", "composer")).toBe(false);
    expect(shouldAnimateAgentFooterSwap("composer", "none")).toBe(false);
  });
});
