import { watch as watchPath } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type pino from "pino";

import { areEquivalentPaths } from "../utils/path.js";
import { readProjectIconSnapshot } from "../utils/project-custom-icon.js";
import {
  IGNORED_DIRS,
  isProjectIconFilename,
  MONOREPO_PACKAGE_DIRS,
  PRIORITY_DIRS,
} from "../utils/project-icon.js";
import type { ProjectUpdate } from "./workspace-reconciliation-service.js";
import type { PersistedProjectRecord, ProjectRegistry } from "./workspace-registry.js";

const DEFAULT_DEBOUNCE_MS = 150;
const DEFAULT_MAX_WATCHES_PER_PROJECT = 64;
const PRIORITY_DIR_MAX_DEPTH = 2;

const IGNORED_DIR_SET = new Set(IGNORED_DIRS);
const PRIORITY_DIR_SEGMENTS: ReadonlyArray<readonly string[]> = PRIORITY_DIRS.map((dir) =>
  dir.split("/"),
);
const PRIORITY_ROOT_SEGMENTS = new Set(
  PRIORITY_DIR_SEGMENTS.map((segments) => segments[0]).filter(
    (segment): segment is string => segment !== undefined,
  ),
);
const ROOT_WATCH_CHILD_NAMES = new Set([...PRIORITY_ROOT_SEGMENTS, ...MONOREPO_PACKAGE_DIRS]);

type RefreshMode = "recheck" | "resync";

type WatchRole =
  | { kind: "project-root" }
  | { kind: "priority-prefix"; nextSegments: Set<string> }
  | { kind: "monorepo-dir" }
  | { kind: "package-root" }
  | { kind: "priority-dir"; depth: number };

interface DirectoryWatcher {
  close(): void;
}

export interface ProjectIconDirectoryWatch {
  (
    directoryPath: string,
    options: { recursive: false },
    onChange: (event: string, filename: string | Buffer | null) => void,
    onError: (error: Error) => void,
  ): DirectoryWatcher;
}

export interface ProjectIconWatcherClock {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(timer: unknown): void;
}

export interface ProjectIconWatcherOptions {
  paseoHome: string;
  projectRegistry: ProjectRegistry;
  logger: pino.Logger;
  onProjectUpdate: (update: ProjectUpdate) => void;
  watchDirectory?: ProjectIconDirectoryWatch;
  clock?: ProjectIconWatcherClock;
  debounceMs?: number;
  maxWatchesPerProject?: number;
  readIconRevision?: (project: PersistedProjectRecord) => Promise<string>;
}

interface WatchedDirectoryEntry {
  role: WatchRole;
  watcher: DirectoryWatcher;
}

interface ProjectWatchState {
  project: PersistedProjectRecord;
  generation: number;
  watches: Map<string, WatchedDirectoryEntry>;
  lastRevision: string | null;
  debounceTimer: unknown | null;
  pendingMode: RefreshMode | null;
  processing: boolean;
  queuedMode: RefreshMode | null;
}

const systemClock: ProjectIconWatcherClock = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

const defaultWatchDirectory: ProjectIconDirectoryWatch = (
  directoryPath,
  options,
  onChange,
  onError,
) => {
  const watcher = watchPath(directoryPath, options, onChange);
  watcher.on("error", onError);
  return watcher;
};

/**
 * Watches only the directories `findProjectIcon` inspects for projects using
 * automatic icons, emitting `project.update` when the resolved icon changes.
 */
export class ProjectIconWatcher {
  private readonly projectRegistry: ProjectRegistry;
  private readonly logger: pino.Logger;
  private readonly onProjectUpdate: (update: ProjectUpdate) => void;
  private readonly watchDirectory: ProjectIconDirectoryWatch;
  private readonly clock: ProjectIconWatcherClock;
  private readonly debounceMs: number;
  private readonly maxWatchesPerProject: number;
  private readonly readIconRevision: (project: PersistedProjectRecord) => Promise<string>;

