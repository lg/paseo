// Fast structural validators for locally written SQLite replica rows.
// Any row with an unexpected key, unknown variant, or non-standard shape returns null so the
// caller falls back to the authoritative Zod schema (preserving 100% of schema rejection rules).

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const AGENT_STATUSES = new Set(["initializing", "idle", "running", "error", "closed"]);
const WORKSPACE_STATUSES = new Set(["needs_input", "failed", "running", "attention", "done"]);
const PROJECT_KINDS = new Set(["git", "non_git", "directory"]);
const WORKSPACE_KINDS = new Set(["directory", "local_checkout", "checkout", "worktree"]);
const ATTENTION_REASONS = new Set(["finished", "error", "permission"]);
const SCRIPT_TYPES = new Set(["script", "service"]);
const SCRIPT_LIFECYCLES = new Set(["running", "stopped"]);
const SCRIPT_HEALTHS = new Set(["healthy", "unhealthy"]);
const TOOL_STATUSES = new Set(["running", "completed", "failed", "canceled"]);
const METRIC_TONES = new Set(["default", "ok", "warning", "danger"]);

const TIMELINE_KEYS = new Set(["agentId", "items", "range", "hasOlder", "unsettledTurn"]);
const RANGE_KEYS = new Set(["epoch", "startSeq", "endSeq"]);
const CURSOR_KEYS = new Set(["epoch", "seq"]);
const UNSETTLED_TURN_KEYS = new Set(["turnId", "startedAt"]);

const USER_MSG_KEYS = new Set([
  "id",
  "timelineCursor",
  "turnId",
  "timestamp",
  "kind",
  "clientMessageId",
  "messageId",
  "text",
]);
const ASSISTANT_MSG_KEYS = new Set([
  "id",
  "timelineCursor",
  "turnId",
  "timestamp",
  "kind",
  "messageId",
  "turnMetrics",
  "text",
]);
const THOUGHT_KEYS = new Set([
  "id",
  "timelineCursor",
  "turnId",
  "timestamp",
  "kind",
  "text",
  "status",
]);
const TOOL_CALL_KEYS = new Set([
  "id",
  "timelineCursor",
  "turnId",
  "timestamp",
  "kind",
  "provider",
  "turnMetrics",
  "item",
]);

const PROJECT_KEYS = new Set([
  "projectId",
  "projectKey",
  "projectDisplayName",
  "projectCustomName",
  "projectCustomIconRevision",
  "projectIconRevision",
  "projectRootPath",
  "projectKind",
]);

const WORKSPACE_KEYS = new Set([
  "parentWorkspaceId",
  "createdAt",
  "lastUserMessageAt",
  "id",
  "projectId",
  "projectDisplayName",
  "projectCustomName",
  "projectCustomIconRevision",
  "projectRootPath",
  "workspaceDirectory",
  "worktreeSlug",
  "projectKind",
  "workspaceKind",
  "background",
  "name",
  "title",
  "pinnedAt",
  "snoozedUntil",
  "snoozeRequiresAttention",
  "changeRequestSnooze",
  "scheduleSnooze",
  "labels",
  "metadata",
  "status",
  "statusEnteredAt",
  "activityAt",
  "archivingAt",
  "diffStat",
  "scripts",
  "gitRuntime",
  "githubRuntime",
  "forge",
  "forgeWeb",
]);

const WORKSPACE_SCRIPT_KEYS = new Set([
  "scriptName",
  "type",
  "hostname",
  "port",
  "localProxyUrl",
  "publicProxyUrl",
  "proxyUrl",
  "lifecycle",
  "health",
  "exitCode",
  "terminalId",
]);

const GIT_RUNTIME_KEYS = new Set([
  "currentBranch",
  "remoteUrl",
  "isPaseoOwnedWorktree",
  "isDirty",
  "aheadBehind",
  "aheadOfOrigin",
  "behindOfOrigin",
]);

