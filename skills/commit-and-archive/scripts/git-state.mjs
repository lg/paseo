#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SUSPICIOUS_UNTRACKED_PATTERNS = [
  /(^|\/)\.env($|\.)/i,
  /\.(pem|key|p12|pfx)$/i,
  /(^|\/)(id_rsa|id_ed25519|id_ecdsa)($|\.)/i,
  /(^|\/)credentials(\.|$)/i,
  /\.secret($|\.)/i,
];

const FALLBACK_TARGET_BRANCHES = ["main", "master", "lg", "local"];

function runGit(cwd, args, options = {}) {
  try {
    const stdout = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
    return { ok: true, stdout, stderr: "" };
  } catch (error) {
    return {
      ok: false,
      stdout: typeof error?.stdout === "string" ? error.stdout : "",
      stderr: typeof error?.stderr === "string" ? error.stderr : String(error?.message ?? error),
      status: typeof error?.status === "number" ? error.status : 1,
    };
  }
}

function safeRealpath(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

function parseRemotes(cwd) {
  const res = runGit(cwd, ["remote", "-v"]);
  if (!res.ok) return [];
  const byName = new Map();
  for (const line of res.stdout.split("\n")) {
    const match = line.match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/);
    if (!match) continue;
    const [, name, url, kind] = match;
    const entry = byName.get(name) ?? { name, fetchUrl: null, pushUrl: null };
    if (kind === "fetch") entry.fetchUrl = url;
    if (kind === "push") entry.pushUrl = url;
    byName.set(name, entry);
  }
  return [...byName.values()];
}

function detectInProgressOp(cwd) {
  const checks = [
    ["rebase-merge", "rebase"],
    ["rebase-apply", "rebase"],
    ["MERGE_HEAD", "merge"],
    ["CHERRY_PICK_HEAD", "cherry-pick"],
    ["REVERT_HEAD", "revert"],
    ["BISECT_LOG", "bisect"],
  ];
  for (const [gitPath, op] of checks) {
    const res = runGit(cwd, ["rev-parse", "--git-path", gitPath]);
    if (!res.ok) continue;
    const resolved = path.resolve(cwd, res.stdout.trim());
    if (existsSync(resolved)) return op;
  }
  return null;
}

function detectMainCheckout(cwd, repoRoot) {
  const res = runGit(cwd, ["worktree", "list", "--porcelain"]);
  if (!res.ok) return { mainCheckout: repoRoot, isWorktree: false };
  const firstWorktreeLine = res.stdout.split("\n").find((line) => line.startsWith("worktree "));
  if (!firstWorktreeLine) return { mainCheckout: repoRoot, isWorktree: false };
  const mainCheckout = firstWorktreeLine.slice("worktree ".length).trim();
  const isWorktree = safeRealpath(mainCheckout) !== safeRealpath(repoRoot);
  return { mainCheckout, isWorktree };
}

function parseWorkingTreeStatus(cwd) {
  const res = runGit(cwd, ["status", "--porcelain=v1", "-z"]);
  const staged = [];
  const unstaged = [];
  const untracked = [];
  if (!res.ok) {
    return { dirty: false, staged, unstaged, untracked, suspiciousUntracked: [] };
  }
  const tokens = res.stdout.split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    if (x === "R" || x === "C" || y === "R" || y === "C") {
      i += 1;
    }
    if (x === "?" && y === "?") {
      untracked.push(filePath);
      continue;
    }
    if (x !== " ") staged.push(filePath);
    if (y !== " ") unstaged.push(filePath);
  }
  const suspiciousUntracked = untracked.filter((filePath) =>
    SUSPICIOUS_UNTRACKED_PATTERNS.some((pattern) => pattern.test(filePath)),
  );
  return {
    dirty: staged.length > 0 || unstaged.length > 0 || untracked.length > 0,
    staged,
    unstaged,
    untracked,
    suspiciousUntracked,
  };
}

function resolveTargetRemote(remotes, remoteNames, requestedRemote) {
  if (requestedRemote) {
    return remoteNames.has(requestedRemote)
      ? { targetRemote: requestedRemote, reason: null }
      : { targetRemote: requestedRemote, reason: "remote_not_found" };
  }
  if (remoteNames.has("origin")) return { targetRemote: "origin", reason: null };
  if (remotes.length === 1) return { targetRemote: remotes[0].name, reason: null };
  return {
    targetRemote: null,
    reason: remotes.length === 0 ? "no_remotes" : "multiple_remotes_no_origin",
  };
}

