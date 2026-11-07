import type { AgentStorage, StoredAgentRecord } from "../agent-storage.js";

/** Mid-turn, or between turns while background work it started was still running. */
export function wasWorking(record: StoredAgentRecord): boolean {
  return (
    record.lastStatus === "running" ||
    (record.lastStatus === "idle" && (record.backgroundWork?.length ?? 0) > 0)
  );
}

function withStoppedTasks(prompt: string, record: StoredAgentRecord): string {
  const tasks = record.backgroundWork ?? [];
  if (tasks.length === 0) return prompt;
  const list = tasks.map((task) => `- ${task.description ?? task.kind}`).join("\n");
  return `${prompt.trimEnd()}\n\nThese background tasks were running and have stopped:\n${list}`;
}
interface Dependencies {
  storage: AgentStorage;
  settings(): { enabled: boolean; prompt: string };
  eligible(record: StoredAgentRecord): Promise<boolean>;
  dispatch(agentId: string, prompt: string): Promise<unknown>;
  report(agentId: string, error: unknown): void;
}
export function createRestartRecovery(deps: Dependencies) {
  // Candidates are chosen at startup; each settles once its resume was sent or abandoned.
  const resuming = new Map<string, { promise: Promise<void>; resolve(): void }>();
  const eligible = async (record: StoredAgentRecord) =>
    !record.archivedAt && !record.internal && !record.owner && (await deps.eligible(record));
  async function resume(agentId: string) {
    const record = await deps.storage.get(agentId);
    if (!record?.resumeOnStartup) return;
    await deps.storage.upsert({ ...record, resumeOnStartup: false, backgroundWork: undefined });
    if (!deps.settings().enabled || !(await eligible(record))) return;
    await deps.dispatch(agentId, withStoppedTasks(deps.settings().prompt, record));
  }
  return {
    /** Choose candidates before anything else reads or repairs persisted running status. */
    async prepareStartup() {
      // Startup recovery repairs persisted running status once before agents are restored.
      for (const record of await deps.storage.listAll()) {
        const pending =
          deps.settings().enabled &&
          (record.resumeOnStartup === true || wasWorking(record)) &&
          (await eligible(record));
        await deps.storage.upsert({
          ...record,
          resumeOnStartup: pending,
          // The previous daemon's background tasks are gone. A pending resume names them first.
          backgroundWork: pending ? record.backgroundWork : undefined,
          lastStatus:
            record.lastStatus === "running" || record.lastStatus === "initializing"
              ? "closed"
              : record.lastStatus,
        });
        if (pending) {
          let resolve!: () => void;
          const promise = new Promise<void>((settle) => {
            resolve = settle;
          });
          resuming.set(record.id, { promise, resolve });
        }
      }
    },
    async captureRunningAgents() {
      deps.storage.keepResumeIntent();
      await deps.storage.flush();
      // Shutdown recovery captures running state once before the daemon exits.
      for (const record of await deps.storage.listAll()) {
        if (wasWorking(record) && (await eligible(record)))
          await deps.storage.upsert({ ...record, resumeOnStartup: deps.settings().enabled });
      }
    },
    /** Resume every candidate in the background; a slow provider holds back only its agent. */
    resumePending() {
      for (const [agentId, settled] of resuming) {
        void resume(agentId)
          .catch((error) => deps.report(agentId, error))
          .finally(() => {
            resuming.delete(agentId);
            settled.resolve();
          });
      }
    },
    /** Wait until this agent's resume was sent or abandoned. Others return at once. */
    async waitForResume(agentId: string, signal: AbortSignal) {
      const settled = resuming.get(agentId);
      if (!settled) return;
      let abort!: () => void;
      const aborted = new Promise<never>((_resolve, reject) => {
        abort = () => reject(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      });
      try {
        await Promise.race([settled.promise, aborted]);
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },
  };
}
