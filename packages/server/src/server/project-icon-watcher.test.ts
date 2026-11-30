import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createTestLogger } from "../test-utils/test-logger.js";
import { isProjectIconFilename } from "../utils/project-icon.js";
import {
  collectCandidateWatchTargets,
  ProjectIconWatcher,
  type ProjectIconDirectoryWatch,
  type ProjectIconWatcherClock,
} from "./project-icon-watcher.js";
import type { ProjectUpdate } from "./workspace-reconciliation-service.js";
import { createPersistedProjectRecord, FileBackedProjectRegistry } from "./workspace-registry.js";

const TIMESTAMP = "2026-11-29T00:00:00.000Z";
const SVG_A = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle r="6"/></svg>';
const SVG_B =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="12" height="12"/></svg>';

const cleanupPaths: string[] = [];
const cleanupWatchers: ProjectIconWatcher[] = [];

afterEach(() => {
  for (const watcher of cleanupWatchers.splice(0)) watcher.dispose();
  for (const target of cleanupPaths.splice(0)) rmSync(target, { recursive: true, force: true });
});

function createTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  cleanupPaths.push(dir);
  return dir;
}

interface FakeTimer {
  callback: () => void;
  cancelled: boolean;
}

class FakeClock implements ProjectIconWatcherClock {
  private readonly timers: FakeTimer[] = [];

  get pendingCount(): number {
    return this.timers.filter((timer) => !timer.cancelled).length;
  }

  setTimeout(callback: () => void): FakeTimer {
    const timer: FakeTimer = { callback, cancelled: false };
    this.timers.push(timer);
    return timer;
  }

  clearTimeout(timer: unknown): void {
    const candidate = timer as FakeTimer;
    candidate.cancelled = true;
  }

  fireAll(): void {
    const pending = this.timers.splice(0).filter((timer) => !timer.cancelled);
    for (const timer of pending) {
      timer.callback();
    }
  }
}

interface FakeWatchHandle {
  dirPath: string;
  closed: boolean;
  emit(event: string, filename: string | null): void;
  fail(error: Error): void;
}

function createFakeWatchSystem(): {
  watchDirectory: ProjectIconDirectoryWatch;
  handles: Map<string, FakeWatchHandle>;
  allHandles: FakeWatchHandle[];
} {
  const handles = new Map<string, FakeWatchHandle>();
  const allHandles: FakeWatchHandle[] = [];

  const watchDirectory: ProjectIconDirectoryWatch = (dirPath, _options, onChange, onError) => {
    const handle: FakeWatchHandle = {
      dirPath,
      closed: false,
      emit(event, filename) {
        if (!handle.closed) onChange(event, filename);
      },
      fail(error) {
        if (!handle.closed) onError(error);
      },
    };
    handles.set(dirPath, handle);
    allHandles.push(handle);
    return {
      close() {
        handle.closed = true;
        if (handles.get(dirPath) === handle) handles.delete(dirPath);
      },
    };
  };

  return { watchDirectory, handles, allHandles };
}

describe("isProjectIconFilename", () => {
  test("matches exact and glob icon patterns without matching unrelated files", () => {
    expect(isProjectIconFilename("favicon.svg")).toBe(true);
    expect(isProjectIconFilename("favicon-32x32.png")).toBe(true);
    expect(isProjectIconFilename("apple-touch-icon-180x180.png")).toBe(true);
    expect(isProjectIconFilename("logo.png")).toBe(true);
    expect(isProjectIconFilename("favicon.ico")).toBe(true);
    expect(isProjectIconFilename("README.md")).toBe(false);
    expect(isProjectIconFilename("favicon.svg.tmp")).toBe(false);
    expect(isProjectIconFilename("bundle.js")).toBe(false);
  });
});