function resolveTargetBranch(cwd, targetRemote, mainCheckout, requestedBranch) {
  if (requestedBranch) return requestedBranch;

  const sym = runGit(cwd, [
    "symbolic-ref",
    "--quiet",
    "--short",
    `refs/remotes/${targetRemote}/HEAD`,
  ]);
  if (sym.ok) {
    const ref = sym.stdout.trim();
    const prefix = `${targetRemote}/`;
    return ref.startsWith(prefix) ? ref.slice(prefix.length) : ref;
  }

  const present = FALLBACK_TARGET_BRANCHES.filter(
    (candidate) =>
      runGit(cwd, ["show-ref", "--verify", "--quiet", `refs/remotes/${targetRemote}/${candidate}`])
        .ok,
  );
  if (present.length === 1) return present[0];
  if (present.length > 1 && mainCheckout) {
    const mainHead = runGit(mainCheckout, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    const mainBranch = mainHead.ok ? mainHead.stdout.trim() : null;
    if (mainBranch && present.includes(mainBranch)) return mainBranch;
  }
  return null;
}

function resolveTarget(cwd, remotes, mainCheckout, options) {
  const remoteNames = new Set(remotes.map((r) => r.name));
  const hasForkRemote = remoteNames.has("fork") && remoteNames.has("origin");
  const { targetRemote, reason } = resolveTargetRemote(remotes, remoteNames, options.remote);

  if (reason) {
    return {
      targetRemote,
      targetBranch: options.branch ?? null,
      targetRef: null,
      hasForkRemote,
      ambiguousTargetReason: reason,
    };
  }

  const targetBranch = resolveTargetBranch(cwd, targetRemote, mainCheckout, options.branch);
  if (!targetBranch) {
    return {
      targetRemote,
      targetBranch: null,
      targetRef: null,
      hasForkRemote,
      ambiguousTargetReason: "unknown_target_branch",
    };
  }

  return {
    targetRemote,
    targetBranch,
    targetRef: `${targetRemote}/${targetBranch}`,
    hasForkRemote,
    ambiguousTargetReason: hasForkRemote && !options.remote ? "fork_remote_present" : null,
  };
}

function listCommits(cwd, range) {
  const res = runGit(cwd, ["log", "--format=%h%x09%s", range]);
  if (!res.ok || !res.stdout.trim()) return [];
  return res.stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf("\t");
      if (tab === -1) return { hash: line, subject: "" };
      return { hash: line.slice(0, tab), subject: line.slice(tab + 1) };
    });
}

function detectProjectSignals(repoRoot) {
  let packageJsonCheckScript = null;
  const pkgPath = path.join(repoRoot, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      if (typeof pkg?.scripts?.check === "string") {
        packageJsonCheckScript = pkg.scripts.check;
      }
    } catch {
      // Ignore malformed package.json
    }
  }
  const instructionFiles = ["CLAUDE.local.md", "CLAUDE.md", "AGENTS.md", "GEMINI.md"].filter(
    (name) => existsSync(path.join(repoRoot, name)),
  );
  return {
    hasLgCli: existsSync(path.join(repoRoot, ".lg", "cli.ts")),
    hasBuildSh: existsSync(path.join(repoRoot, "build.sh")),
    hasMakefile: existsSync(path.join(repoRoot, "Makefile")),
    hasPaseoJson: existsSync(path.join(repoRoot, "paseo.json")),
    packageJsonCheckScript,
    instructionFiles,
  };
}

function fetchTarget(cwd, targetRemote, targetBranch) {
  const res = runGit(cwd, ["fetch", "--quiet", targetRemote, targetBranch]);
  if (!res.ok) {
    return { ok: false, error: res.stderr.trim() || "git fetch failed" };
  }
  return { ok: true, error: null };
}

