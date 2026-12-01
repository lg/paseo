---
name: commit-and-archive
description: Commit work, rebase onto the main branch, push to the main branch, and archive the current Paseo workspace if everything succeeds. Use when the user runs /commit-and-archive or asks to commit, push to main, and archive the current branch or worktree.
user-invocable: true
argument-hint: "[--no-archive] [--deploy|--no-deploy] [--remote <name>] [--branch <name>] [commit message or hint]"
---

# Commit and Archive

Close out the current branch or worktree cleanly: commit uncommitted work, rebase onto the repo's main branch, push to it, and archive the current Paseo workspace. Stop immediately if anything fails or if another commit was pulled in during rebase.

Use the user's request and any arguments supplied with the skill invocation as input.

## Helper script

Use the bundled deterministic helper script `scripts/git-state.mjs` beside this `SKILL.md` (installed by Paseo at `~/.agents/skills/commit-and-archive/scripts/git-state.mjs`). Run it with `node` so it works on every host without requiring Bun:

```bash
SCRIPT=~/.agents/skills/commit-and-archive/scripts/git-state.mjs
node "$SCRIPT" inspect [--remote <name>] [--branch <name>]
node "$SCRIPT" rebase  [--remote <name>] [--branch <name>]
node "$SCRIPT" push    [--remote <name>] [--branch <name>]
```

Always pass through `--remote <name>` and `--branch <name>` if the user specified them.

## Arguments

Parse any user arguments before starting:

- `--no-archive` (or phrases like "keep open", "don't archive"): run commit, rebase, and push, then leave the Paseo workspace open.
- `--deploy` / `--land`: run the project's deploy or land command without asking first (alias: `/land-and-archive`).
- `--no-deploy`: skip the project's deploy or land command without asking first.
- `--remote <name>` / `--branch <name>`: override the detected target remote or branch.
- Any remaining text: guidance for the commit message or scope.

## Step 1: Inspect the repository and project conventions

1. Run `node "$SCRIPT" inspect` (with any `--remote` / `--branch` overrides).
2. Stop immediately (do not commit, rebase, push, or archive) and explain clearly if any of the following hold:
   - `isGitRepo` is `false` (not a git repository).
   - `inProgressOp` is non-null (a merge, rebase, cherry-pick, revert, or bisect is already in progress).
   - `detachedHead` is `true`.
   - `fetchError` is non-null.
   - `ambiguousTargetReason` is `"no_remotes"`, `"remote_not_found"`, `"multiple_remotes_no_origin"`, or `"unknown_target_branch"`.
   - `ambiguousTargetReason` is `"fork_remote_present"` (a `fork` remote exists alongside `origin`, meaning `origin` is likely upstream). Stop and ask which remote and branch to target rather than pushing to upstream.
3. Read the repo's local/project instruction files listed in `projectSignals.instructionFiles` (`CLAUDE.local.md`, `AGENTS.md`, `CLAUDE.md`) and any build/config files (`build.sh`, `paseo.json`, `package.json`) if you have not read them in this session. Note:
   - Commit message style and formatting rules.
   - Check/test command (for example `bun .lg/cli.ts check`, `bun run check`, or a project test script).
   - Dedicated deploy or land flow (for example `bun .lg/cli.ts land` when `projectSignals.hasLgCli` is `true`, `./build.sh` when `projectSignals.hasBuildSh` is `true`, or deploy instructions in `CLAUDE.local.md`).

## Step 2: Ask about project-specific deploy or land flows

If the project has a dedicated deploy or land command (such as `bun .lg/cli.ts land` or `./build.sh`), and the user did not already pass `--deploy`, `--land`, or `--no-deploy`:

- If `incomingCommits` is already non-empty, mention those incoming commits in the same question so you only ask once.
- Ask the user whether to:
  1. Run the project's deploy/land flow (naming the exact command) and then archive, or
  2. Do a plain commit, rebase, push, and archive without deploying.
- Wait for their answer before making changes or pushing.

If the user chooses (or passed `--land` / `--deploy` for) a self-contained land command that handles rebase, checks, push, and deploy together (such as `bun .lg/cli.ts land` in `paseo-lg`):

1. Commit any uncommitted work first (Step 3).
2. Run the land command directly — even if `incomingCommits` is non-empty, since `land` itself rebases, rebuilds, checks, pushes, and stages (unset `PASEO_HOME` and `PASEO_AGENT_ID` when running `.lg/cli.ts`). If `land` fails, stop and report the error without archiving.
3. When `land` succeeds completely, proceed directly to Step 7 (Archive) and report any pulled-in commits or manual follow-ups `land` printed (such as `paseo daemon restart` when asked for, or `bun .lg/cli.ts ios`).