const AGENT_ROW_KEYS = new Set(["snapshot", "turn", "projectPlacement", "lastActivityAt"]);
const AGENT_SNAPSHOT_KEYS = new Set([
  "id",
  "provider",
  "cwd",
  "workspaceId",
  "model",
  "thinkingOptionId",
  "createdAt",
  "updatedAt",
  "lastUserMessageAt",
  "status",
  "backgroundWork",
  "activeTurn",
  "capabilities",
  "currentModeId",
  "availableModes",
  "pendingPermissions",
  "persistence",
  "lastError",
  "title",
  "labels",
  "metadata",
  "background",
  "requiresAttention",
  "attentionReason",
  "attentionTimestamp",
  "archivedAt",
]);

const CAPABILITIES_KEYS = new Set([
  "supportsStreaming",
  "supportsSessionPersistence",
  "supportsSessionListing",
  "supportsDynamicModes",
  "supportsMcpServers",
  "supportsReasoningStream",
  "supportsToolInvocations",
  "supportsRewindConversation",
  "supportsRewindFiles",
  "supportsRewindBoth",
]);

const PLACEMENT_KEYS = new Set(["projectKey", "projectName", "workspaceName", "checkout"]);
const CHECKOUT_KEYS = new Set([
  "cwd",
  "isGit",
  "currentBranch",
  "remoteUrl",
  "worktreeRoot",
  "isPaseoOwnedWorktree",
  "mainRepoRoot",
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key in obj) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function isIsoDate(v: unknown): v is string {
  return typeof v === "string" && ISO_DATETIME_RE.test(v);
}

function isNullableIsoDate(v: unknown): boolean {
  return v === null || isIsoDate(v);
}

function isNullableString(v: unknown): boolean {
  return v === null || typeof v === "string";
}

function isOptionalString(v: unknown): boolean {
  return v === undefined || typeof v === "string";
}

function isOptionalNullableString(v: unknown): boolean {
  return v === undefined || v === null || typeof v === "string";
}

function isOptionalBool(v: unknown): boolean {
  return v === undefined || typeof v === "boolean";
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function isStringRecord(v: unknown): boolean {
  if (!isPlainObject(v)) return false;
  for (const key in v) {
    if (typeof v[key] !== "string") return false;
  }
  return true;
}

function isTimelineBaseValid(item: Record<string, unknown>): boolean {
  if (typeof item.id !== "string" || !isIsoDate(item.timestamp)) return false;
  if (item.turnId !== undefined && typeof item.turnId !== "string") return false;
  if (item.timelineCursor !== undefined) {
    const c = item.timelineCursor;
    if (
      !isPlainObject(c) ||
      !hasOnlyKeys(c, CURSOR_KEYS) ||
      typeof c.epoch !== "string" ||
      !isNonNegInt(c.seq)
    ) {
      return false;
    }
  }
  return true;
}

function isOptionalNumber(v: unknown): boolean {
  return v === undefined || typeof v === "number";
}

function isOptionalNullableNumber(v: unknown): boolean {
  return v === undefined || v === null || typeof v === "number";
}

function isOptionalNullableBool(v: unknown): boolean {
  return v === undefined || v === null || typeof v === "boolean";
}

function isNullableNumber(v: unknown): boolean {
  return v === null || typeof v === "number";
}

function isPositiveIntOrNull(v: unknown): boolean {
  return v === null || (typeof v === "number" && Number.isInteger(v) && v > 0);
}

function isMemberOf(v: unknown, set: ReadonlySet<string>): boolean {
  return typeof v === "string" && set.has(v);
}

function isOptionalMemberOf(v: unknown, set: ReadonlySet<string>): boolean {
  return v === undefined || v === null || isMemberOf(v, set);
}

function isFastShellToolDetail(detail: Record<string, unknown>): boolean {
  return (
    typeof detail.command === "string" &&
    isOptionalString(detail.cwd) &&
    isOptionalString(detail.output) &&
    isOptionalNullableNumber(detail.exitCode)
  );
}

function isFastReadToolDetail(detail: Record<string, unknown>): boolean {
  return (
    typeof detail.filePath === "string" &&
    isOptionalString(detail.content) &&
    isOptionalNumber(detail.offset) &&
    isOptionalNumber(detail.limit)
  );
}

function isFastEditToolDetail(detail: Record<string, unknown>): boolean {
  return (
    typeof detail.filePath === "string" &&
    isOptionalString(detail.oldString) &&
    isOptionalString(detail.newString) &&
    isOptionalString(detail.unifiedDiff)
  );
}

function isFastToolDetailValid(detail: unknown): boolean {
  if (!isPlainObject(detail) || typeof detail.type !== "string") return false;
  switch (detail.type) {
    case "shell":
      return isFastShellToolDetail(detail);
    case "read":
      return isFastReadToolDetail(detail);
    case "edit":
      return isFastEditToolDetail(detail);
    case "write":
      return typeof detail.filePath === "string" && isOptionalString(detail.content);
    case "plan":
      return typeof detail.text === "string";
    case "unknown":
      return "input" in detail && "output" in detail;
    default:
      // Let Zod validate rarer detail variants (search, fetch, sub_agent, worktree_setup, plain_text).
      return false;
  }
}

function isOptionalTurnMetrics(v: unknown): boolean {
  if (v === undefined) return true;
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i += 1) {
    const m = v[i];
    if (
      !isPlainObject(m) ||
      typeof m.label !== "string" ||
      typeof m.value !== "string" ||
      (m.tone !== undefined && (typeof m.tone !== "string" || !METRIC_TONES.has(m.tone)))
    ) {
      return false;
    }
  }
  return true;
}

function isFastToolCallPayloadValid(payload: unknown): boolean {
  if (!isPlainObject(payload) || payload.type !== "tool_call") return false;
  if (
    typeof payload.callId !== "string" ||
    typeof payload.name !== "string" ||
    !isMemberOf(payload.status, TOOL_STATUSES) ||
    payload.agentMessage !== undefined
  ) {
    return false;
  }
  const hasError = payload.error !== null && payload.error !== undefined;
  if (payload.status === "failed" ? !hasError : payload.error !== null) return false;
  if (payload.metadata !== undefined && !isPlainObject(payload.metadata)) return false;
  return isFastToolDetailValid(payload.detail);
}

function isFastToolCallItemValid(item: Record<string, unknown>): boolean {
  if (
    !hasOnlyKeys(item, TOOL_CALL_KEYS) ||
    typeof item.provider !== "string" ||
    item.provider.length === 0 ||
    !isOptionalTurnMetrics(item.turnMetrics)
  ) {
    return false;
  }
  return isFastToolCallPayloadValid(item.item);
}

function isFastTimelineItemValid(item: unknown): boolean {
  if (!isPlainObject(item) || typeof item.kind !== "string" || !isTimelineBaseValid(item)) {
    return false;
  }
  switch (item.kind) {
    case "user_message":
      return (
        hasOnlyKeys(item, USER_MSG_KEYS) &&
        typeof item.text === "string" &&
        isOptionalString(item.clientMessageId) &&
        isOptionalString(item.messageId)
      );
    case "assistant_message":
      return (
        hasOnlyKeys(item, ASSISTANT_MSG_KEYS) &&
        typeof item.text === "string" &&
        isOptionalString(item.messageId) &&
        isOptionalTurnMetrics(item.turnMetrics)
      );
    case "thought":
      return (
        hasOnlyKeys(item, THOUGHT_KEYS) &&
        typeof item.text === "string" &&
        (item.status === "loading" || item.status === "ready")
      );
    case "tool_call":
      return isFastToolCallItemValid(item);
    default:
      // Rare variants (todo_list, notification, compaction, plugin) fall back to Zod.
      return false;
  }
}

export function fastValidateStoredTimeline(parsed: unknown): boolean {
  if (!isPlainObject(parsed) || !hasOnlyKeys(parsed, TIMELINE_KEYS)) return false;
  if (typeof parsed.agentId !== "string" || typeof parsed.hasOlder !== "boolean") return false;
  if (parsed.range !== null) {
    const r = parsed.range;
    if (
      !isPlainObject(r) ||
      !hasOnlyKeys(r, RANGE_KEYS) ||
      typeof r.epoch !== "string" ||
      !isNonNegInt(r.startSeq) ||
      !isNonNegInt(r.endSeq)
    ) {
      return false;
    }
  }
  if (parsed.unsettledTurn !== undefined) {
    const t = parsed.unsettledTurn;
    if (
      !isPlainObject(t) ||
      !hasOnlyKeys(t, UNSETTLED_TURN_KEYS) ||
      !isNullableString(t.turnId) ||
      !isNullableIsoDate(t.startedAt)
    ) {
      return false;
    }
  }
  if (!Array.isArray(parsed.items)) return false;
  for (let i = 0; i < parsed.items.length; i += 1) {
    if (!isFastTimelineItemValid(parsed.items[i])) return false;
  }
  return true;
}

export function fastValidateStoredProject(parsed: unknown): boolean {
  if (!isPlainObject(parsed) || !hasOnlyKeys(parsed, PROJECT_KEYS)) return false;
  return (
    typeof parsed.projectId === "string" &&
    isOptionalString(parsed.projectKey) &&
    typeof parsed.projectDisplayName === "string" &&
    isNullableString(parsed.projectCustomName) &&
    isNullableString(parsed.projectCustomIconRevision) &&
    isOptionalString(parsed.projectIconRevision) &&
    typeof parsed.projectRootPath === "string" &&
    typeof parsed.projectKind === "string" &&
    PROJECT_KINDS.has(parsed.projectKind)
  );
}

const GITHUB_RUNTIME_KEYS = new Set(["featuresEnabled", "pullRequest", "error"]);

function isFastGitHubRuntimeValid(value: unknown): boolean {
  if (value === null) return true;
  if (!isPlainObject(value) || !hasOnlyKeys(value, GITHUB_RUNTIME_KEYS)) return false;
  return (
    typeof value.featuresEnabled === "boolean" &&
    value.pullRequest === null &&
    isNullableString(value.error)
  );
}

function isFastWorkspaceIdentityValid(w: Record<string, unknown>): boolean {
  return (
    isOptionalString(w.parentWorkspaceId) &&
    isNullableIsoDate(w.createdAt) &&
    isNullableIsoDate(w.lastUserMessageAt) &&
    typeof w.id === "string" &&
    typeof w.projectId === "string" &&
    typeof w.projectDisplayName === "string" &&
    isNullableString(w.projectCustomName) &&
    isNullableString(w.projectCustomIconRevision) &&
    typeof w.projectRootPath === "string" &&
    typeof w.workspaceDirectory === "string" &&
    isOptionalString(w.worktreeSlug)
  );
}

function isFastWorkspaceMetaValid(w: Record<string, unknown>): boolean {
  return (
    isMemberOf(w.projectKind, PROJECT_KINDS) &&
    isMemberOf(w.workspaceKind, WORKSPACE_KINDS) &&
    typeof w.background === "boolean" &&
    typeof w.name === "string" &&
    isNullableString(w.title) &&
    isNullableString(w.pinnedAt) &&
    isNullableString(w.snoozedUntil) &&
    isOptionalBool(w.snoozeRequiresAttention) &&
    w.changeRequestSnooze === null &&
    (w.scheduleSnooze === undefined || w.scheduleSnooze === null)
  );
}

function isFastWorkspaceStatusValid(w: Record<string, unknown>): boolean {
  return (
    isPlainObject(w.metadata) &&
    isMemberOf(w.status, WORKSPACE_STATUSES) &&
    isNullableIsoDate(w.statusEnteredAt) &&
    w.activityAt === null &&
    isNullableString(w.archivingAt) &&
    isFastGitHubRuntimeValid(w.githubRuntime) &&
    w.forgeWeb === undefined &&
    isOptionalString(w.forge)
  );
}

function isFastLabelsValid(labels: unknown): boolean {
  if (labels === undefined) return true;
  if (!Array.isArray(labels)) return false;
  return labels.every((label) => typeof label === "string");
}

function isFastDiffStatValid(d: unknown): boolean {
  if (d === null) return true;
  return (
    isPlainObject(d) &&
    typeof d.additions === "number" &&
    typeof d.deletions === "number" &&
    Object.keys(d).length === 2
  );
}

function isFastWorkspaceScriptValid(s: unknown): boolean {
  return (
    isPlainObject(s) &&
    hasOnlyKeys(s, WORKSPACE_SCRIPT_KEYS) &&
    typeof s.scriptName === "string" &&
    isMemberOf(s.type, SCRIPT_TYPES) &&
    typeof s.hostname === "string" &&
    isPositiveIntOrNull(s.port) &&
    isOptionalNullableString(s.localProxyUrl) &&
    isOptionalNullableString(s.publicProxyUrl) &&
    isNullableString(s.proxyUrl) &&
    isMemberOf(s.lifecycle, SCRIPT_LIFECYCLES) &&
    isOptionalMemberOf(s.health, SCRIPT_HEALTHS) &&
    isNullableNumber(s.exitCode) &&
    isNullableString(s.terminalId)
  );
}

function isFastGitRuntimeValid(g: unknown): boolean {
  if (g === undefined || g === null) return true;
  if (
    !isPlainObject(g) ||
    !hasOnlyKeys(g, GIT_RUNTIME_KEYS) ||
    !isOptionalNullableString(g.currentBranch) ||
    !isOptionalNullableString(g.remoteUrl) ||
    !isOptionalBool(g.isPaseoOwnedWorktree) ||
    !isOptionalNullableBool(g.isDirty) ||
    !isOptionalNullableNumber(g.aheadOfOrigin) ||
    !isOptionalNullableNumber(g.behindOfOrigin)
  ) {
    return false;
  }
  if (g.aheadBehind === undefined || g.aheadBehind === null) return true;
  const ab = g.aheadBehind;
  return (
    isPlainObject(ab) &&
    typeof ab.ahead === "number" &&
    typeof ab.behind === "number" &&
    Object.keys(ab).length === 2
  );
}

export function fastValidateStoredWorkspace(parsed: unknown): boolean {
  if (!isPlainObject(parsed) || !hasOnlyKeys(parsed, WORKSPACE_KEYS)) return false;
  return (
    isFastWorkspaceIdentityValid(parsed) &&
    isFastWorkspaceMetaValid(parsed) &&
    isFastWorkspaceStatusValid(parsed) &&
    isFastLabelsValid(parsed.labels) &&
    isFastDiffStatValid(parsed.diffStat) &&
    Array.isArray(parsed.scripts) &&
    parsed.scripts.every(isFastWorkspaceScriptValid) &&
    isFastGitRuntimeValid(parsed.gitRuntime)
  );
}

function isFastAgentTurnValid(t: unknown): boolean {
  if (t === undefined) return true;
  if (!isPlainObject(t)) return false;
  if (t.phase === "idle") return Object.keys(t).length === 1;
  if (t.phase === "open") {
    return (
      isNullableString(t.turnId) && isNullableIsoDate(t.startedAt) && Object.keys(t).length === 3
    );
  }
  return false;
}

function isFastAgentSnapshotIdentityValid(s: Record<string, unknown>): boolean {
  return (
    typeof s.id === "string" &&
    typeof s.provider === "string" &&
    s.provider.length > 0 &&
    typeof s.cwd === "string" &&
    isOptionalString(s.workspaceId) &&
    isNullableString(s.model) &&
    isOptionalNullableString(s.thinkingOptionId) &&
    isIsoDate(s.createdAt) &&
    isIsoDate(s.updatedAt) &&
    isNullableIsoDate(s.lastUserMessageAt)
  );
}

function isFastAgentSnapshotRuntimeValid(s: Record<string, unknown>): boolean {
  return (
    isMemberOf(s.status, AGENT_STATUSES) &&
    s.backgroundWork === undefined &&
    (s.activeTurn === undefined || s.activeTurn === null) &&
    isNullableString(s.currentModeId) &&
    Array.isArray(s.availableModes) &&
    s.availableModes.length === 0 &&
    Array.isArray(s.pendingPermissions) &&
    s.pendingPermissions.length === 0 &&
    s.persistence === null
  );
}

function isFastAgentSnapshotMetaValid(s: Record<string, unknown>): boolean {
  return (
    isOptionalString(s.lastError) &&
    isNullableString(s.title) &&
    isStringRecord(s.labels) &&
    isPlainObject(s.metadata) &&
    isOptionalBool(s.background) &&
    isOptionalBool(s.requiresAttention) &&
    isOptionalMemberOf(s.attentionReason, ATTENTION_REASONS) &&
    (s.attentionTimestamp === undefined || isNullableIsoDate(s.attentionTimestamp)) &&
    (s.archivedAt === undefined || isNullableIsoDate(s.archivedAt))
  );
}

function isFastCapabilitiesValid(c: unknown): boolean {
  return (
    isPlainObject(c) &&
    hasOnlyKeys(c, CAPABILITIES_KEYS) &&
    typeof c.supportsStreaming === "boolean" &&
    typeof c.supportsSessionPersistence === "boolean" &&
    isOptionalBool(c.supportsSessionListing) &&
    typeof c.supportsDynamicModes === "boolean" &&
    typeof c.supportsMcpServers === "boolean" &&
    typeof c.supportsReasoningStream === "boolean" &&
    typeof c.supportsToolInvocations === "boolean" &&
    isOptionalBool(c.supportsRewindConversation) &&
    isOptionalBool(c.supportsRewindFiles) &&
    isOptionalBool(c.supportsRewindBoth)
  );
}

function isFastCheckoutValid(ch: unknown): boolean {
  if (!isPlainObject(ch) || !hasOnlyKeys(ch, CHECKOUT_KEYS) || typeof ch.cwd !== "string") {
    return false;
  }
  if (ch.isGit === false) {
    return (
      ch.currentBranch === null &&
      ch.remoteUrl === null &&
      ch.worktreeRoot === null &&
      ch.isPaseoOwnedWorktree === false &&
      ch.mainRepoRoot === null
    );
  }
  if (ch.isGit !== true) return false;
  return (
    isNullableString(ch.currentBranch) &&
    isNullableString(ch.remoteUrl) &&
    typeof ch.worktreeRoot === "string" &&
    typeof ch.isPaseoOwnedWorktree === "boolean" &&
    (ch.isPaseoOwnedWorktree
      ? typeof ch.mainRepoRoot === "string"
      : isNullableString(ch.mainRepoRoot))
  );
}

function isFastPlacementValid(p: unknown): boolean {
  if (p === null) return true;
  return (
    isPlainObject(p) &&
    hasOnlyKeys(p, PLACEMENT_KEYS) &&
    typeof p.projectKey === "string" &&
    typeof p.projectName === "string" &&
    isOptionalNullableString(p.workspaceName) &&
    isFastCheckoutValid(p.checkout)
  );
}

export function fastValidateStoredAgent(parsed: unknown): boolean {
  if (!isPlainObject(parsed) || !hasOnlyKeys(parsed, AGENT_ROW_KEYS)) return false;
  if (!isIsoDate(parsed.lastActivityAt) || !isFastAgentTurnValid(parsed.turn)) return false;
  const s = parsed.snapshot;
  if (!isPlainObject(s) || !hasOnlyKeys(s, AGENT_SNAPSHOT_KEYS)) return false;
  return (
    isFastAgentSnapshotIdentityValid(s) &&
    isFastAgentSnapshotRuntimeValid(s) &&
    isFastAgentSnapshotMetaValid(s) &&
    isFastCapabilitiesValid(s.capabilities) &&
    isFastPlacementValid(parsed.projectPlacement)
  );
}

const CHECKPOINT_ENVELOPE_KEYS = new Set(["version", "cursors"]);
const CHECKPOINT_CURSORS_KEYS = new Set(["projects", "workspaces", "agents"]);
const DIRECTORY_CURSOR_KEYS = new Set(["generation", "afterSeq"]);

function isFastDirectoryCursorValid(value: unknown): boolean {
  if (value === undefined) return true;
  return (
    isPlainObject(value) &&
    hasOnlyKeys(value, DIRECTORY_CURSOR_KEYS) &&
    typeof value.generation === "string" &&
    isNonNegInt(value.afterSeq)
  );
}

export function fastValidateStoredDirectoryCheckpoint(
  parsed: unknown,
  expectedVersion: number,
): boolean {
  if (!isPlainObject(parsed) || !hasOnlyKeys(parsed, CHECKPOINT_ENVELOPE_KEYS)) return false;
  if (parsed.version !== expectedVersion) return false;
  const cursors = parsed.cursors;
  if (!isPlainObject(cursors) || !hasOnlyKeys(cursors, CHECKPOINT_CURSORS_KEYS)) return false;
  return (
    isFastDirectoryCursorValid(cursors.projects) &&
    isFastDirectoryCursorValid(cursors.workspaces) &&
    isFastDirectoryCursorValid(cursors.agents)
  );
}