export function inspectRepo(cwd, options = {}) {
  const topRes = runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!topRes.ok) {
    return {
      isGitRepo: false,
      ambiguousTargetReason: "not_git_repo",
      workspaceId: process.env.PASEO_WORKSPACE_ID ?? null,
    };
  }

  const repoRoot = topRes.stdout.trim();
  const { mainCheckout, isWorktree } = detectMainCheckout(repoRoot, repoRoot);
  const inProgressOp = detectInProgressOp(repoRoot);
  const branchRes = runGit(repoRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const detachedHead = !branchRes.ok;
  const currentBranch = branchRes.ok ? branchRes.stdout.trim() : null;
  const remotes = parseRemotes(repoRoot);
  const target = resolveTarget(repoRoot, remotes, mainCheckout, options);

  let fetched = false;
  let fetchError = null;
  if (
    !options.noFetch &&
    target.targetRemote &&
    target.targetBranch &&
    !target.ambiguousTargetReason
  ) {
    const fetchRes = fetchTarget(repoRoot, target.targetRemote, target.targetBranch);
    fetched = fetchRes.ok;
    fetchError = fetchRes.error;
  }

  let incomingCommits = [];
  let outgoingCommits = [];
  if (
    target.targetRef &&
    runGit(repoRoot, ["rev-parse", "--verify", "--quiet", target.targetRef]).ok
  ) {
    incomingCommits = listCommits(repoRoot, `HEAD..${target.targetRef}`);
    outgoingCommits = listCommits(repoRoot, `${target.targetRef}..HEAD`);
  }

  const workingTree = parseWorkingTreeStatus(repoRoot);
  const projectSignals = detectProjectSignals(repoRoot);

  let ambiguousTargetReason = target.ambiguousTargetReason;
  if (inProgressOp) ambiguousTargetReason = "in_progress_op";
  else if (detachedHead) ambiguousTargetReason = "detached_head";

  return {
    isGitRepo: true,
    repoRoot,
    mainCheckout,
    isWorktree,
    inProgressOp,
    detachedHead,
    currentBranch,
    remotes,
    hasForkRemote: target.hasForkRemote,
    targetRemote: target.targetRemote,
    targetBranch: target.targetBranch,
    targetRef: target.targetRef,
    onTargetBranch: currentBranch !== null && currentBranch === target.targetBranch,
    ambiguousTargetReason,
    fetched,
    fetchError,
    workingTree,
    counts: {
      ahead: outgoingCommits.length,
      behind: incomingCommits.length,
    },
    incomingCommits,
    outgoingCommits,
    projectSignals,
    workspaceId: process.env.PASEO_WORKSPACE_ID ?? null,
  };
}

export function rebaseOntoTarget(cwd, options = {}) {
  const state = inspectRepo(cwd, { ...options, noFetch: true });
  if (!state.isGitRepo || state.ambiguousTargetReason) {
    return {
      ok: false,
      stage: "preflight",
      reason: state.ambiguousTargetReason ?? "not_git_repo",
      state,
    };
  }
  if (state.workingTree.dirty) {
    return {
      ok: false,
      stage: "preflight",
      reason: "working_tree_dirty",
      workingTree: state.workingTree,
    };
  }

  const fetchRes = fetchTarget(state.repoRoot, state.targetRemote, state.targetBranch);
  if (!fetchRes.ok) {
    return { ok: false, stage: "fetch", error: fetchRes.error };
  }

  const pulledInCommits = listCommits(state.repoRoot, `HEAD..${state.targetRef}`);
  const outgoingBefore = listCommits(state.repoRoot, `${state.targetRef}..HEAD`);
  const headBefore = runGit(state.repoRoot, ["rev-parse", "--short", "HEAD"]).stdout.trim();

  if (pulledInCommits.length === 0) {
    return {
      ok: true,
      action: "up_to_date",
      targetRef: state.targetRef,
      pulledInCommits: [],
      outgoingCommits: outgoingBefore,
      head: headBefore,
    };
  }

  if (outgoingBefore.length === 0) {
    const ffRes = runGit(state.repoRoot, ["merge", "--ff-only", state.targetRef]);
    if (!ffRes.ok) {
      return {
        ok: false,
        stage: "fast_forward",
        error: ffRes.stderr.trim() || "git merge --ff-only failed",
        pulledInCommits,
      };
    }
    const headAfter = runGit(state.repoRoot, ["rev-parse", "--short", "HEAD"]).stdout.trim();
    return {
      ok: true,
      action: "fast_forwarded",
      targetRef: state.targetRef,
      pulledInCommits,
      outgoingCommits: [],
      head: headAfter,
    };
  }

  const rebaseRes = runGit(state.repoRoot, ["rebase", state.targetRef]);
  if (!rebaseRes.ok) {
    const conflictRes = runGit(state.repoRoot, ["diff", "--name-only", "--diff-filter=U"]);
    const conflictedFiles = conflictRes.ok
      ? conflictRes.stdout
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const abortRes = runGit(state.repoRoot, ["rebase", "--abort"]);
    return {
      ok: false,
      stage: "rebase",
      error: rebaseRes.stderr.trim() || rebaseRes.stdout.trim() || "git rebase failed",
      pulledInCommits,
      conflictedFiles,
      aborted: abortRes.ok,
    };
  }

  const outgoingAfter = listCommits(state.repoRoot, `${state.targetRef}..HEAD`);
  const headAfter = runGit(state.repoRoot, ["rev-parse", "--short", "HEAD"]).stdout.trim();
  return {
    ok: true,
    action: "rebased",
    targetRef: state.targetRef,
    pulledInCommits,
    outgoingCommits: outgoingAfter,
    head: headAfter,
  };
}