Otherwise continue with Steps 3 through 7.

## Step 3: Commit uncommitted work

If `workingTree.dirty` is `true`:

1. Inspect `git status` and `git diff` (staged and unstaged).
2. Check `workingTree.suspiciousUntracked` (such as `.env`, keys, or credential files) and any unrelated scratch files. Never stage secrets or unrelated artifacts; if you are unsure whether an untracked file belongs in the commit, stop and ask.
3. Run the repo's formatter on changed files if the repo specifies one (for example `bun run format:files <files>` in `paseo-lg`).
4. Stage the intended files explicitly and create one new commit matching the repository's commit message style (incorporating any message or hint from the user's arguments). Never amend earlier commits unless the user explicitly asked.
5. **If committing fails** (pre-commit hook, lint/format check, or git error): stop immediately and report the error. Do not rebase, push, or archive.

Record `didCommit = true` if you created a commit, or `false` if the working tree was already clean.

## Step 4: Rebase onto the target branch

1. Run `node "$SCRIPT" rebase` (with any `--remote` / `--branch` overrides).
2. **If `ok` is `false`**: stop immediately. Report `stage`, `error`, and any `conflictedFiles` (the script aborts the failed rebase automatically so the branch stays clean). Do not push or archive.
3. **If `pulledInCommits.length > 0`** (one or more commits were pulled in from the target branch):
   - If the user already passed `--deploy` or `--land`, do **not** stop — record `pulledInCommits` for the final summary and continue to Steps 5 through 7 (checks will run because commits were pulled in).
   - Otherwise, **stop before pushing and do not archive.**
   - List the pulled-in commits (`hash` and `subject`).
   - Ask the user whether they want to rebuild and deploy (naming the project's build/deploy command if one exists) and run checks before pushing and archiving, or push and archive as-is.
   - End the turn and wait for the user's response.

## Step 5: Run project checks when needed

Run the project's check command (such as `bun .lg/cli.ts check` or `bun run check`) only when:

- `didCommit` is `true` (new uncommitted changes were just committed in Step 3), OR
- You are resuming after `pulledInCommits.length > 0` in Step 4.

Skip checks when the working tree was already clean before `/commit-and-archive` ran and no commits were pulled in (assume the branch was already verified).

When running checks in a `paseo-lg` checkout or worktree, unset `PASEO_HOME` and `PASEO_AGENT_ID` in the shell command.

**If checks fail**: stop immediately and report the failure. Do not push or archive.

## Step 6: Push to the target branch (and deploy if chosen)

1. Run `node "$SCRIPT" push` (with any `--remote` / `--branch` overrides).
2. **If `ok` is `false`**:
   - If `stage` is `"race_incoming_commits"`, another commit arrived on the target branch while checks ran. List `pulledInCommits`, stop, and ask the user whether to rebase, rebuild/deploy, and retry. Do not archive.
   - For any other error, stop immediately and report it. Do not archive.
3. If the user opted into a post-push deploy step (such as `./build.sh` in `perky` or `easysonos`), run it now. If it fails, stop and report the error without archiving.

## Step 7: Archive the current Paseo workspace

Skip this step if the user passed `--no-archive` (or asked to keep the workspace open).

1. Read the current workspace ID from `workspaceId` returned by `inspect` (`$PASEO_WORKSPACE_ID`). Never guess the workspace ID from `cwd` alone, because multiple workspaces can share the same local checkout path. If `workspaceId` is null, report that the push succeeded and stop without archiving.
2. Check workspace safety before archiving:
   - Call `list_agents` for this `cwd` and verify no other agent (with `agentId !== $PASEO_AGENT_ID`) is currently `running` in this workspace. If another agent is still running here, report that the push succeeded, warn about the running agent, and do not archive.
   - Call `list_workspaces` to confirm `workspaceId` is an active workspace.
3. Call `archive_workspace` with `{ workspaceId }`. Paseo defers archiving until your current turn completes, so finish with a concise summary:
   - Target `<remote>/<branch>` and pushed commit hashes/subjects (or note that the branch was already up to date with nothing to push).
   - Whether checks or deploy ran, and whether the main checkout was fast-forwarded (`mainCheckoutSync`).
   - Confirmation that the workspace is being archived.
