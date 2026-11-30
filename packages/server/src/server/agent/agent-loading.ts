import type { Logger } from "pino";

import type { AgentProvider } from "./agent-sdk-types.js";
import type { AgentManager, ManagedAgent } from "./agent-manager.js";
import type { AgentStorage, StoredAgentRecord } from "./agent-storage.js";
import {
  buildConfigOverrides,
  extractAttention,
  extractTimestamps,
  isStoredAgentProviderAvailable,
  toAgentPersistenceHandle,
} from "../persistence-hooks.js";

export class AgentNotFoundError extends Error {
  constructor(agentId: string) {
    super(`Agent not found: ${agentId}`);
    this.name = "AgentNotFoundError";
  }
}

interface PendingAgentInitialization {
  promise: Promise<ManagedAgent>;
  options: { broadcastTimeline: boolean };
}

const pendingAgentInitializations = new Map<string, PendingAgentInitialization>();

export type AgentLoaderManager = Pick<
  AgentManager,
  | "createAgentFromRecord"
  | "getAgent"
  | "getRegisteredProviderIds"
  | "hydrateTimelineFromProvider"
  | "resumeAgentFromPersistence"
> &
  Partial<Pick<AgentManager, "waitForAgentClose">>;

export interface EnsureAgentLoadedDeps {
  agentManager: AgentLoaderManager;
  agentStorage: AgentStorage;
  validProviders?: Iterable<AgentProvider>;
  broadcastTimeline?: boolean;
  purpose?: "history" | "interactive";
  logger: Logger;
}

export async function ensureUnarchivedAgentLoaded(
  agentId: string,
  deps: EnsureAgentLoadedDeps & {
    agentManager: AgentLoaderManager & Pick<AgentManager, "closeAgent">;
  },
): Promise<ManagedAgent> {
  const record = await deps.agentStorage.get(agentId);
  if (record?.archivedAt) {
    throw new Error(`Agent is archived: ${agentId}`);
  }

  const agent = await ensureAgentLoaded(agentId, deps);
  const latestRecord = await deps.agentStorage.get(agentId);
  if (latestRecord?.archivedAt) {
    await deps.agentManager.closeAgent(agentId).catch((error: unknown) => {
      deps.logger.warn({ err: error, agentId }, "Failed to close concurrently archived agent");
    });
    throw new Error(`Agent is archived: ${agentId}`);
  }

  return agent;
}

async function loadStoredAgentOnce(
  agentId: string,
  deps: EnsureAgentLoadedDeps,
  pendingOptions: { broadcastTimeline: boolean },
): Promise<{ record: StoredAgentRecord; snapshot: ManagedAgent }> {
  const record = await deps.agentStorage.get(agentId);
  if (!record) {
    throw new AgentNotFoundError(agentId);
  }

  const validProviders = deps.validProviders ?? deps.agentManager.getRegisteredProviderIds();
  if (!isStoredAgentProviderAvailable(record, validProviders)) {
    throw new Error(`Agent ${agentId} references unavailable provider '${record.provider}'`);
  }

  const handle = toAgentPersistenceHandle(validProviders, record.persistence);

  let snapshot: ManagedAgent;
  if (handle) {
    snapshot = await deps.agentManager.resumeAgentFromPersistence(
      handle,
      buildConfigOverrides(record),
      agentId,
      { ...extractTimestamps(record), attention: extractAttention(record) },
      deps.purpose ? { purpose: deps.purpose } : undefined,
    );
    deps.logger.info({ agentId, provider: record.provider }, "Agent resumed from persistence");
  } else {
    // No provider handle to resume: this starts the agent's first session rather than
    // bringing one back, so it stamps activity and carries no stored attention. Records
    // without a handle never got far enough to accumulate either. The manager rereads the
    // record inside the agent's lane, so a write that lands after this read is not lost.
    snapshot = await deps.agentManager.createAgentFromRecord(agentId);
    deps.logger.info({ agentId, provider: record.provider }, "Agent created from stored config");
  }

  if (deps.agentManager.getAgent(agentId)) {
    try {
      await deps.agentManager.hydrateTimelineFromProvider(agentId, {
        broadcast: () => pendingOptions.broadcastTimeline,
      });
    } catch (error) {
      // A concurrent archive or unarchive can close the runtime right after resume
      // releases the lifecycle lane. Only rethrow if the agent is still loaded.
      if (deps.agentManager.getAgent(agentId)) {
        throw error;
      }
    }
  }
  return { record, snapshot };
}

export async function ensureAgentLoaded(
  agentId: string,
  deps: EnsureAgentLoadedDeps,
): Promise<ManagedAgent> {
  await deps.agentManager.waitForAgentClose?.(agentId);

  const inflight = pendingAgentInitializations.get(agentId);
  if (inflight) {
    inflight.options.broadcastTimeline ||= deps.broadcastTimeline === true;
    return inflight.promise;
  }

  const existing = deps.agentManager.getAgent(agentId);
  if (existing) {
    return existing;
  }

  // A close may have started after the first barrier observed no in-flight
  // work. Once the live lookup is empty, this second barrier closes that gap
  // before storage-backed resume begins.
  await deps.agentManager.waitForAgentClose?.(agentId);

  const laterInflight = pendingAgentInitializations.get(agentId);
  if (laterInflight) {
    laterInflight.options.broadcastTimeline ||= deps.broadcastTimeline === true;
    return laterInflight.promise;
  }

  const pendingOptions = {
    broadcastTimeline: deps.broadcastTimeline === true,
  };
  const initPromise = (async () => {
    const first = await loadStoredAgentOnce(agentId, deps, pendingOptions);
    const live = deps.agentManager.getAgent(agentId);
    if (live) {
      return live;
    }

    // Restoring an archived workspace closes an archived history runtime so native
    // unarchive can run cleanly. If that happened while this archived load was in
    // flight, wait for the restore to finish and reload the now-unarchived agent
    // instead of returning a closed snapshot.
    if (first.record.archivedAt) {
      await deps.agentManager.waitForAgentClose?.(agentId);
      const existingAfterClose = deps.agentManager.getAgent(agentId);
      if (existingAfterClose) {
        return existingAfterClose;
      }
      const latestRecord = await deps.agentStorage.get(agentId);
      if (latestRecord && !latestRecord.archivedAt) {
        const reloaded = await loadStoredAgentOnce(agentId, deps, pendingOptions);
        return deps.agentManager.getAgent(agentId) ?? reloaded.snapshot;
      }
    }

    return first.snapshot;
  })();

  const pending: PendingAgentInitialization = { promise: initPromise, options: pendingOptions };
  pendingAgentInitializations.set(agentId, pending);

  try {
    return await initPromise;
  } finally {
    const current = pendingAgentInitializations.get(agentId);
    if (current === pending) {
      pendingAgentInitializations.delete(agentId);
    }
  }
}