  private readonly projects = new Map<string, ProjectWatchState>();
  private unsubscribeRegistry: (() => void) | null = null;
  private started = false;
  private disposed = false;

  constructor(options: ProjectIconWatcherOptions) {
    this.projectRegistry = options.projectRegistry;
    this.logger = options.logger.child({ module: "project-icon-watcher" });
    this.onProjectUpdate = options.onProjectUpdate;
    this.watchDirectory = options.watchDirectory ?? defaultWatchDirectory;
    this.clock = options.clock ?? systemClock;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.maxWatchesPerProject = options.maxWatchesPerProject ?? DEFAULT_MAX_WATCHES_PER_PROJECT;
    this.readIconRevision =
      options.readIconRevision ??
      (async (project) => {
        const snapshot = await readProjectIconSnapshot({
          paseoHome: options.paseoHome,
          project,
        });
        return snapshot.revision;
      });
  }

  async start(): Promise<void> {
    if (this.started || this.disposed) return;
    this.started = true;
    this.unsubscribeRegistry =
      this.projectRegistry.subscribeToMutations?.(async (mutation) => {
        try {
          await this.handleProjectMutation(mutation);
        } catch (error) {
          this.logger.warn(
            { err: error, projectId: mutation.projectId },
            "Project icon watch mutation handling failed",
          );
        }
      }) ?? null;

    const existing = await this.projectRegistry.list();
    if (this.disposed) return;
    await Promise.all(
      existing
        .filter((project) => shouldWatchProject(project))
        .map((project) => this.syncRegisteredProject(project)),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribeRegistry?.();
    this.unsubscribeRegistry = null;
    for (const state of this.projects.values()) {
      this.teardownProjectState(state);
    }
    this.projects.clear();
  }

  getWatchedDirectories(projectId: string): string[] {
    const state = this.projects.get(projectId);
    return state ? [...state.watches.keys()] : [];
  }

  private async handleProjectMutation(mutation: {
    kind: "upsert" | "archive" | "remove";
    projectId: string;
    project: PersistedProjectRecord | null;
  }): Promise<void> {
    if (this.disposed) return;
    if (mutation.kind !== "upsert" || !mutation.project || !shouldWatchProject(mutation.project)) {
      this.removeProject(mutation.projectId);
      return;
    }
    await this.syncRegisteredProject(mutation.project);
  }

  private async syncRegisteredProject(project: PersistedProjectRecord): Promise<void> {
    const existing = this.projects.get(project.projectId);
    if (existing && areEquivalentPaths(existing.project.rootPath, project.rootPath)) {
      existing.project = project;
      return;
    }
    if (existing) {
      this.teardownProjectState(existing);
    }

    const state: ProjectWatchState = {
      project,
      generation: (existing?.generation ?? 0) + 1,
      watches: new Map(),
      lastRevision: null,
      debounceTimer: null,
      pendingMode: null,
      processing: true,
      queuedMode: null,
    };
    this.projects.set(project.projectId, state);

    try {
      await this.syncProjectWatches(state);
      if (!this.isCurrentState(state)) return;
      const revision = await this.readIconRevision(state.project);
      if (!this.isCurrentState(state)) return;
      state.lastRevision = revision;
    } finally {
      if (this.isCurrentState(state)) {
        state.processing = false;
        const queued = state.queuedMode;
        state.queuedMode = null;
        if (queued) {
          void this.processProjectRefresh(state, queued);
        }
      }
    }
  }

  private removeProject(projectId: string): void {
    const existing = this.projects.get(projectId);
    if (!existing) return;
    this.teardownProjectState(existing);
    this.projects.delete(projectId);
  }

  private teardownProjectState(state: ProjectWatchState): void {
    state.generation += 1;
    if (state.debounceTimer !== null) {
      this.clock.clearTimeout(state.debounceTimer);
      state.debounceTimer = null;
    }
    state.pendingMode = null;
    state.queuedMode = null;
    for (const entry of state.watches.values()) {
      entry.watcher.close();
    }
    state.watches.clear();
  }

  private isCurrentState(state: ProjectWatchState): boolean {
    if (this.disposed) return false;
    return this.projects.get(state.project.projectId) === state;
  }

  private async syncProjectWatches(state: ProjectWatchState): Promise<void> {
    const generation = state.generation;
    const desired = await collectCandidateWatchTargets(
      state.project.rootPath,
      this.maxWatchesPerProject,
    );
    if (!this.isCurrentState(state) || state.generation !== generation) return;

    for (const [dirPath, entry] of state.watches) {
      const nextRole = desired.get(dirPath);
      if (!nextRole || !sameWatchRole(entry.role, nextRole)) {
        entry.watcher.close();
        state.watches.delete(dirPath);
      }
    }

    for (const [dirPath, role] of desired) {
      if (state.watches.has(dirPath)) continue;
      this.attachDirectoryWatch(state, dirPath, role);
    }
  }

  private attachDirectoryWatch(state: ProjectWatchState, dirPath: string, role: WatchRole): void {
    try {
      let watcher: DirectoryWatcher;
      watcher = this.watchDirectory(
        dirPath,
        { recursive: false },
        (eventType, rawFilename) => {
          this.handleDirectoryEvent(state, dirPath, role, eventType, rawFilename);
        },
        (error) => {
          watcher.close();
          if (state.watches.get(dirPath)?.watcher === watcher) {
            state.watches.delete(dirPath);
          }
          this.logger.debug({ err: error, dirPath }, "Project icon directory watch closed");
          if (this.isCurrentState(state)) {
            this.scheduleProjectRefresh(state, "resync");
          }
        },
      );
      state.watches.set(dirPath, { role, watcher });
    } catch (error) {
      this.logger.debug({ err: error, dirPath }, "Project icon directory is not watchable");
    }
  }

  private handleDirectoryEvent(
    state: ProjectWatchState,
    watchedDir: string,
    role: WatchRole,
    eventType: string,
    rawFilename: string | Buffer | null,
  ): void {
    if (!this.isCurrentState(state)) return;

    const filename = rawFilename === null ? null : rawFilename.toString();
    if (filename === null) {
      this.scheduleProjectRefresh(state, "resync");
      return;
    }

    if (roleCanContainIcons(role) && isProjectIconFilename(filename)) {
      this.scheduleProjectRefresh(state, "recheck");
      return;
    }

    if (role.kind === "project-root") {
      if (ROOT_WATCH_CHILD_NAMES.has(filename)) {
        this.scheduleProjectRefresh(state, "resync");
      }
      return;
    }

    if (role.kind === "priority-prefix") {
      if (role.nextSegments.has(filename)) {
        this.scheduleProjectRefresh(state, "resync");
      }
      return;
    }

    if (role.kind === "package-root") {
      if (PRIORITY_ROOT_SEGMENTS.has(filename)) {
        this.scheduleProjectRefresh(state, "resync");
      }
      return;
    }

    if (role.kind === "monorepo-dir") {
      if (eventType === "rename") {
        this.scheduleProjectRefresh(state, "resync");
      }
      return;
    }

    if (role.depth < PRIORITY_DIR_MAX_DEPTH && !IGNORED_DIR_SET.has(filename)) {
      const childPath = join(watchedDir, filename);
      if (eventType !== "rename") return;
      if (state.watches.has(childPath)) {
        this.scheduleProjectRefresh(state, "resync");
        return;
      }
      void this.scheduleResyncIfDirectory(state, childPath);
    }
  }

  private async scheduleResyncIfDirectory(
    state: ProjectWatchState,
    candidatePath: string,
  ): Promise<void> {
    if (!(await isExistingDirectory(candidatePath))) return;
    if (!this.isCurrentState(state)) return;
    this.scheduleProjectRefresh(state, "resync");
  }

  private scheduleProjectRefresh(state: ProjectWatchState, mode: RefreshMode): void {
    if (!this.isCurrentState(state)) return;
    state.pendingMode = mergeRefreshMode(state.pendingMode, mode);
    if (state.debounceTimer !== null) {
      this.clock.clearTimeout(state.debounceTimer);
    }
    state.debounceTimer = this.clock.setTimeout(() => {
      state.debounceTimer = null;
      const nextMode = state.pendingMode;
      state.pendingMode = null;
      if (!nextMode || !this.isCurrentState(state)) return;
      void this.processProjectRefresh(state, nextMode);
    }, this.debounceMs);
  }

  private async processProjectRefresh(state: ProjectWatchState, mode: RefreshMode): Promise<void> {
    if (!this.isCurrentState(state)) return;
    if (state.processing) {
      state.queuedMode = mergeRefreshMode(state.queuedMode, mode);
      return;
    }

    state.processing = true;
    try {
      if (mode === "resync") {
        await this.syncProjectWatches(state);
        if (!this.isCurrentState(state)) return;
      }

      const latest = await this.projectRegistry.get(state.project.projectId);
      if (!this.isCurrentState(state)) return;
      if (!latest || !shouldWatchProject(latest)) {
        this.removeProject(state.project.projectId);
        return;
      }

      state.project = latest;
      const nextRevision = await this.readIconRevision(latest);
      if (!this.isCurrentState(state)) return;
      if (nextRevision !== state.lastRevision) {
        state.lastRevision = nextRevision;
        this.onProjectUpdate({ kind: "upsert", project: latest });
      }
    } catch (error) {
      if (!this.disposed) {
        this.logger.warn(
          { err: error, projectId: state.project.projectId },
          "Project icon refresh failed",
        );
      }
    } finally {
      if (this.isCurrentState(state)) {
        state.processing = false;
        const queued = state.queuedMode;
        state.queuedMode = null;
        if (queued) {
          void this.processProjectRefresh(state, queued);
        }
      }
    }
  }
}

function shouldWatchProject(project: PersistedProjectRecord): boolean {
  return project.archivedAt === null && project.customIconRevision === null;
}

function roleCanContainIcons(role: WatchRole): boolean {
  return (
    role.kind === "project-root" || role.kind === "package-root" || role.kind === "priority-dir"
  );
}

function mergeRefreshMode(current: RefreshMode | null, next: RefreshMode): RefreshMode {
  if (current === "resync" || next === "resync") return "resync";
  return "recheck";
}

function sameWatchRole(left: WatchRole, right: WatchRole): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "priority-dir" && right.kind === "priority-dir") {
    return left.depth === right.depth;
  }
  if (left.kind === "priority-prefix" && right.kind === "priority-prefix") {
    if (left.nextSegments.size !== right.nextSegments.size) return false;
    for (const segment of left.nextSegments) {
      if (!right.nextSegments.has(segment)) return false;
    }
    return true;
  }
  return true;
}

