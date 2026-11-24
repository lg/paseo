import { normalizeHost } from "@getpaseo/protocol/git-remote";
import type { ChangeRequestSource } from "./change-request-source.js";
import type { ForgeResolver } from "./forge-resolver.js";

export interface ResolvedChangeRequest {
  forge: string;
  url: string;
}

export interface ChangeRequestRouter {
  /** Route a user-supplied URL host-first through registered forges and canonicalize it. */
  resolve(url: string): Promise<ResolvedChangeRequest>;
  /** Return the watch source for a known forge id without probing the network. */
  source(forge: string): ChangeRequestSource | null;
}

export interface CreateChangeRequestRouterOptions {
  forgeResolver: Pick<ForgeResolver, "resolveHost" | "getService">;
}

type ObserveCallbacks = Parameters<ChangeRequestSource["observe"]>[1];

/**
 * Underlying forge pollers track one callback set per URL. Wrap each source so independent
 * consumers (agent watches, workspace snoozes, sibling workspaces) share one poll per URL instead
 * of overwriting each other.
 */
function multiplexChangeRequestSource(upstream: ChangeRequestSource): ChangeRequestSource {
  interface SharedWatch {
    listeners: Set<ObserveCallbacks>;
    // Listeners present when the upstream poller sampled `knownActivity()`. Delivering the
    // resulting snapshot only to those participants prevents a listener joining mid-poll from
    // receiving a comment list filtered against older listeners' baselines.
    inFlightParticipants: Set<ObserveCallbacks> | null;
    release: () => void;
  }

  const shared = new Map<string, SharedWatch>();

  function intersectKnownActivity(listeners: Set<ObserveCallbacks>): ReadonlySet<string> {
    let common: Set<string> | null = null;
    for (const listener of listeners) {
      const known = listener.knownActivity?.();
      if (!known || known.size === 0) return new Set();
      if (common === null) {
        common = new Set(known);
      } else {
        for (const id of common) {
          if (!known.has(id)) common.delete(id);
        }
      }
    }
    return common ?? new Set();
  }

  return {
    resolve: (url) => upstream.resolve(url),
    describe: (url) => upstream.describe(url),
    observe(url, callbacks) {
      let entry = shared.get(url);
      if (!entry) {
        const listeners = new Set<ObserveCallbacks>([callbacks]);
        const release = upstream.observe(url, {
          knownActivity: () => {
            if (shared.get(url) !== created) return new Set();
            created.inFlightParticipants = new Set(listeners);
            return intersectKnownActivity(created.inFlightParticipants);
          },
          snapshot: async (snapshot) => {
            if (shared.get(url) !== created) return;
            const participants = created.inFlightParticipants ?? listeners;
            created.inFlightParticipants = null;
            const current = Array.from(participants).filter((listener) => listeners.has(listener));
            await Promise.all(
              current.map((listener) =>
                Promise.resolve(listener.snapshot(snapshot)).catch((error) => {
                  listener.error(error);
                }),
              ),
            );
          },
          error: (error) => {
            if (shared.get(url) !== created) return;
            created.inFlightParticipants = null;
            for (const listener of Array.from(listeners)) {
              listener.error(error);
            }
          },
        });
        const created: SharedWatch = { listeners, inFlightParticipants: null, release };
        shared.set(url, created);
        entry = created;
      } else {
        entry.listeners.add(callbacks);
      }

      const active = entry;
      return () => {
        active.listeners.delete(callbacks);
        if (active.listeners.size === 0 && shared.get(url) === active) {
          shared.delete(url);
          active.release();
        }
      };
    },
  };
}

function extractUrlHost(input: string): { trimmed: string; host: string; authority: string } {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    throw new Error("Enter a supported change request URL.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Enter a supported change request URL.");
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error("Enter a supported change request URL.");
  }
  const host = normalizeHost(parsed.hostname);
  if (!host) {
    throw new Error("Enter a supported change request URL.");
  }
  return { trimmed, host, authority: parsed.port ? `${host}:${parsed.port}` : host };
}

/**
 * Host-first router for change request watches. Resolves the target forge from
 * the URL host via ForgeResolver (cloud match first, then cached CLI auth
 * probe) before delegating path parsing and canonicalization to that forge's
 * ChangeRequestSource.
 */
export function createChangeRequestRouter({
  forgeResolver,
}: CreateChangeRequestRouterOptions): ChangeRequestRouter {
  const multiplexedBySource = new WeakMap<ChangeRequestSource, ChangeRequestSource>();

  function wrapSource(
    upstream: ChangeRequestSource | null | undefined,
  ): ChangeRequestSource | null {
    if (!upstream) return null;
    let wrapped = multiplexedBySource.get(upstream);
    if (!wrapped) {
      wrapped = multiplexChangeRequestSource(upstream);
      multiplexedBySource.set(upstream, wrapped);
    }
    return wrapped;
  }

  return {
    async resolve(input: string): Promise<ResolvedChangeRequest> {
      const { trimmed, host, authority } = extractUrlHost(input);
      const resolution =
        (await forgeResolver.resolveHost(authority)) ??
        (authority === host ? null : await forgeResolver.resolveHost(host));
      if (!resolution) {
        throw new Error(
          `Could not recognize a supported forge for host ${host}. Authenticate the forge CLI for this host first.`,
        );
      }
      const source = resolution.service.changeRequests;
      if (!source) {
        throw new Error(`Change request watches are not supported for ${resolution.forge} yet.`);
      }
      return {
        forge: resolution.forge,
        url: source.resolve(trimmed),
      };
    },

    source(forge: string): ChangeRequestSource | null {
      return wrapSource(forgeResolver.getService(forge)?.changeRequests);
    },
  };
}
