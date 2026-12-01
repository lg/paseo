---
name: land-and-archive
description: Run the project's land or deploy flow (committing uncommitted work, rebasing, checking, pushing, and staging/deploying without asking) and then archive the current Paseo workspace if everything succeeds. Use when the user runs /land-and-archive or asks to land and archive the current branch or worktree.
user-invocable: true
argument-hint: "[--no-archive] [--remote <name>] [--branch <name>] [commit message or hint]"
---

# Land and Archive

Alias of `/commit-and-archive --land` that executes whatever the project's `land` (or deploy) flow does without asking whether to land, and then archives the current Paseo workspace if everything succeeds. Stop immediately if anything fails (preflight error, rebase conflict, check failure, push error, or deploy/install failure).

Use the user's request and any arguments supplied with the skill invocation as input.

## Helper script

Use the bundled deterministic helper script installed with `/commit-and-archive` at `~/.agents/skills/commit-and-archive/scripts/git-state.mjs` (run with `node` so it works on every host without requiring Bun):

```bash
SCRIPT=~/.agents/skills/commit-and-archive/scripts/git-state.mjs
node "$SCRIPT" inspect [--remote <name>] [--branch <name>]
node "$SCRIPT" rebase  [--remote <name>] [--branch <name>]
node "$SCRIPT" push    [--remote <name>] [--branch <name>]
```

Always pass through `--remote <name>` and `--branch <name>` if the user specified them. If that helper script is not installed (for example when `commit-and-archive` is deselected), run the equivalent `git` commands directly (`git status`, `git fetch`, `git rev-list`, `git rebase`, `git push`).

## Arguments

Parse any user arguments before starting:

- `--no-archive` (or phrases like "keep open", "don't archive"): run the land flow, then leave the Paseo workspace open.
- `--remote <name>` / `--branch <name>`: override the detected target remote or branch.
- Any remaining text: guidance for the commit message or scope.

## Step 1: Inspect the repository and detect the project's `land` flow

1. Run `node "$SCRIPT" inspect` (with any `--remote` / `--branch` overrides).
2. Stop immediately (do not commit, rebase, land, push, or archive) and explain clearly if any of the following hold:
   - `isGitRepo` is `false` (not a git repository).
   - `inProgressOp` is non-null (a merge, rebase, cherry-pick, revert, or bisect is already in progress).
   - `detachedHead` is `true`.
   - `fetchError` is non-null.
   - `ambiguousTargetReason` is `"no_remotes"`, `"remote_not_found"`, `"multiple_remotes_no_origin"`, or `"unknown_target_branch"`.
   - `ambiguousTargetReason` is `"fork_remote_present"` (a `fork` remote exists alongside `origin`, meaning `origin` is likely upstream). Stop and ask which remote and branch to target rather than pushing to upstream.
3. Read the repo's local/project instruction files listed in `projectSignals.instructionFiles` (`CLAUDE.local.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`), any repo-local `land` skill (such as `.agents/skills/land/SKILL.md` or `.claude/skills/land/SKILL.md`), and build/config files (`build.sh`, `paseo.json`, `package.json`) if you have not read them in this session. Note:
   - Commit message style and formatting rules.
   - Check/test command (for example `bun .lg/cli.ts check`, `bun run check`, or a project test script).
   - The project's `land` or deploy flow:
     - **Self-contained `land` command** that handles rebase, checks, push, and deploy/staging together (for example `bun .lg/cli.ts land` when `projectSignals.hasLgCli` is `true`, or a project-documented `land` command/skill).
     - **Post-push build/deploy command** (for example `./build.sh` when `projectSignals.hasBuildSh` is `true`, or deploy instructions in `CLAUDE.local.md` / `AGENTS.md` / `CLAUDE.md`).
     - **No dedicated `land` or deploy command**: fall back to plain commit, rebase, check, push, and archive.
4. **Never stop to ask whether to run `land` or do a plain push.** Invoking `/land-and-archive` already commits to running the project's `land`/deploy flow.

## Step 2: Commit uncommitted work

If `workingTree.dirty` is `true`:

1. Inspect `git status` and `git diff` (staged and unstaged).
2. Check `workingTree.suspiciousUntracked` (such as `.env`, keys, or credential files) and any unrelated scratch files. Never stage secrets or unrelated artifacts; if you are unsure whether an untracked file belongs in the commit, stop and ask.
3. Run the repo's formatter on changed files if the repo specifies one (for example `bun run format:files <files>` in `paseo-lg`).
4. Stage the intended files explicitly and create one new commit matching the repository's commit message style (incorporating any message or hint from the user's arguments). Never amend earlier commits unless the user explicitly asked.
5. **If committing fails** (pre-commit hook, lint/format check, or git error): stop immediately and report the error. Do not rebase, land, push, or archive.

Record `didCommit = true` if you created a commit, or `false` if the working tree was already clean.

## Step 3: Run the project's `land` flow

### Case A: Self-contained `land` command (e.g. `bun .lg/cli.ts land` in `paseo-lg`)

1. Run the `land` command directly — **even if `incomingCommits` is non-empty**. Do not pre-rebase with `git-state.mjs` and do not stop to ask about incoming commits, because the `land` command itself rebases onto the target branch, rebuilds if needed, runs checks, pushes, and deploys/stages.
2. Follow the project's `land` rules:
   - In `paseo-lg` (`.lg/cli.ts`): run `env -u PASEO_HOME -u PASEO_AGENT_ID bun .lg/cli.ts land` in the foreground (pipe output to a file and read the tail if long). Do not pass `--force` or manually restage skipped targets. Never restart the local Paseo daemon on port 6767 yourself.
   - For any other project with a documented `land` command or skill, run that flow as documented.
3. **If `land` fails** (rebase conflict, check failure, push error, or deploy/install failure): stop immediately and report where and why **without archiving**.
4. When `land` succeeds completely, record what landed (commit hash and subject, any incoming commits rebased onto, per-target install/skip output, and any manual follow-ups printed by `land`, such as `paseo daemon restart` only when asked for, or `bun .lg/cli.ts ios`) and proceed directly to **Step 4: Archive**.

### Case B: Post-push build/deploy command (e.g. `./build.sh`) or plain repo

1. Run `node "$SCRIPT" rebase` (with any `--remote` / `--branch` overrides).
   - **If `ok` is `false`**: stop immediately and report `stage`, `error`, and any `conflictedFiles` (the script aborts the failed rebase automatically). Do not push, deploy, or archive.
   - **If `pulledInCommits.length > 0`**: do **not** stop to ask whether to rebuild/deploy — record the pulled-in commits for the final summary and continue to checks, push, and deploy.
2. Run the project's check command (such as `bun run check` or the repo's test/lint command) when `didCommit` is `true` OR `pulledInCommits.length > 0`. Skip checks only when the working tree was already clean and no commits were pulled in.
   - **If checks fail**: stop immediately and report the failure. Do not push, deploy, or archive.
3. Run `node "$SCRIPT" push` (with any `--remote` / `--branch` overrides).
   - **If `ok` is `false`**: stop immediately and report the error (including `race_incoming_commits` with `pulledInCommits` if another commit arrived on the target branch while checks ran). Do not deploy or archive.
4. If the project has a post-push build/deploy command (such as `./build.sh`), run it now without asking. **If it fails**, stop immediately and report the error without archiving.

## Step 4: Archive the current Paseo workspace

Skip this step if the user passed `--no-archive` (or asked to keep the workspace open).

1. Read the current workspace ID from `workspaceId` returned by `inspect` (`$PASEO_WORKSPACE_ID`). Never guess the workspace ID from `cwd` alone, because multiple workspaces can share the same local checkout path. If `workspaceId` is null, report that landing succeeded and stop without archiving.
2. Check workspace safety before archiving:
   - Call `list_agents` for this `cwd` and verify no other agent (with `agentId !== $PASEO_AGENT_ID`) is currently `running` in this workspace. If another agent is still running here, report that landing succeeded, warn about the running agent, and do not archive.
   - Call `list_workspaces` to confirm `workspaceId` is an active workspace.
3. Call `archive_workspace` with `{ workspaceId }`. Paseo defers archiving until your current turn completes, so finish with a concise summary:
   - Target `<remote>/<branch>`, landed commit hash/subject (or note that the branch was already up to date), and any incoming commits rebased onto.
   - What `land`, checks, or deploy did (including per-target install/skip status and whether the main checkout was fast-forwarded).
   - Any manual follow-up printed by `land` (for example `paseo daemon restart` only when `land` explicitly asked for it, or `bun .lg/cli.ts ios`).
   - Confirmation that the workspace is being archived.