describe("collectCandidateWatchTargets", () => {
  test("selects only icon candidate directories and skips ignored trees and deep levels", async () => {
    const root = createTempDir("paseo-icon-targets-");
    mkdirSync(path.join(root, "src", "components"), { recursive: true });
    mkdirSync(path.join(root, "node_modules", "pkg"), { recursive: true });
    mkdirSync(path.join(root, ".git", "objects"), { recursive: true });
    mkdirSync(path.join(root, "public", "icons", "v2", "too-deep"), { recursive: true });
    mkdirSync(path.join(root, "public", "node_modules"), { recursive: true });
    mkdirSync(path.join(root, "priv", "static"), { recursive: true });
    mkdirSync(path.join(root, "packages", "web", "public"), { recursive: true });

    const targets = await collectCandidateWatchTargets(root, 64);
    const watchedPaths = [...targets.keys()];

    expect(watchedPaths).toContain(root);
    expect(watchedPaths).toContain(path.join(root, "public"));
    expect(watchedPaths).toContain(path.join(root, "public", "icons"));
    expect(watchedPaths).toContain(path.join(root, "public", "icons", "v2"));
    expect(watchedPaths).toContain(path.join(root, "priv"));
    expect(watchedPaths).toContain(path.join(root, "priv", "static"));
    expect(watchedPaths).toContain(path.join(root, "packages"));
    expect(watchedPaths).toContain(path.join(root, "packages", "web"));
    expect(watchedPaths).toContain(path.join(root, "packages", "web", "public"));

    expect(watchedPaths).not.toContain(path.join(root, "src"));
    expect(watchedPaths).not.toContain(path.join(root, "node_modules"));
    expect(watchedPaths).not.toContain(path.join(root, ".git"));
    expect(watchedPaths).not.toContain(path.join(root, "public", "node_modules"));
    expect(watchedPaths).not.toContain(path.join(root, "public", "icons", "v2", "too-deep"));
  });

  test("prioritizes root, priority dirs, and monorepo package dirs before deep subdirs under watch cap", async () => {
    const root = createTempDir("paseo-icon-cap-");
    for (let index = 0; index < 10; index += 1) {
      mkdirSync(path.join(root, "public", `sub-${index}`), { recursive: true });
    }
    mkdirSync(path.join(root, "packages", "web", "public"), { recursive: true });

    const targets = await collectCandidateWatchTargets(root, 6);
    expect(targets.size).toBe(6);
    expect([...targets.keys()]).toEqual([
      root,
      path.join(root, "public"),
      path.join(root, "packages"),
      path.join(root, "packages", "web"),
      path.join(root, "packages", "web", "public"),
      path.join(root, "public", "sub-0"),
    ]);
  });
});

