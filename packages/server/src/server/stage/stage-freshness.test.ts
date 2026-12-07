import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getStageFreshness, matchRemoteStageTarget, runStageUpdate } from "./stage-freshness.js";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

function commitFile(repo: string, relPath: string, content: string, message: string): string {
  const fullPath = join(repo, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
  git(repo, ["add", relPath]);
  git(repo, ["commit", "-m", message]);
  return git(repo, ["rev-parse", "HEAD"]);
}

function createFixtureRepo() {
  const repo = createTempDir("paseo-stage-repo-");
  const state = createTempDir("paseo-stage-state-");
  git(repo, ["init", "-b", "lg"]);
  mkdirSync(join(repo, ".lg"), { recursive: true });
  writeFileSync(
    join(repo, ".lg", "cli.ts"),
    `const REMOTES = {\n  claws: { node: "node", prefix: "p", paseo: "p" },\n};\n`,
  );
  const c0 = commitFile(repo, "README.md", "init\n", "chore: initial commit");
  const c1 = commitFile(
    repo,
    "packages/app/src/foo.ts",
    "export const a = 1;\n",
    "feat(app): ui tweak",
  );
  const c2 = commitFile(
    repo,
    "packages/server/src/bar.ts",
    "export const b = 1;\n",
    "fix(server): daemon fix",
  );
  const c3 = commitFile(
    repo,
    "packages/protocol/src/msg.ts",
    "export const c = 1;\n",
    "feat(protocol): shared field",
  );
  const c4 = commitFile(
    repo,
    "packages/app/src/foo.test.ts",
    "expect(1).toBe(1);\n",
    "test(app): unit test only",
  );
  const c5 = commitFile(
    repo,
    "packages/desktop/src/main.ts",
    "export const d = 1;\n",
    "fix(desktop): main process tweak",
  );
  git(repo, ["update-ref", "refs/remotes/origin/lg", c5]);
  return { repo, state, commits: { c0, c1, c2, c3, c4, c5 } };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("stage-freshness", () => {
  it("filters commits per target kind and distinguishes reload vs update_and_reload", async () => {
    const { repo, state, commits } = createFixtureRepo();

    // Local Mac has c5 installed on disk; claws only has c1 installed on disk.
    writeFileSync(join(state, "installed.json"), JSON.stringify({ commit: commits.c5 }));
    writeFileSync(join(state, "remotes.json"), JSON.stringify({ claws: { commit: commits.c1 } }));

    const result = await getStageFreshness(
      {
        targets: [
          {
            id: "ui",
            kind: "desktop_ui",
            label: "Window (UI)",
            commit: commits.c0,
            stagedAt: "2026-12-01T00:00:00.000Z",
          },
          {
            id: "srv-mac",
            kind: "local_daemon",
            label: "Mac",
            hostname: "macbook.local",
            commit: commits.c0,
            stagedAt: "2026-12-01T00:00:00.000Z",
          },
          {
            id: "srv-claws",
            kind: "remote_daemon",
            label: "claws",
            hostname: "claws.local",
            commit: commits.c1,
            stagedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      },
      { checkoutDir: repo, stateDir: state, skipFetch: true },
    );

    expect(result.available).toBe(true);
    expect(result.headCommit).toBe(commits.c5);
    expect(result.error).toBeNull();

    const [ui, mac, claws] = result.targets;

    // Desktop UI gets app + protocol + desktop main, excluding server-only and test-only commits.
    expect(ui?.action).toBe("reload");
    expect(ui?.stageTarget).toBe("local");
    expect(ui?.requiresDesktopRelaunch).toBe(true);
    expect(ui?.behindCount).toBe(3);
    expect(ui?.commits.map((c) => c.subject)).toEqual([
      "fix(desktop): main process tweak",
      "feat(protocol): shared field",
      "feat(app): ui tweak",
    ]);

    // Local daemon gets server + protocol, excluding app-only, test-only, and desktop-only commits.
    expect(mac?.action).toBe("reload");
    expect(mac?.stageTarget).toBe("local");
    expect(mac?.behindCount).toBe(2);
    expect(mac?.commits.map((c) => c.subject)).toEqual([
      "feat(protocol): shared field",
      "fix(server): daemon fix",
    ]);

    // Remote claws daemon is behind installed remotes.json (c1) so it needs update_and_reload.
    expect(claws?.action).toBe("update_and_reload");
    expect(claws?.stageTarget).toBe("claws");
    expect(claws?.behindCount).toBe(2);
    expect(claws?.commits.map((c) => c.subject)).toEqual([
      "feat(protocol): shared field",
      "fix(server): daemon fix",
    ]);
  });

  it("marks daemon up_to_date when only app/desktop/test commits landed after its commit", async () => {
    const { repo, state, commits } = createFixtureRepo();
    writeFileSync(join(state, "installed.json"), JSON.stringify({ commit: commits.c5 }));

    const result = await getStageFreshness(
      {
        targets: [
          {
            id: "srv-mac",
            kind: "local_daemon",
            label: "Mac",
            commit: commits.c3,
            stagedAt: "2026-12-01T00:00:00.000Z",
          },
          {
            id: "ui-mobile",
            kind: "mobile_ui",
            label: "Paseo LG",
            commit: commits.c3,
            stagedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      },
      { checkoutDir: repo, stateDir: state, skipFetch: true },
    );

    expect(result.targets[0]?.action).toBe("up_to_date");
    expect(result.targets[0]?.behindCount).toBe(0);
    // Mobile UI ignores packages/desktop/src and test-only commits, so c4 and c5 don't affect it.
    expect(result.targets[1]?.action).toBe("up_to_date");
    expect(result.targets[1]?.behindCount).toBe(0);
  });

  it("treats un-staged dev builds as up_to_date so dev mode stays quiet", async () => {
    const { repo, state } = createFixtureRepo();

    const result = await getStageFreshness(
      {
        targets: [
          { id: "ui", kind: "desktop_ui", label: "Window (UI)", commit: null, stagedAt: null },
        ],
      },
      { checkoutDir: repo, stateDir: state, skipFetch: true },
    );

    expect(result.targets[0]?.action).toBe("up_to_date");
    expect(result.targets[0]?.behindCount).toBe(0);
  });

  it("matches remote stage targets by hostname prefix or label", () => {
    expect(matchRemoteStageTarget({ hostname: "claws.local", label: "Work Box" }, ["claws"])).toBe(
      "claws",
    );
    expect(matchRemoteStageTarget({ hostname: "other.lan", label: "Claws" }, ["claws"])).toBe(
      "claws",
    );
    expect(matchRemoteStageTarget({ hostname: "unknown", label: "Mini" }, ["claws"])).toBeNull();
  });

  it("validates targets and runs stage commands in runStageUpdate", async () => {
    const { repo, state, commits } = createFixtureRepo();
    const capturedSteps: string[][] = [];

    const bad = await runStageUpdate(
      { targets: ["local", "evil;rm -rf /"] },
      { checkoutDir: repo, stateDir: state, skipFetch: true },
    );
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("Unknown stage target");

    const good = await runStageUpdate(
      { targets: ["local", "claws"] },
      {
        checkoutDir: repo,
        stateDir: state,
        skipFetch: true,
        runSteps: async (steps) => {
          capturedSteps.push(...steps);
          writeFileSync(join(state, "installed.json"), JSON.stringify({ commit: commits.c5 }));
          writeFileSync(
            join(state, "remotes.json"),
            JSON.stringify({ claws: { commit: commits.c5 } }),
          );
          return { ok: true, error: null };
        },
      },
    );
    expect(good).toEqual({ ok: true, error: null, stagedTargets: ["local", "claws"] });
    expect(capturedSteps).toEqual([
      ["bun", ".lg/cli.ts", "stage", "local", "claws", "origin/lg", "--wait"],
    ]);
  });

  it("fails runStageUpdate when stage mobile exits 0 without advancing phone.json (e.g. native code out of date)", async () => {
    const { repo, state, commits } = createFixtureRepo();
    writeFileSync(
      join(state, "phone.json"),
      JSON.stringify({ commit: commits.c0, published: { commit: commits.c0 } }),
    );

    const result = await runStageUpdate(
      { targets: ["mobile"] },
      {
        checkoutDir: repo,
        stateDir: state,
        skipFetch: true,
        runSteps: async (_steps, { logPath }) => {
          writeFileSync(
            logPath,
            [
              "Timings:",
              "   5.2s  wall clock",
              "The iPhone build's native code is out of date, so it can't take this update. Connect the iPhone and run `bun .lg/cli.ts ios`.",
              "Changed fingerprint sources:",
              "  ~ dir:../react-native-enriched-markdown",
              "",
            ].join("\n"),
          );
          return { ok: true, error: null };
        },
      },
    );

    expect(result.ok).toBe(false);
    expect(result.stagedTargets).toEqual([]);
    expect(result.error).toBe(
      [
        "The iPhone build's native code is out of date, so it can't take this update. Connect the iPhone and run `bun .lg/cli.ts ios`.",
        "Changed fingerprint sources:",
        "  ~ dir:../react-native-enriched-markdown",
      ].join("\n"),
    );
  });

  it("reports partial stagedTargets when local succeeds and mobile is skipped", async () => {
    const { repo, state, commits } = createFixtureRepo();
    writeFileSync(
      join(state, "phone.json"),
      JSON.stringify({ commit: commits.c0, published: { commit: commits.c0 } }),
    );

    const result = await runStageUpdate(
      { targets: ["local", "mobile"] },
      {
        checkoutDir: repo,
        stateDir: state,
        skipFetch: true,
        runSteps: async (_steps, { logPath }) => {
          writeFileSync(join(state, "installed.json"), JSON.stringify({ commit: commits.c5 }));
          writeFileSync(
            logPath,
            [
              "Timings:",
              "   5.2s  wall clock",
              "Installed origin/lg as Paseo 0.18.2. Reload the Paseo window (Cmd+R) to load it.",
              "The iPhone build's native code is out of date, so it can't take this update. Connect the iPhone and run `bun .lg/cli.ts ios`.",
              "",
            ].join("\n"),
          );
          return { ok: true, error: null };
        },
      },
    );

    expect(result.ok).toBe(false);
    expect(result.stagedTargets).toEqual(["local"]);
    expect(result.error).toBe(
      "The iPhone build's native code is out of date, so it can't take this update. Connect the iPhone and run `bun .lg/cli.ts ios`.",
    );
  });

  it("waits for an in-flight detached phone publish before verifying phone.json", async () => {
    const { repo, state, commits } = createFixtureRepo();
    const buildDir = join(state, "build");
    mkdirSync(buildDir, { recursive: true });
    writeFileSync(
      join(state, "phone.json"),
      JSON.stringify({ commit: commits.c0, published: { commit: commits.c0 } }),
    );
    writeFileSync(
      join(buildDir, "phone-publish.json"),
      JSON.stringify({ pid: 424242, commit: commits.c5, status: "running" }),
    );

    let polls = 0;
    const result = await runStageUpdate(
      { targets: ["mobile"] },
      {
        checkoutDir: repo,
        stateDir: state,
        skipFetch: true,
        phonePublishPollMs: 5,
        phonePublishTimeoutMs: 500,
        isPidAlive: () => {
          polls += 1;
          if (polls >= 2) {
            writeFileSync(
              join(state, "phone.json"),
              JSON.stringify({ commit: commits.c0, published: { commit: commits.c5 } }),
            );
            rmSync(join(buildDir, "phone-publish.json"), { force: true });
            return false;
          }
          return true;
        },
        runSteps: async (_steps, { logPath }) => {
          writeFileSync(logPath, "Already publishing origin/lg to the iPhone in the background.\n");
          return { ok: true, error: null };
        },
      },
    );

    expect(polls).toBeGreaterThanOrEqual(2);
    expect(result).toEqual({ ok: true, error: null, stagedTargets: ["mobile"] });
  });
});
