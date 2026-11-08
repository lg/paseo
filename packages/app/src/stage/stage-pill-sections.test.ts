import { describe, expect, it } from "vitest";
import { findWorkspaceNameOnBranch, resolveStagePillSections } from "./stage-pill-sections";

describe("resolveStagePillSections", () => {
  it("hides the pill when the bundle and the daemon both run origin/lg", () => {
    expect(resolveStagePillSections({ frontend: null, backend: { label: null } })).toBeNull();
  });

  it("shows head for the side that runs origin/lg", () => {
    expect(resolveStagePillSections({ frontend: "sour-moth", backend: { label: null } })).toEqual([
      "sour-moth",
      "head",
    ]);
    expect(resolveStagePillSections({ frontend: null, backend: { label: "sour-moth" } })).toEqual([
      "head",
      "sour-moth",
    ]);
  });

  it("shows both branches when the sides differ", () => {
    expect(
      resolveStagePillSections({ frontend: "sour-moth", backend: { label: "epic-gecko" } }),
    ).toEqual(["sour-moth", "epic-gecko"]);
  });

  it("shows one section when both sides run the same branch", () => {
    expect(
      resolveStagePillSections({ frontend: "sour-moth", backend: { label: "sour-moth" } }),
    ).toEqual(["sour-moth"]);
  });

  it("marks a daemon that reports no label as unknown", () => {
    expect(resolveStagePillSections({ frontend: null, backend: { label: undefined } })).toEqual([
      "head",
      "?",
    ]);
    expect(
      resolveStagePillSections({ frontend: "sour-moth", backend: { label: undefined } }),
    ).toEqual(["sour-moth", "?"]);
  });

  it("shows the daemon as unknown until it connects, but nothing for a head bundle", () => {
    expect(
      resolveStagePillSections({
        frontend: "sour-moth",
        backend: { label: undefined, pending: true },
      }),
    ).toEqual(["sour-moth", "?"]);
    expect(
      resolveStagePillSections({ frontend: null, backend: { label: undefined, pending: true } }),
    ).toBeNull();
  });

  it("shows only the bundle where the app has no daemon of its own", () => {
    expect(resolveStagePillSections({ frontend: "sour-moth" })).toEqual(["sour-moth"]);
    expect(resolveStagePillSections({ frontend: null })).toBeNull();
  });
});

describe("findWorkspaceNameOnBranch", () => {
  const workspaces = [
    { name: "Fix completion toast", gitRuntime: { currentBranch: "fix-completion-toast" } },
    { name: "Stage branch and show staging pill", gitRuntime: { currentBranch: "stage-pill" } },
    { name: "No git", gitRuntime: null },
  ];

  it("names the workspace checked out on the staged branch", () => {
    expect(findWorkspaceNameOnBranch(workspaces, "stage-pill")).toBe(
      "Stage branch and show staging pill",
    );
  });

  it("finds nothing when no workspace is on the branch", () => {
    expect(findWorkspaceNameOnBranch(workspaces, "gone")).toBeNull();
  });
});
