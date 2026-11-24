import { describe, expect, it, vi } from "vitest";
import { createChangeRequestRouter } from "./change-request-router.js";
import type { ChangeRequestSource } from "./change-request-source.js";
import { createForgeResolver } from "./forge-resolver.js";
import type { ForgeService } from "./forge-service.js";

function createFakeSource(
  forge: string,
  canonicalize: (url: string) => string,
): ChangeRequestSource {
  return {
    resolve: canonicalize,
    describe: (url) => `${forge}:${url}`,
    observe: () => () => {},
  };
}

function createFakeForgeService(changeRequests?: ChangeRequestSource): ForgeService {
  return {
    ...(changeRequests ? { changeRequests } : {}),
    invalidate() {},
  } as unknown as ForgeService;
}

describe("createChangeRequestRouter", () => {
  it("routes cloud hosts without probing and delegates canonicalization to the matched forge", async () => {
    const probeForge = vi.fn(async () => {
      throw new Error("cloud host must not trigger a probe");
    });
    const githubSource = createFakeSource(
      "github",
      (url) => `https://github.com/canonical/${new URL(url).pathname.split("/").at(-1)}`,
    );
    const gitlabSource = createFakeSource(
      "gitlab",
      (url) => `https://gitlab.com/canonical/${new URL(url).pathname.split("/").at(-1)}`,
    );
    const resolver = createForgeResolver({
      probeForge,
      createService: (forge) => {
        if (forge === "github") return createFakeForgeService(githubSource);
        if (forge === "gitlab") return createFakeForgeService(gitlabSource);
        return null;
      },
    });
    const router = createChangeRequestRouter({ forgeResolver: resolver });

    await expect(router.resolve("https://GitHub.com/Org/Repo/pull/7")).resolves.toEqual({
      forge: "github",
      url: "https://github.com/canonical/7",
    });
    await expect(
      router.resolve("https://gitlab.com/org/sub/repo/-/merge_requests/12"),
    ).resolves.toEqual({
      forge: "gitlab",
      url: "https://gitlab.com/canonical/12",
    });
    expect(probeForge).not.toHaveBeenCalled();
    expect(router.source("github")?.describe("u")).toBe("github:u");
    expect(router.source("gitlab")?.describe("u")).toBe("gitlab:u");
    expect(router.source("github")).toBe(router.source("github"));
  });

  it("multiplexes concurrent observers for the same URL over one upstream watch", async () => {
    const releaseUpstream = vi.fn();
    let upstreamCallbacks: Parameters<ChangeRequestSource["observe"]>[1] | null = null;
    const observe = vi.fn<ChangeRequestSource["observe"]>((_url, callbacks) => {
      upstreamCallbacks = callbacks;
      return releaseUpstream;
    });
    const githubSource: ChangeRequestSource = {
      resolve: (url) => url,
      describe: (url) => url,
      observe,
    };
    const resolver = createForgeResolver({
      probeForge: async () => null,
      createService: (forge) => (forge === "github" ? createFakeForgeService(githubSource) : null),
    });
    const router = createChangeRequestRouter({ forgeResolver: resolver });
    const source = router.source("github")!;

    const firstSnapshots: string[] = [];
    const secondSnapshots: string[] = [];
    const releaseFirst = source.observe("https://github.com/acme/repo/pull/5", {
      knownActivity: () => new Set(["c1", "c2"]),
      snapshot: async (snap) => {
        firstSnapshots.push(snap.state);
      },
      error: () => {},
    });
    const releaseSecond = source.observe("https://github.com/acme/repo/pull/5", {
      knownActivity: () => new Set(["c2"]),
      snapshot: async (snap) => {
        secondSnapshots.push(snap.state);
      },
      error: () => {},
    });

    expect(observe).toHaveBeenCalledTimes(1);
    expect([...(upstreamCallbacks!.knownActivity?.() ?? [])]).toEqual(["c2"]);

    await upstreamCallbacks!.snapshot({
      state: "merged",
      headSha: "abc",
      checksState: "passed",
      checks: [],
      reviewDecision: null,
      activity: [],
    });

    expect(firstSnapshots).toEqual(["merged"]);
    expect(secondSnapshots).toEqual(["merged"]);

    releaseFirst();
    expect(releaseUpstream).not.toHaveBeenCalled();
    releaseSecond();
    expect(releaseUpstream).toHaveBeenCalledTimes(1);
  });

  it("handles an observer unsubscribing during fan-out and does not replay stale snapshots to late joiners", async () => {
    const releaseUpstream = vi.fn();
    let upstreamCallbacks: Parameters<ChangeRequestSource["observe"]>[1] | null = null;
    const observe = vi.fn<ChangeRequestSource["observe"]>((_url, callbacks) => {
      upstreamCallbacks = callbacks;
      return releaseUpstream;
    });
    const githubSource: ChangeRequestSource = {
      resolve: (url) => url,
      describe: (url) => url,
      observe,
    };
    const resolver = createForgeResolver({
      probeForge: async () => null,
      createService: (forge) => (forge === "github" ? createFakeForgeService(githubSource) : null),
    });
    const router = createChangeRequestRouter({ forgeResolver: resolver });
    const source = router.source("github")!;

    const secondSnapshots: string[] = [];
    const lateSnapshots: string[] = [];
    let releaseFirst: () => void = () => {};
    releaseFirst = source.observe("https://github.com/acme/repo/pull/6", {
      knownActivity: () => new Set(["c1"]),
      snapshot: async () => {
        releaseFirst();
      },
      error: () => {},
    });
    const releaseSecond = source.observe("https://github.com/acme/repo/pull/6", {
      knownActivity: () => new Set(["c1"]),
      snapshot: async (snap) => {
        secondSnapshots.push(snap.state);
      },
      error: () => {},
    });

    await upstreamCallbacks!.snapshot({
      state: "open",
      headSha: "sha-1",
      checksState: "pending",
      checks: [],
      reviewDecision: null,
      activity: [],
    });

    expect(secondSnapshots).toEqual(["open"]);
    expect(releaseUpstream).not.toHaveBeenCalled();

    const releaseLate = source.observe("https://github.com/acme/repo/pull/6", {
      knownActivity: () => new Set(["c1"]),
      snapshot: async (snap) => {
        lateSnapshots.push(snap.state);
      },
      error: () => {},
    });
    await Promise.resolve();
    expect(lateSnapshots).toEqual([]);

    await upstreamCallbacks!.snapshot({
      state: "merged",
      headSha: "sha-1",
      checksState: "passed",
      checks: [],
      reviewDecision: null,
      activity: [],
    });
    expect(lateSnapshots).toEqual(["merged"]);

    releaseSecond();
    expect(releaseUpstream).not.toHaveBeenCalled();
    releaseLate();
    expect(releaseUpstream).toHaveBeenCalledTimes(1);
  });

  it("does not deliver an in-flight partial poll to a listener that joined after knownActivity was sampled", async () => {
    let upstreamCallbacks: Parameters<ChangeRequestSource["observe"]>[1] | null = null;
    const githubSource: ChangeRequestSource = {
      resolve: (url) => url,
      describe: (url) => url,
      observe: (_url, callbacks) => {
        upstreamCallbacks = callbacks;
        return () => {};
      },
    };
    const resolver = createForgeResolver({
      probeForge: async () => null,
      createService: (forge) => (forge === "github" ? createFakeForgeService(githubSource) : null),
    });
    const router = createChangeRequestRouter({ forgeResolver: resolver });
    const source = router.source("github")!;

    const firstReceived: string[][] = [];
    const joinedMidPollReceived: string[][] = [];
    const releaseFirst = source.observe("https://github.com/acme/repo/pull/7", {
      knownActivity: () => new Set(["c-old"]),
      snapshot: async (snap) => {
        firstReceived.push(snap.activity.map((a) => a.id));
      },
      error: () => {},
    });

    // Upstream poller starts a poll and samples knownActivity (only first listener is present).
    expect([...(upstreamCallbacks!.knownActivity?.() ?? [])]).toEqual(["c-old"]);

    // Second listener with no baseline joins while pagination is in flight.
    const releaseSecond = source.observe("https://github.com/acme/repo/pull/7", {
      knownActivity: () => new Set(),
      snapshot: async (snap) => {
        joinedMidPollReceived.push(snap.activity.map((a) => a.id));
      },
      error: () => {},
    });

    // Partial poll filtered against "c-old" finishes: only first listener receives it.
    await upstreamCallbacks!.snapshot({
      state: "open",
      headSha: "sha-1",
      checksState: "passed",
      checks: [],
      reviewDecision: null,
      activity: [],
    });
    expect(firstReceived).toEqual([[]]);
    expect(joinedMidPollReceived).toEqual([]);

    // Next poll samples knownActivity across both listeners (empty intersection) and delivers full history.
    expect([...(upstreamCallbacks!.knownActivity?.() ?? [])]).toEqual([]);
    await upstreamCallbacks!.snapshot({
      state: "open",
      headSha: "sha-1",
      checksState: "passed",
      checks: [],
      reviewDecision: null,
      activity: [{ id: "c-old", kind: "comment", url: "https://github.com/acme/repo/pull/7#c1" }],
    });
    expect(joinedMidPollReceived).toEqual([["c-old"]]);

    releaseFirst();
    releaseSecond();
  });

  it("probes self-hosted hosts before parsing the URL path", async () => {
    const probeForge = vi.fn(async (host: string) =>
      host === "git.corp.internal" ? "gitlab" : null,
    );
    const gitlabResolve = vi.fn(() => "https://git.corp.internal/team/app/-/merge_requests/9");
    const githubResolve = vi.fn(() => {
      throw new Error("github must not parse a gitlab host");
    });
    const resolver = createForgeResolver({
      probeForge,
      createService: (forge) => {
        if (forge === "github")
          return createFakeForgeService(createFakeSource("github", githubResolve));
        if (forge === "gitlab")
          return createFakeForgeService(createFakeSource("gitlab", gitlabResolve));
        return null;
      },
    });
    const router = createChangeRequestRouter({ forgeResolver: resolver });

    await expect(
      router.resolve("https://git.corp.internal/team/app/-/merge_requests/9"),
    ).resolves.toEqual({
      forge: "gitlab",
      url: "https://git.corp.internal/team/app/-/merge_requests/9",
    });
    expect(probeForge).toHaveBeenCalledWith("git.corp.internal");
    expect(gitlabResolve).toHaveBeenCalledTimes(1);
    expect(githubResolve).not.toHaveBeenCalled();
  });

  it("rejects unrecognized hosts, credentials, non-http schemes, and forges without watch support", async () => {
    const resolver = createForgeResolver({
      probeForge: async () => null,
      createService: (forge) => {
        if (forge === "gitea") return createFakeForgeService();
        return null;
      },
    });
    const router = createChangeRequestRouter({ forgeResolver: resolver });

    await expect(router.resolve("not a url")).rejects.toThrow(/change request URL/i);
    await expect(router.resolve("ftp://github.com/org/repo/pull/1")).rejects.toThrow(
      /change request URL/i,
    );
    await expect(router.resolve("https://user:pass@github.com/org/repo/pull/1")).rejects.toThrow(
      /change request URL/i,
    );
    await expect(router.resolve("https://unknown.example.com/org/repo/pull/1")).rejects.toThrow(
      /unknown\.example\.com/,
    );
    await expect(router.resolve("https://gitea.com/org/repo/pulls/1")).rejects.toThrow(
      /not supported.*gitea/i,
    );
    expect(router.source("gitea")).toBeNull();
    expect(router.source("unknown")).toBeNull();
  });
});
