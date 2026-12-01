import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ResolvedShellHost } from "@getpaseo/protocol/messages";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected, useHosts } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import type { HostProfile } from "@/types/host-connection";
import {
  extractResolvableHosts,
  resolveShellTargetHops,
  type ShellTargetHop,
} from "./shell-command-summary";

const CACHE_TTL_MS = 5 * 60_000;
const BATCH_WINDOW_MS = 16;
const MAX_BATCH_SIZE = 128;
const EMPTY_RECORD: Readonly<Record<string, ResolvedShellHost>> = Object.freeze({});
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);

export interface ResolveHostsClient {
  resolveHosts(hosts: string[]): Promise<{
    resolved: Record<string, ResolvedShellHost>;
    error: string | null;
  }>;
}

interface CacheEntry {
  value: ResolvedShellHost;
  expiresAt: number;
}

interface ServerResolutionBucket {
  entries: Map<string, CacheEntry>;
  pending: Set<string>;
  inFlight: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
  client: ResolveHostsClient | null;
  listeners: Map<string, Set<() => void>>;
  version: number;
}

function stripPort(withoutScheme: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(withoutScheme);
  if (bracketed) return bracketed[1];
  const colonIdx = withoutScheme.lastIndexOf(":");
  if (
    colonIdx > 0 &&
    withoutScheme.indexOf(":") === colonIdx &&
    /^\d+$/.test(withoutScheme.slice(colonIdx + 1))
  ) {
    return withoutScheme.slice(0, colonIdx);
  }
  return withoutScheme;
}