function syncMainCheckout(mainCheckout, targetRemote, targetBranch) {
  const branchRes = runGit(mainCheckout, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const mainBranch = branchRes.ok ? branchRes.stdout.trim() : null;
  if (mainBranch !== targetBranch) {
    return "skipped_other_branch";
  }
  const status = parseWorkingTreeStatus(mainCheckout);
  if (status.staged.length > 0 || status.unstaged.length > 0) {
    return "skipped_dirty";
  }
  const fetchRes = fetchTarget(mainCheckout, targetRemote, targetBranch);
  if (!fetchRes.ok) {
    return "skipped_fetch_failed";
  }
  const ffRes = runGit(mainCheckout, ["merge", "--ff-only", `${targetRemote}/${targetBranch}`]);
  return ffRes.ok ? "synced" : "skipped_ff_failed";
}

export function pushToTarget(cwd, options = {}) {
  const state = inspectRepo(cwd, { ...options, noFetch: true });
  if (!state.isGitRepo || state.ambiguousTargetReason) {
    return {
      ok: false,
      stage: "preflight",
      reason: state.ambiguousTargetReason ?? "not_git_repo",
      state,
    };
  }
  if (state.workingTree.dirty) {
    return {
      ok: false,
      stage: "preflight",
      reason: "working_tree_dirty",
      workingTree: state.workingTree,
    };
  }

  const fetchRes = fetchTarget(state.repoRoot, state.targetRemote, state.targetBranch);
  if (!fetchRes.ok) {
    return { ok: false, stage: "fetch", error: fetchRes.error };
  }

  const pulledInCommits = listCommits(state.repoRoot, `HEAD..${state.targetRef}`);
  if (pulledInCommits.length > 0) {
    return {
      ok: false,
      stage: "race_incoming_commits",
      targetRef: state.targetRef,
      pulledInCommits,
    };
  }

  const outgoingCommits = listCommits(state.repoRoot, `${state.targetRef}..HEAD`);
  const head = runGit(state.repoRoot, ["rev-parse", "--short", "HEAD"]).stdout.trim();
  if (outgoingCommits.length === 0) {
    const mainCheckoutSync = state.isWorktree
      ? syncMainCheckout(state.mainCheckout, state.targetRemote, state.targetBranch)
      : "not_applicable";
    return {
      ok: true,
      action: "nothing_to_push",
      targetRemote: state.targetRemote,
      targetBranch: state.targetBranch,
      pushedCommits: [],
      head,
      mainCheckoutSync,
    };
  }

  const pushRes = runGit(state.repoRoot, [
    "push",
    state.targetRemote,
    `HEAD:refs/heads/${state.targetBranch}`,
  ]);
  if (!pushRes.ok) {
    return {
      ok: false,
      stage: "push",
      targetRemote: state.targetRemote,
      targetBranch: state.targetBranch,
      error: pushRes.stderr.trim() || pushRes.stdout.trim() || "git push failed",
    };
  }

  // Update the remote-tracking ref in this repo and fast-forward the main checkout when clean.
  fetchTarget(state.repoRoot, state.targetRemote, state.targetBranch);
  const mainCheckoutSync = state.isWorktree
    ? syncMainCheckout(state.mainCheckout, state.targetRemote, state.targetBranch)
    : "not_applicable";

  return {
    ok: true,
    action: "pushed",
    targetRemote: state.targetRemote,
    targetBranch: state.targetBranch,
    pushedCommits: outgoingCommits,
    head,
    mainCheckoutSync,
  };
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { remote: null, branch: null, noFetch: false, cwd: process.cwd() };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--remote" && rest[i + 1]) {
      options.remote = rest[++i];
    } else if (arg === "--branch" && rest[i + 1]) {
      options.branch = rest[++i];
    } else if (arg === "--cwd" && rest[i + 1]) {
      options.cwd = rest[++i];
    } else if (arg === "--no-fetch") {
      options.noFetch = true;
    }
  }
  return { command, options };
}

function isMain() {
  if (!process.argv[1]) return false;
  return safeRealpath(fileURLToPath(import.meta.url)) === safeRealpath(process.argv[1]);
}

if (isMain()) {
  const { command, options } = parseArgs(process.argv.slice(2));
  let result;
  if (command === "inspect") {
    result = inspectRepo(options.cwd, options);
  } else if (command === "rebase") {
    result = rebaseOntoTarget(options.cwd, options);
  } else if (command === "push") {
    result = pushToTarget(options.cwd, options);
  } else {
    console.error(
      "Usage: node git-state.mjs <inspect|rebase|push> [--remote <name>] [--branch <name>] [--cwd <dir>] [--no-fetch]",
    );
    process.exit(2);
  }
  console.log(JSON.stringify(result, null, 2));
  if (result && "ok" in result && result.ok === false) {
    process.exit(1);
  }
}
