---
name: paseo-handoff
description: Hand off or move the current task or conversation to another agent, workspace, or new project with full context. Use when the user says "handoff", "hand off", "hand this to", "move this to a new workspace", "spin up a new project and move this conversation", or wants to continue work in another agent or workspace.
user-invocable: true
---

# Handoff Skill

Transfer the current task (context, decisions, failed attempts, constraints) to a fresh agent, optionally creating a new project and workspace first. The receiving agent starts with **zero context**, so the handoff prompt must be a self-contained briefing.

Use the user's request and current conversation as input, including any arguments supplied with the skill invocation.

## Prerequisites

Read the **paseo** skill. Call `list_hosts` and `list_profiles` before choosing where and how to launch the receiving agent.

## Clarifying questions (only when unclear)

Only ask the user about choices that are genuinely unclear from the conversation. Skip any item the user already specified or implied, and ask everything that is unclear in a single concise message before creating anything:

1. **Machine (host):** Only ask if `list_hosts` returns more than one host and the user did not name a machine. Default to the current host.
2. **Model / profile:** Only ask if unclear whether to keep the current model or switch to another model/profile (call `list_profiles` / `list_providers` on the chosen `serverId` when needed). Default to the current model.
3. **Archive the current workspace:** Only ask if unclear whether the user wants to replace this thread or keep both open. If the user says "move" (for example "move this conversation to a new workspace"), archiving the current workspace is clear and does not need confirmation.

## Parsing arguments

1. **Model / profile** — explicit model or profile name first; if the user wants the current model (the default for moves), omit `provider` on `create_agent` so Paseo inherits your current provider, model, mode, and thinking level. If switching to a configured profile, materialize it into `create_agent` as described by the **paseo** skill. If switching to another provider/model with no matching profile, use `list_providers` / `list_models` / `inspect_provider` on the target `serverId`.
2. **New project vs existing workspace** — when starting a new project, call `create_project` on the target `serverId` with the requested `path`. Leave `initGit` at its default (`true`) so the new project starts as a git repository unless the user asks for a non-git directory.
3. **Isolation** — "in a worktree" / "worktree" creates a workspace with `isolation: "worktree"` and a short branch name derived from the task. A brand-new project uses `isolation: "local"` with the `projectId` and `path` returned by `create_project`.
4. **Workspace title** — pass a short task-oriented `title` describing the work (for example `"Build keep-awake menu bar app"`), not just the project name. If unsure, omit `title` so Paseo auto-generates one from the first prompt.
5. **Task description** — anything else the user said.

## The handoff prompt

The receiving agent has zero context. Include:

```
## Task
[Imperative description.]

## Context
[Why this task exists, required context.]

## Relevant files
- `path/to/file.ts` — [what it is and why it matters]

## Current state
[What's done, what works, what doesn't.]

## What was tried
- [Approach] — [why it failed or was abandoned]

## Decisions
- [Decision — rationale]

## Acceptance criteria
- [ ] [Criterion]

## Constraints
- [Must-not / must-preserve]
```

**Preserve task semantics.** Investigate-only -> "DO NOT edit files." Fix -> "implement the fix." Refactor -> "refactor, not rewrite." Carry the user's exact intent.

## Launch

1. If creating a new project, call `create_project` (`path`, default `initGit: true`, optional `serverId`).
2. Select the target workspace or call `create_workspace` with the requested `isolation`, `projectId`/`path`, task-focused `title` (not just the project name), and optional `serverId`.
3. Call `create_agent` in that `workspaceId` (and matching `serverId`):
   - Use a concise task-focused `title` (or `[Handoff] <task>` when staying in the same workspace).
   - Omit `provider` to inherit your current model, mode, and thinking level when staying on the current model.
   - Pass the briefing as `initialPrompt`.
   - Set `notifyOnFinish: false` when moving or handing off work so the old workspace does not wait for a callback.
4. If moving the conversation (or the user confirmed archiving the old workspace), call `archive_workspace` on your own workspace ID. Paseo defers the archive until your current turn finishes, automatically detaching the new cross-workspace agent so only the new workspace remains in the sidebar.
5. Otherwise (when keeping the old workspace open), return the new agent and workspace to the user and note that it stays in your subagent track until they detach it manually.

Do not encode independence as a create mode and do not invoke CLI or wire-level detach operations. Detach happens automatically on parent workspace archive for cross-workspace agents, or manually in the subagents track.

Do not wait or poll for the agent to finish.