function stripHostPortAndSuffix(raw: string): string {
  const trimmed = raw.trim().replace(/^[^@]+@/, "");
  const withoutScheme = trimmed.replace(/^[a-z]+:\/\//i, "").split("/")[0] ?? "";
  return stripPort(withoutScheme)
    .replace(/\.+$/, "")
    .replace(/\.[\w-]+\.ts\.net$/i, "")
    .replace(/\.local$/i, "");
}

export function buildPaseoHostLabelMap(
  hosts: readonly HostProfile[],
  serverHostnames: Readonly<Record<string, string | null | undefined>>,
): Record<string, string> {
  const labels: Record<string, string> = {};
  const register = (rawKey: string | null | undefined, label: string) => {
    if (!rawKey) return;
    const cleaned = stripHostPortAndSuffix(rawKey);
    if (!cleaned || LOOPBACK_HOSTS.has(cleaned.toLowerCase())) return;
    const lower = cleaned.toLowerCase();
    if (!(cleaned in labels)) labels[cleaned] = label;
    if (!(lower in labels)) labels[lower] = label;
  };

  for (const host of hosts) {
    const label = host.label.trim();
    if (!label) continue;
    register(serverHostnames[host.serverId], label);
    for (const connection of host.connections) {
      if (connection.type === "remoteSsh") {
        register(connection.host, label);
      } else if (connection.type === "directTcp") {
        register(connection.endpoint, label);
      }
    }
  }
  return labels;
}

export class ShellHostResolutionCache {
  private readonly buckets = new Map<string, ServerResolutionBucket>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private getBucket(serverId: string): ServerResolutionBucket {
    let bucket = this.buckets.get(serverId);
    if (!bucket) {
      bucket = {
        entries: new Map(),
        pending: new Set(),
        inFlight: new Set(),
        timer: null,
        client: null,
        listeners: new Map(),
        version: 0,
      };
      this.buckets.set(serverId, bucket);
    }
    return bucket;
  }

  request(serverId: string, hosts: readonly string[], client: ResolveHostsClient): void {
    if (hosts.length === 0) return;
    const bucket = this.getBucket(serverId);
    bucket.client = client;
    const now = this.now();
    let queued = false;
    for (const host of hosts) {
      const existing = bucket.entries.get(host);
      if (existing && existing.expiresAt > now) continue;
      if (bucket.inFlight.has(host) || bucket.pending.has(host)) continue;
      bucket.pending.add(host);
      queued = true;
    }
    if (queued && !bucket.timer) {
      bucket.timer = setTimeout(() => {
        bucket.timer = null;
        void this.flush(serverId);
      }, BATCH_WINDOW_MS);
    }
  }

  private applyResolvedBatch(
    bucket: ServerResolutionBucket,
    batch: readonly string[],
    resolved: Readonly<Record<string, ResolvedShellHost>>,
  ): void {
    const expiresAt = this.now() + CACHE_TTL_MS;
    const toNotify = new Set<() => void>();
    for (const host of batch) {
      const entry = resolved[host] ?? { name: host };
      const prev = bucket.entries.get(host)?.value;
      bucket.entries.set(host, { value: entry, expiresAt });
      const changed =
        !prev ||
        prev.name !== entry.name ||
        (prev.jumpHosts?.join(",") ?? "") !== (entry.jumpHosts?.join(",") ?? "");
      if (!changed) continue;
      bucket.version++;
      for (const listener of bucket.listeners.get(host) ?? []) {
        toNotify.add(listener);
      }
    }
    for (const listener of toNotify) listener();
  }

  private async flush(serverId: string): Promise<void> {
    const bucket = this.buckets.get(serverId);
    if (!bucket || !bucket.client || bucket.pending.size === 0) return;

    const batch = [...bucket.pending].slice(0, MAX_BATCH_SIZE);
    for (const host of batch) {
      bucket.pending.delete(host);
      bucket.inFlight.add(host);
    }
    if (bucket.pending.size > 0 && !bucket.timer) {
      bucket.timer = setTimeout(() => {
        bucket.timer = null;
        void this.flush(serverId);
      }, BATCH_WINDOW_MS);
    }

    const client = bucket.client;
    try {
      const response = await client.resolveHosts(batch);
      if (!response.error) this.applyResolvedBatch(bucket, batch, response.resolved);
    } catch {
      // Transient RPC failures leave entries uncached so later mounts can retry.
    } finally {
      for (const host of batch) bucket.inFlight.delete(host);
    }
  }

  subscribe(
    serverId: string | undefined,
    hosts: readonly string[],
    listener: () => void,
  ): () => void {
    if (!serverId || hosts.length === 0) return () => {};
    const bucket = this.getBucket(serverId);
    for (const host of hosts) {
      let set = bucket.listeners.get(host);
      if (!set) {
        set = new Set();
        bucket.listeners.set(host, set);
      }
      set.add(listener);
    }
    return () => {
      for (const host of hosts) {
        const set = bucket.listeners.get(host);
        if (!set) continue;
        set.delete(listener);
        if (set.size === 0) bucket.listeners.delete(host);
      }
    };
  }

  readSnapshotKey(serverId: string | undefined, hosts: readonly string[]): string {
    if (!serverId || hosts.length === 0) return "";
    const bucket = this.buckets.get(serverId);
    if (!bucket) return "";
    let key = "";
    for (const host of hosts) {
      const val = bucket.entries.get(host)?.value;
      key += val ? `${host}=${val.name}|${val.jumpHosts?.join(",") ?? ""};` : `${host}=;`;
    }
    return key;
  }

  readResolvedMap(
    serverId: string | undefined,
    hosts: readonly string[],
  ): Readonly<Record<string, ResolvedShellHost>> {
    if (!serverId || hosts.length === 0) return EMPTY_RECORD;
    const bucket = this.buckets.get(serverId);
    if (!bucket) return EMPTY_RECORD;
    let map: Record<string, ResolvedShellHost> | null = null;
    for (const host of hosts) {
      const val = bucket.entries.get(host)?.value;
      if (val) {
        map ??= {};
        map[host] = val;
      }
    }
    return map ?? EMPTY_RECORD;
  }

  clear(): void {
    for (const bucket of this.buckets.values()) {
      if (bucket.timer) clearTimeout(bucket.timer);
    }
    this.buckets.clear();
  }
}

export const shellHostResolutionCache = new ShellHostResolutionCache();

function selectServerHostnames(
  state: ReturnType<typeof useSessionStore.getState>,
): Record<string, string | null | undefined> {
  const result: Record<string, string | null | undefined> = {};
  for (const [serverId, session] of Object.entries(state.sessions)) {
    result[serverId] = session.serverInfo?.hostname;
  }
  return result;
}

export function useResolvedShellTargetHops(
  serverId: string | undefined,
  rawHops: readonly ShellTargetHop[] | undefined,
): ShellTargetHop[] | undefined {
  const hostsKey = useMemo(() => {
    const resolvable = extractResolvableHosts(rawHops);
    return resolvable.join("\0");
  }, [rawHops]);
  const resolvableHosts = useMemo(() => (hostsKey ? hostsKey.split("\0") : []), [hostsKey]);

  const supportsResolution = useHostFeature(serverId, "shellHostResolution");
  const client = useHostRuntimeClient(serverId ?? "");
  const isConnected = useHostRuntimeIsConnected(serverId ?? "");
  const hosts = useHosts();

  // Only read hostnames when we actually have resolvable hosts in this row.
  const hasResolvable = resolvableHosts.length > 0;
  const paseoHostLabels = useMemo(() => {
    if (!hasResolvable || hosts.length === 0) return undefined;
    return buildPaseoHostLabelMap(hosts, selectServerHostnames(useSessionStore.getState()));
  }, [hasResolvable, hosts]);

  const snapshotKey = useSyncExternalStore(
    useMemo(
      () => (listener: () => void) =>
        shellHostResolutionCache.subscribe(serverId, resolvableHosts, listener),
      [serverId, resolvableHosts],
    ),
    () => shellHostResolutionCache.readSnapshotKey(serverId, resolvableHosts),
    () => "",
  );

  useEffect(() => {
    if (
      !serverId ||
      !supportsResolution ||
      !isConnected ||
      !client ||
      resolvableHosts.length === 0
    ) {
      return;
    }
    shellHostResolutionCache.request(serverId, resolvableHosts, client);
  }, [serverId, supportsResolution, isConnected, client, resolvableHosts]);

  return useMemo(() => {
    if (!rawHops || rawHops.length === 0) return undefined;
    if (resolvableHosts.length === 0) return rawHops as ShellTargetHop[];
    void snapshotKey;
    const daemonResolved = shellHostResolutionCache.readResolvedMap(serverId, resolvableHosts);
    return resolveShellTargetHops(rawHops, daemonResolved, paseoHostLabels);
  }, [rawHops, resolvableHosts, serverId, snapshotKey, paseoHostLabels]);
}