async function isExistingDirectory(targetPath: string): Promise<boolean> {
  try {
    return (await stat(targetPath)).isDirectory();
  } catch {
    return false;
  }
}

async function readSortedEntries(dirPath: string): Promise<string[]> {
  try {
    return (await readdir(dirPath)).sort();
  } catch {
    return [];
  }
}

function upsertTarget(
  targets: Map<string, WatchRole>,
  dirPath: string,
  role: WatchRole,
  maxWatches: number,
): boolean {
  const existing = targets.get(dirPath);
  if (existing) {
    if (existing.kind === "priority-prefix" && role.kind === "priority-prefix") {
      for (const segment of role.nextSegments) {
        existing.nextSegments.add(segment);
      }
    } else if (existing.kind === "priority-prefix" && role.kind === "priority-dir") {
      targets.set(dirPath, role);
    }
    return true;
  }
  if (targets.size >= maxWatches) return false;
  targets.set(dirPath, role);
  return true;
}

interface PriorityQueueEntry {
  path: string;
  depth: number;
}

async function enqueuePriorityDirs(
  basePath: string,
  targets: Map<string, WatchRole>,
  priorityQueue: PriorityQueueEntry[],
  maxWatches: number,
): Promise<void> {
  for (const segments of PRIORITY_DIR_SEGMENTS) {
    for (let index = 0; index < segments.length; index += 1) {
      const candidatePath = join(basePath, ...segments.slice(0, index + 1));
      if (!(await isExistingDirectory(candidatePath))) break;

      const nextSegment = segments[index + 1];
      if (nextSegment !== undefined) {
        const addedPrefix = upsertTarget(
          targets,
          candidatePath,
          { kind: "priority-prefix", nextSegments: new Set([nextSegment]) },
          maxWatches,
        );
        if (!addedPrefix) break;
        continue;
      }

      const added = upsertTarget(
        targets,
        candidatePath,
        { kind: "priority-dir", depth: 0 },
        maxWatches,
      );
      if (added) {
        priorityQueue.push({ path: candidatePath, depth: 0 });
      }
    }
  }
}

