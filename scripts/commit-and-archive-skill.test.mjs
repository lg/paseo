import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  inspectRepo,
  pushToTarget,
  rebaseOntoTarget,
} from "../skills/commit-and-archive/scripts/git-state.mjs";

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function makeTempDir(prefix) {
  return realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function setupRepoWithRemote({ defaultBranch = "main" } = {}) {
  const root = makeTempDir("paseo-commit-archive-");
  const remoteDir = path.join(root, "remote.git");
  const mainDir = path.join(root, "main");
  const worktreeDir = path.join(root, "wt-feature");

  git(root, ["init", "--bare", remoteDir]);
  git(remoteDir, ["symbolic-ref", "HEAD", `refs/heads/${defaultBranch}`]);

  git(root, ["clone", remoteDir, mainDir]);
  git(mainDir, ["config", "user.name", "Test User"]);
  git(mainDir, ["config", "user.email", "test@example.com"]);
  git(mainDir, ["checkout", "-B", defaultBranch]);
  writeFileSync(path.join(mainDir, "README.md"), "hello\n");
  git(mainDir, ["add", "README.md"]);
  git(mainDir, ["commit", "-m", "Initial commit"]);
  git(mainDir, ["push", "-u", "origin", defaultBranch]);
  git(mainDir, ["remote", "set-head", "origin", defaultBranch]);

  git(mainDir, ["worktree", "add", "-b", "feature/test", worktreeDir, `origin/${defaultBranch}`]);
  git(worktreeDir, ["config", "user.name", "Test User"]);
  git(worktreeDir, ["config", "user.email", "test@example.com"]);

  return {
    root,
    remoteDir,
    mainDir,
    worktreeDir,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("inspect resolves non-main origin/HEAD branch (like lg) and detects worktree and dirty files", (t) => {
  const env = setupRepoWithRemote({ defaultBranch: "lg" });
  t.after(env.cleanup);

  writeFileSync(path.join(env.worktreeDir, ".env.local"), "SECRET=1\n");
  writeFileSync(path.join(env.worktreeDir, "build.sh"), "#!/bin/sh\n");

  const state = inspectRepo(env.worktreeDir);
  assert.equal(state.isGitRepo, true);
  assert.equal(state.isWorktree, true);
  assert.equal(state.mainCheckout, env.mainDir);
  assert.equal(state.currentBranch, "feature/test");
  assert.equal(state.targetRemote, "origin");
  assert.equal(state.targetBranch, "lg");
  assert.equal(state.targetRef, "origin/lg");
  assert.equal(state.ambiguousTargetReason, null);
  assert.equal(state.workingTree.dirty, true);
  assert.deepEqual(state.workingTree.suspiciousUntracked, [".env.local"]);
  assert.equal(state.projectSignals.hasBuildSh, true);
});

test("inspect flags fork remote alongside origin unless --remote is explicit", (t) => {
  const env = setupRepoWithRemote({ defaultBranch: "main" });
  t.after(env.cleanup);

  git(env.worktreeDir, ["remote", "add", "fork", env.remoteDir]);

  const ambiguous = inspectRepo(env.worktreeDir);
  assert.equal(ambiguous.hasForkRemote, true);
  assert.equal(ambiguous.ambiguousTargetReason, "fork_remote_present");

  const explicit = inspectRepo(env.worktreeDir, { remote: "fork", branch: "main" });
  assert.equal(explicit.ambiguousTargetReason, null);
  assert.equal(explicit.targetRemote, "fork");
  assert.equal(explicit.targetBranch, "main");
});

test("rebase reports pulled-in commits cleanly and does not push", (t) => {
  const env = setupRepoWithRemote({ defaultBranch: "main" });
  t.after(env.cleanup);

  // Add a commit on feature branch in worktree
  writeFileSync(path.join(env.worktreeDir, "feature.txt"), "feature\n");
  git(env.worktreeDir, ["add", "feature.txt"]);
  git(env.worktreeDir, ["commit", "-m", "Add feature"]);

  // Push an unrelated commit to main from mainDir
  writeFileSync(path.join(env.mainDir, "upstream.txt"), "upstream\n");
  git(env.mainDir, ["add", "upstream.txt"]);
  git(env.mainDir, ["commit", "-m", "Upstream change"]);
  git(env.mainDir, ["push", "origin", "main"]);

  const res = rebaseOntoTarget(env.worktreeDir);
  assert.equal(res.ok, true);
  assert.equal(res.action, "rebased");
  assert.equal(res.pulledInCommits.length, 1);
  assert.equal(res.pulledInCommits[0].subject, "Upstream change");
  assert.equal(res.outgoingCommits.length, 1);
  assert.equal(res.outgoingCommits[0].subject, "Add feature");
});

test("rebase aborts cleanly on conflict and reports conflicted files", (t) => {
  const env = setupRepoWithRemote({ defaultBranch: "main" });
  t.after(env.cleanup);

  writeFileSync(path.join(env.worktreeDir, "README.md"), "feature version\n");
  git(env.worktreeDir, ["add", "README.md"]);
  git(env.worktreeDir, ["commit", "-m", "Edit README in feature"]);

  writeFileSync(path.join(env.mainDir, "README.md"), "main version\n");
  git(env.mainDir, ["add", "README.md"]);
  git(env.mainDir, ["commit", "-m", "Edit README in main"]);
  git(env.mainDir, ["push", "origin", "main"]);

  const res = rebaseOntoTarget(env.worktreeDir);
  assert.equal(res.ok, false);
  assert.equal(res.stage, "rebase");
  assert.equal(res.aborted, true);
  assert.deepEqual(res.conflictedFiles, ["README.md"]);

  // Verify no in-progress rebase was left behind
  const after = inspectRepo(env.worktreeDir, { noFetch: true });
  assert.equal(after.inProgressOp, null);
});

test("push advances target branch and fast-forwards clean main checkout", (t) => {
  const env = setupRepoWithRemote({ defaultBranch: "main" });
  t.after(env.cleanup);

  writeFileSync(path.join(env.worktreeDir, "feature.txt"), "ready\n");
  git(env.worktreeDir, ["add", "feature.txt"]);
  git(env.worktreeDir, ["commit", "-m", "Ship feature"]);

  const res = pushToTarget(env.worktreeDir);
  assert.equal(res.ok, true);
  assert.equal(res.action, "pushed");
  assert.equal(res.pushedCommits.length, 1);
  assert.equal(res.pushedCommits[0].subject, "Ship feature");
  assert.equal(res.mainCheckoutSync, "synced");

  const mainSubject = git(env.mainDir, ["log", "-1", "--format=%s"]).trim();
  assert.equal(mainSubject, "Ship feature");
});

test("push stops on race when another commit lands on target before push", (t) => {
  const env = setupRepoWithRemote({ defaultBranch: "main" });
  t.after(env.cleanup);

  writeFileSync(path.join(env.worktreeDir, "feature.txt"), "ready\n");
  git(env.worktreeDir, ["add", "feature.txt"]);
  git(env.worktreeDir, ["commit", "-m", "Ship feature"]);

  // Another commit lands on remote main before pushToTarget runs
  writeFileSync(path.join(env.mainDir, "other.txt"), "race\n");
  git(env.mainDir, ["add", "other.txt"]);
  git(env.mainDir, ["commit", "-m", "Concurrent commit"]);
  git(env.mainDir, ["push", "origin", "main"]);

  const res = pushToTarget(env.worktreeDir);
  assert.equal(res.ok, false);
  assert.equal(res.stage, "race_incoming_commits");
  assert.equal(res.pulledInCommits.length, 1);
  assert.equal(res.pulledInCommits[0].subject, "Concurrent commit");
});

test("inspect handles non-git directory cleanly", (t) => {
  const dir = makeTempDir("paseo-nongit-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const state = inspectRepo(dir);
  assert.equal(state.isGitRepo, false);
  assert.equal(state.ambiguousTargetReason, "not_git_repo");
});
