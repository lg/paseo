import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultHostAppearance } from "@/hosts/appearance";
import { defaultLifecycle, type HostProfile } from "@/types/host-connection";
import { buildPaseoHostLabelMap, ShellHostResolutionCache } from "./shell-host-resolution";

function makeHost(
  serverId: string,
  label: string,
  connections: HostProfile["connections"],
): HostProfile {
  return {
    serverId,
    label,
    appearance: defaultHostAppearance(),
    lifecycle: defaultLifecycle(),
    connections,
    preferredConnectionId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("buildPaseoHostLabelMap", () => {
  it("maps direct, SSH, and daemon hostnames to Paseo host labels and ignores loopback", () => {
    const hosts = [
      makeHost("srv_local", "lg-mbp-m5", [
        { id: "c1", type: "directTcp", endpoint: "127.0.0.1:6767" },
      ]),
      makeHost("srv_claws", "claws", [
        { id: "c2", type: "remoteSsh", host: "claws@100.78.145.119" },
        { id: "c3", type: "directTcp", endpoint: "10.0.1.194:6767" },
      ]),
    ];

    const labels = buildPaseoHostLabelMap(hosts, {
      srv_local: "lg-mbp-m5.local",
      srv_claws: "clawss-macbook.taile65d0.ts.net",
    });

    expect(labels["127.0.0.1"]).toBeUndefined();
    expect(labels["lg-mbp-m5"]).toBe("lg-mbp-m5");
    expect(labels["100.78.145.119"]).toBe("claws");
    expect(labels["10.0.1.194"]).toBe("claws");
    expect(labels["clawss-macbook"]).toBe("claws");
  });
});

function resolveMockHosts(hosts: string[]) {
  const resolved: Record<string, { name: string }> = {};
  for (const h of hosts) {
    resolved[h] = { name: h === "kahiliholo-key" ? "kahiliholo" : h };
  }
  return Promise.resolve({ resolved, error: null });
}

describe("ShellHostResolutionCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("batches multiple host requests into a single RPC and notifies only matching subscribers", async () => {
    const cache = new ShellHostResolutionCache();
    const resolveHosts = vi.fn(resolveMockHosts);
    const client = { resolveHosts };

    const listenerA = vi.fn();
    const listenerB = vi.fn();
    const unsubA = cache.subscribe("srv_1", ["kahiliholo-key"], listenerA);
    const unsubB = cache.subscribe("srv_1", ["other-host"], listenerB);

    cache.request("srv_1", ["kahiliholo-key"], client);
    cache.request("srv_1", ["192.168.1.1"], client);
    cache.request("srv_1", ["kahiliholo-key"], client);

    expect(resolveHosts).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);

    expect(resolveHosts).toHaveBeenCalledTimes(1);
    expect(resolveHosts).toHaveBeenCalledWith(["kahiliholo-key", "192.168.1.1"]);
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).not.toHaveBeenCalled();
    expect(cache.readResolvedMap("srv_1", ["kahiliholo-key"])).toEqual({
      "kahiliholo-key": { name: "kahiliholo" },
    });

    // Cached requests do not fire another RPC within TTL.
    cache.request("srv_1", ["kahiliholo-key"], client);
    await vi.advanceTimersByTimeAsync(20);
    expect(resolveHosts).toHaveBeenCalledTimes(1);

    unsubA();
    unsubB();
    cache.clear();
  });
});