async function enqueueMonorepoDirs(
  root: string,
  targets: Map<string, WatchRole>,
  priorityQueue: PriorityQueueEntry[],
  maxWatches: number,
): Promise<void> {
  for (const monoDir of MONOREPO_PACKAGE_DIRS) {
    if (targets.size >= maxWatches) break;
    const monoPath = join(root, monoDir);
    if (!(await isExistingDirectory(monoPath))) continue;
    if (!upsertTarget(targets, monoPath, { kind: "monorepo-dir" }, maxWatches)) break;

    const packageNames = await readSortedEntries(monoPath);
    for (const packageName of packageNames) {
      if (targets.size >= maxWatches) break;
      const packagePath = join(monoPath, packageName);
      if (!(await isExistingDirectory(packagePath))) continue;
      if (!upsertTarget(targets, packagePath, { kind: "package-root" }, maxWatches)) break;
      await enqueuePriorityDirs(packagePath, targets, priorityQueue, maxWatches);
    }
  }
}

async function expandPriorityQueue(
  targets: Map<string, WatchRole>,
  priorityQueue: PriorityQueueEntry[],
  maxWatches: number,
): Promise<void> {
  while (priorityQueue.length > 0 && targets.size < maxWatches) {
    const current = priorityQueue.shift();
    if (!current || current.depth >= PRIORITY_DIR_MAX_DEPTH) continue;

    const entries = await readSortedEntries(current.path);
    for (const entry of entries) {
      if (targets.size >= maxWatches) break;
      if (IGNORED_DIR_SET.has(entry)) continue;
      const childPath = join(current.path, entry);
      if (!(await isExistingDirectory(childPath))) continue;
      const nextDepth = current.depth + 1;
      if (
        !upsertTarget(targets, childPath, { kind: "priority-dir", depth: nextDepth }, maxWatches)
      ) {
        break;
      }
      if (nextDepth < PRIORITY_DIR_MAX_DEPTH) {
        priorityQueue.push({ path: childPath, depth: nextDepth });
      }
    }
  }
}

export async function collectCandidateWatchTargets(
  rootPath: string,
  maxWatches: number,
): Promise<Map<string, WatchRole>> {
  const root = resolve(rootPath);
  const targets = new Map<string, WatchRole>();
  if (maxWatches <= 0 || !(await isExistingDirectory(root))) {
    return targets;
  }

  targets.set(root, { kind: "project-root" });
  const priorityQueue: PriorityQueueEntry[] = [];
  await enqueuePriorityDirs(root, targets, priorityQueue, maxWatches);
  await enqueueMonorepoDirs(root, targets, priorityQueue, maxWatches);
  await expandPriorityQueue(targets, priorityQueue, maxWatches);
  return targets;
}