describe("ProjectIconWatcher", () => {
  test("emits project.update when an icon appears, changes, and disappears without scanning unrelated files", async () => {
    const root = createTempDir("paseo-icon-watcher-root-");
    const paseoHome = createTempDir("paseo-icon-watcher-home-");
    const logger = createTestLogger();
    const registry = new FileBackedProjectRegistry(path.join(paseoHome, "projects.json"), logger);
    const project = createPersistedProjectRecord({
      projectId: "prj_test_icon",
      rootPath: root,
      kind: "non_git",
      displayName: "icon-project",
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    await registry.upsert(project);

    const clock = new FakeClock();
    const fakeWatch = createFakeWatchSystem();
    const updates: ProjectUpdate[] = [];
    let readCount = 0;

    const watcher = new ProjectIconWatcher({
      paseoHome,
      projectRegistry: registry,
      logger: createTestLogger(),
      onProjectUpdate: (update) => updates.push(update),
      watchDirectory: fakeWatch.watchDirectory,
      clock,
      debounceMs: 10,
      readIconRevision: async (record) => {
        readCount += 1;
        const { readProjectIconSnapshot } = await import("../utils/project-custom-icon.js");
        return (await readProjectIconSnapshot({ paseoHome, project: record })).revision;
      },
    });
    cleanupWatchers.push(watcher);
    await watcher.start();

    expect(readCount).toBe(1);
    expect(fakeWatch.handles.has(root)).toBe(true);

    // Unrelated file change triggers zero icon reads and zero updates.
    writeFileSync(path.join(root, "README.md"), "hello\n");
    fakeWatch.handles.get(root)?.emit("rename", "README.md");
    expect(clock.pendingCount).toBe(0);
    expect(readCount).toBe(1);
    expect(updates).toHaveLength(0);

    // Icon appears.
    writeFileSync(path.join(root, "favicon.svg"), SVG_A);
    fakeWatch.handles.get(root)?.emit("rename", "favicon.svg");
    clock.fireAll();
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0]).toMatchObject({ kind: "upsert", project: { projectId: project.projectId } });

    // Writing identical content does not emit a duplicate update.
    const readsBeforeNoop = readCount;
    fakeWatch.handles.get(root)?.emit("change", "favicon.svg");
    clock.fireAll();
    await vi.waitFor(() => expect(readCount).toBe(readsBeforeNoop + 1));
    expect(updates).toHaveLength(1);

    // Updating icon bytes emits another update.
    writeFileSync(path.join(root, "favicon.svg"), SVG_B);
    fakeWatch.handles.get(root)?.emit("change", "favicon.svg");
    clock.fireAll();
    await vi.waitFor(() => expect(updates).toHaveLength(2));

    // Deleting the icon emits another update.
    unlinkSync(path.join(root, "favicon.svg"));
    fakeWatch.handles.get(root)?.emit("rename", "favicon.svg");
    clock.fireAll();
    await vi.waitFor(() => expect(updates).toHaveLength(3));
  });

  test("dynamically watches newly created priority directories and nested subdirectories", async () => {
    const root = createTempDir("paseo-icon-dynamic-");
    const paseoHome = createTempDir("paseo-icon-dynamic-home-");
    const logger = createTestLogger();
    const registry = new FileBackedProjectRegistry(path.join(paseoHome, "projects.json"), logger);
    const project = createPersistedProjectRecord({
      projectId: "prj_dynamic",
      rootPath: root,
      kind: "non_git",
      displayName: "dynamic-project",
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    await registry.upsert(project);

    const clock = new FakeClock();
    const fakeWatch = createFakeWatchSystem();
    const updates: ProjectUpdate[] = [];

    const watcher = new ProjectIconWatcher({
      paseoHome,
      projectRegistry: registry,
      logger: createTestLogger(),
      onProjectUpdate: (update) => updates.push(update),
      watchDirectory: fakeWatch.watchDirectory,
      clock,
      debounceMs: 10,
    });
    cleanupWatchers.push(watcher);
    await watcher.start();

    const publicDir = path.join(root, "public");
    mkdirSync(publicDir);
    fakeWatch.handles.get(root)?.emit("rename", "public");
    clock.fireAll();
    await vi.waitFor(() => expect(fakeWatch.handles.has(publicDir)).toBe(true));
    expect(updates).toHaveLength(0);

    const iconsDir = path.join(publicDir, "icons");
    mkdirSync(iconsDir);
    fakeWatch.handles.get(publicDir)?.emit("rename", "icons");
    await vi.waitFor(() => expect(clock.pendingCount).toBe(1));
    clock.fireAll();
    await vi.waitFor(() => expect(fakeWatch.handles.has(iconsDir)).toBe(true));

    writeFileSync(path.join(iconsDir, "favicon.svg"), SVG_A);
    fakeWatch.handles.get(iconsDir)?.emit("rename", "favicon.svg");
    clock.fireAll();
    await vi.waitFor(() => expect(updates).toHaveLength(1));
  });

  test("skips custom-icon projects and toggles watches when switching between custom and automatic", async () => {
    const root = createTempDir("paseo-icon-custom-");
    const paseoHome = createTempDir("paseo-icon-custom-home-");
    const logger = createTestLogger();
    const registry = new FileBackedProjectRegistry(path.join(paseoHome, "projects.json"), logger);
    const project = createPersistedProjectRecord({
      projectId: "prj_custom",
      rootPath: root,
      kind: "non_git",
      displayName: "custom-project",
      customIconRevision: "custom-rev-1",
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    await registry.upsert(project);

    const clock = new FakeClock();
    const fakeWatch = createFakeWatchSystem();
    const updates: ProjectUpdate[] = [];

    const watcher = new ProjectIconWatcher({
      paseoHome,
      projectRegistry: registry,
      logger: createTestLogger(),
      onProjectUpdate: (update) => updates.push(update),
      watchDirectory: fakeWatch.watchDirectory,
      clock,
      debounceMs: 10,
    });
    cleanupWatchers.push(watcher);
    await watcher.start();

    expect(fakeWatch.handles.size).toBe(0);

    // Switch back to automatic icon -> installs watches.
    await registry.update(project.projectId, (current) => ({
      ...current,
      customIconRevision: null,
    }));
    expect(fakeWatch.handles.has(root)).toBe(true);

    writeFileSync(path.join(root, "favicon.svg"), SVG_A);
    fakeWatch.handles.get(root)?.emit("rename", "favicon.svg");
    clock.fireAll();
    await vi.waitFor(() => expect(updates).toHaveLength(1));

    // Switch back to custom icon -> closes watches.
    await registry.update(project.projectId, (current) => ({
      ...current,
      customIconRevision: "custom-rev-2",
    }));
    expect(fakeWatch.handles.size).toBe(0);
  });

  test("closes all watches when a project is archived or disposed", async () => {
    const root = createTempDir("paseo-icon-teardown-");
    const paseoHome = createTempDir("paseo-icon-teardown-home-");
    mkdirSync(path.join(root, "public"));
    const logger = createTestLogger();
    const registry = new FileBackedProjectRegistry(path.join(paseoHome, "projects.json"), logger);
    const project = createPersistedProjectRecord({
      projectId: "prj_teardown",
      rootPath: root,
      kind: "non_git",
      displayName: "teardown-project",
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    });
    await registry.upsert(project);

    const fakeWatch = createFakeWatchSystem();
    const watcher = new ProjectIconWatcher({
      paseoHome,
      projectRegistry: registry,
      logger: createTestLogger(),
      onProjectUpdate: () => {},
      watchDirectory: fakeWatch.watchDirectory,
      clock: new FakeClock(),
    });
    cleanupWatchers.push(watcher);
    await watcher.start();

    expect(fakeWatch.handles.size).toBe(2);
    await registry.archive(project.projectId, TIMESTAMP);
    expect(fakeWatch.handles.size).toBe(0);
    expect(fakeWatch.allHandles.every((handle) => handle.closed)).toBe(true);
  });
});
