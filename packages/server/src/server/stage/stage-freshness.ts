import { execFile, spawn } from "node:child_process";
import { access, mkdir, open, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type {
  DaemonStageGetFreshnessResponse,
  DaemonStageUpdateResponse,
  StageFreshnessCommit,
  StageFreshnessTargetInput,
  StageFreshnessTargetStatus,
  StageTargetAction,
  StageTargetKind,
} from "@getpaseo/protocol/messages";

const execFileAsync = promisify(execFile);

const DEFAULT_HEAD_REF = "origin/lg";
const MAX_COMMITS_PER_TARGET = 25;
const FETCH_COOLDOWN_MS = 30_000;

// Pathspecs match `.lg/cli.ts` so a target is only marked out of date when commits
// actually touch code that target runs.
const NOT_TEST_PATHS = [
  ":(exclude,glob)**/*.test.ts",
  ":(exclude,glob)**/*.test.tsx",
  ":(exclude,glob)**/*.test.mjs",
  ":(exclude,glob)packages/cli/tests/**",
  ":(exclude,glob)packages/app/e2e/**",
];

const DAEMON_PATHS = [
  "packages/server",
  "packages/protocol",
  "packages/client",
  "packages/highlight",
  "packages/relay",
  "packages/plugin",
  "plugins",
  "skills",
  ...NOT_TEST_PATHS,
];

const REMOTE_DAEMON_PATHS = [...DAEMON_PATHS, "packages/cli"];

const MAIN_PROCESS_PATHS = ["packages/desktop/src", ...NOT_TEST_PATHS];

const SHARED_UI_PATHS = [
  "packages/app",
  "packages/protocol",
  "packages/client",
  "packages/highlight",
  "packages/relay",
  "packages/plugin",
  "packages/expo-two-way-audio",
  "packages/react-native-enriched-markdown",
  ...NOT_TEST_PATHS,
];

const DESKTOP_UI_PATHS = [...SHARED_UI_PATHS, "packages/desktop/src"];
const LOCAL_STAGE_PATHS = [...new Set([...DESKTOP_UI_PATHS, ...DAEMON_PATHS])];

const DEFAULT_PHONE_PUBLISH_POLL_MS = 500;
const DEFAULT_PHONE_PUBLISH_TIMEOUT_MS = 300_000;

export interface StageFreshnessOptions {
  checkoutDir?: string;
  stateDir?: string;
  headRef?: string;
  /** Skip git fetch even when `fetch: true` is requested (for offline/unit tests). */
  skipFetch?: boolean;
  /** Override known remote names instead of reading `.lg/cli.ts` and `remotes.json`. */
  remoteNames?: readonly string[];
  /** Custom command runner for `runStageUpdate` tests. */
  runSteps?: (
    steps: string[][],
    options: { cwd: string; logPath: string },
  ) => Promise<{ ok: boolean; error: string | null }>;
  /** Overrides for waiting on an in-flight detached phone publish (for unit tests). */
  phonePublishPollMs?: number;
  phonePublishTimeoutMs?: number;
  isPidAlive?: (pid: number) => boolean;
}

interface InstalledRecord {
  commit?: string;
  ref?: string;
  label?: string | null;
}

interface PhoneRecord {
  commit?: string;
  published?: { commit?: string };
}

interface PhonePublishRecord {
  pid?: number;
  commit?: string;
  status?: "running" | "failed";
  error?: string;
}

function resolveCheckoutDir(options?: StageFreshnessOptions): string {
  return (
    options?.checkoutDir ??
    process.env.PASEO_STAGE_CHECKOUT_DIR ??
    join(homedir(), "proj", "paseo-lg")
  );
}

function resolveStateDir(options?: StageFreshnessOptions): string {
  return options?.stateDir ?? process.env.PASEO_STAGE_STATE_DIR ?? join(homedir(), ".paseo-lg");
}

function resolveHeadRef(options?: StageFreshnessOptions): string {
  return options?.headRef ?? DEFAULT_HEAD_REF;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function hasStageCheckout(options?: StageFreshnessOptions): Promise<boolean> {
  return fileExists(join(resolveCheckoutDir(options), ".lg", "cli.ts"));
}

let cachedHasStageCheckout: boolean | null = null;
let stageCheckoutProbe: Promise<boolean> | null = null;

export function primeStageCheckoutAvailability(): Promise<boolean> {
  stageCheckoutProbe ??= hasStageCheckout().then((available) => {
    cachedHasStageCheckout = available;
    return available;
  });
  return stageCheckoutProbe;
}

export function getCachedHasStageCheckout(): boolean {
  if (cachedHasStageCheckout === null) {
    void primeStageCheckoutAvailability();
    return false;
  }
  return cachedHasStageCheckout;
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function parseRemoteNamesFromCli(checkoutDir: string): Promise<string[]> {
  const cliPath = join(checkoutDir, ".lg", "cli.ts");
  try {
    const source = await readFile(cliPath, "utf8");
    const blockMatch = /const REMOTES\b[^=]*=\s*\{([\s\S]*?)\n\};/.exec(source);
    if (!blockMatch?.[1]) return [];
    const names: string[] = [];
    for (const match of blockMatch[1].matchAll(/^\s*([a-zA-Z0-9_-]+)\s*:\s*\{/gm)) {
      if (match[1]) names.push(match[1]);
    }
    return names;
  } catch {
    return [];
  }
}

async function listKnownRemotes(
  checkoutDir: string,
  remotesInstalled: Record<string, InstalledRecord> | null,
  options?: StageFreshnessOptions,
): Promise<string[]> {
  if (options?.remoteNames) return [...options.remoteNames];
  const names = new Set<string>(await parseRemoteNamesFromCli(checkoutDir));
  if (remotesInstalled) {
    for (const key of Object.keys(remotesInstalled)) {
      names.add(key);
    }
  }
  return [...names];
}

function normalizeHostToken(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  return trimmed.split(".")[0] ?? trimmed;
}

export function matchRemoteStageTarget(
  target: Pick<StageFreshnessTargetInput, "hostname" | "label">,
  knownRemotes: readonly string[],
): string | null {
  if (knownRemotes.length === 0) return null;
  const candidates = new Set<string>(
    [
      target.hostname?.trim().toLowerCase() ?? null,
      normalizeHostToken(target.hostname),
      target.label.trim().toLowerCase(),
      normalizeHostToken(target.label),
    ].filter((value): value is string => Boolean(value)),
  );

  for (const remote of knownRemotes) {
    if (candidates.has(remote.toLowerCase())) return remote;
  }
  return null;
}

export function pathspecsForTargetKind(kind: StageTargetKind): string[] {
  switch (kind) {
    case "desktop_ui":
      return DESKTOP_UI_PATHS;
    case "web_ui":
    case "mobile_ui":
      return SHARED_UI_PATHS;
    case "local_daemon":
      return DAEMON_PATHS;
    case "remote_daemon":
      return REMOTE_DAEMON_PATHS;
  }
}

async function runGit(cwd: string, args: string[], timeoutMs = 10_000): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout.trim();
}

async function gitCommitExists(cwd: string, commit: string): Promise<boolean> {
  if (!/^[0-9a-f]{7,40}$/i.test(commit)) return false;
  try {
    await execFileAsync("git", ["cat-file", "-e", `${commit}^{commit}`], {
      cwd,
      timeout: 5_000,
    });
    return true;
  } catch {
    return false;
  }
}

async function countCommitsBetween(
  cwd: string,
  fromCommit: string,
  toCommit: string,
  pathspecs: string[],
): Promise<number> {
  const out = await runGit(cwd, [
    "rev-list",
    "--count",
    `${fromCommit}..${toCommit}`,
    "--",
    ...pathspecs,
  ]);
  const parsed = Number.parseInt(out, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

async function listCommitsBetween(
  cwd: string,
  fromCommit: string,
  toCommit: string,
  pathspecs: string[],
): Promise<StageFreshnessCommit[]> {
  const out = await runGit(cwd, [
    "log",
    `--max-count=${MAX_COMMITS_PER_TARGET}`,
    "--format=%H%x1f%h%x1f%s",
    `${fromCommit}..${toCommit}`,
    "--",
    ...pathspecs,
  ]);
  if (!out) return [];
  const commits: StageFreshnessCommit[] = [];
  for (const line of out.split("\n")) {
    const [sha, shortSha, subject] = line.split("\x1f");
    if (sha && shortSha && subject !== undefined) {
      commits.push({ sha, shortSha, subject });
    }
  }
  return commits;
}

const lastFetchByCheckout = new Map<string, number>();

async function maybeFetchOriginLg(checkoutDir: string): Promise<void> {
  const now = Date.now();
  const last = lastFetchByCheckout.get(checkoutDir) ?? 0;
  if (now - last < FETCH_COOLDOWN_MS) return;
  lastFetchByCheckout.set(checkoutDir, now);
  try {
    await execFileAsync("git", ["fetch", "--quiet", "origin", "lg"], {
      cwd: checkoutDir,
      timeout: 15_000,
    });
  } catch {
    // Stay usable offline using the last fetched origin/lg ref.
  }
}

function resolveStageTargetName(
  target: StageFreshnessTargetInput,
  knownRemotes: readonly string[],
): string | null {
  switch (target.kind) {
    case "desktop_ui":
    case "web_ui":
    case "local_daemon":
      return "local";
    case "mobile_ui":
      return "mobile";
    case "remote_daemon":
      return matchRemoteStageTarget(target, knownRemotes);
  }
}

function resolveInstalledCommitForTarget(
  kind: StageTargetKind,
  stageTarget: string | null,
  installed: InstalledRecord | null,
  phone: PhoneRecord | null,
  remotes: Record<string, InstalledRecord> | null,
): string | null {
  switch (kind) {
    case "desktop_ui":
    case "web_ui":
    case "local_daemon":
      return installed?.commit ?? null;
    case "mobile_ui":
      return phone?.published?.commit ?? phone?.commit ?? null;
    case "remote_daemon":
      return stageTarget ? (remotes?.[stageTarget]?.commit ?? null) : null;
  }
}

function resolveStaleAction(
  installedIsFresh: boolean,
  stageTarget: string | null,
): StageTargetAction {
  if (installedIsFresh) return "reload";
  if (stageTarget) return "update_and_reload";
  return "unknown";
}

interface InspectTargetContext {
  checkoutDir: string;
  headCommit: string;
  installed: InstalledRecord | null;
  phone: PhoneRecord | null;
  remotes: Record<string, InstalledRecord> | null;
  knownRemotes: readonly string[];
}

async function inspectTargetFreshness(
  target: StageFreshnessTargetInput,
  ctx: InspectTargetContext,
): Promise<StageFreshnessTargetStatus> {
  const pathspecs = pathspecsForTargetKind(target.kind);
  const stageTarget = resolveStageTargetName(target, ctx.knownRemotes);
  const installedCommit = resolveInstalledCommitForTarget(
    target.kind,
    stageTarget,
    ctx.installed,
    ctx.phone,
    ctx.remotes,
  );

  const commit = target.commit?.trim() || null;
  const stagedAt = target.stagedAt?.trim() || null;

  // Un-staged dev/test builds have neither commit nor stagedAt: treat as clean so dev mode stays quiet.
  if (!commit && !stagedAt) {
    return {
      id: target.id,
      kind: target.kind,
      label: target.label,
      stageTarget,
      action: "up_to_date",
      behindCount: 0,
      commits: [],
      installedCommit,
    };
  }

  const installedIsFresh =
    installedCommit !== null &&
    (await gitCommitExists(ctx.checkoutDir, installedCommit)) &&
    (await countCommitsBetween(ctx.checkoutDir, installedCommit, ctx.headCommit, pathspecs)) === 0;

  if (!commit || !(await gitCommitExists(ctx.checkoutDir, commit))) {
    return {
      id: target.id,
      kind: target.kind,
      label: target.label,
      stageTarget,
      action: resolveStaleAction(installedIsFresh, stageTarget),
      behindCount: 0,
      commits: [],
      installedCommit,
    };
  }

  const behindCount = await countCommitsBetween(ctx.checkoutDir, commit, ctx.headCommit, pathspecs);
  if (behindCount === 0) {
    return {
      id: target.id,
      kind: target.kind,
      label: target.label,
      stageTarget,
      action: "up_to_date",
      behindCount: 0,
      commits: [],
      installedCommit,
    };
  }

  const commits = await listCommitsBetween(ctx.checkoutDir, commit, ctx.headCommit, pathspecs);
  const requiresDesktopRelaunch =
    target.kind === "desktop_ui"
      ? (await countCommitsBetween(ctx.checkoutDir, commit, ctx.headCommit, MAIN_PROCESS_PATHS)) > 0
      : false;

  return {
    id: target.id,
    kind: target.kind,
    label: target.label,
    stageTarget,
    action: resolveStaleAction(installedIsFresh, stageTarget),
    behindCount,
    commits,
    installedCommit,
    ...(requiresDesktopRelaunch ? { requiresDesktopRelaunch: true } : {}),
  };
}

export async function getStageFreshness(
  input: { targets: StageFreshnessTargetInput[]; fetch?: boolean },
  options?: StageFreshnessOptions,
): Promise<Omit<DaemonStageGetFreshnessResponse["payload"], "requestId">> {
  const checkedAt = new Date().toISOString();
  const checkoutDir = resolveCheckoutDir(options);
  const stateDir = resolveStateDir(options);
  const headRef = resolveHeadRef(options);

  if (!(await hasStageCheckout(options))) {
    return {
      available: false,
      headCommit: null,
      headRef,
      checkedAt,
      error: null,
      targets: [],
    };
  }

  if (input.fetch && !options?.skipFetch) {
    await maybeFetchOriginLg(checkoutDir);
  }

  let headCommit: string;
  try {
    headCommit = await runGit(checkoutDir, ["rev-parse", "--verify", `${headRef}^{commit}`]);
  } catch (error) {
    return {
      available: true,
      headCommit: null,
      headRef,
      checkedAt,
      error: error instanceof Error ? error.message : String(error),
      targets: [],
    };
  }

  const [installed, phone, remotes] = await Promise.all([
    readJsonFile<InstalledRecord>(join(stateDir, "installed.json")),
    readJsonFile<PhoneRecord>(join(stateDir, "phone.json")),
    readJsonFile<Record<string, InstalledRecord>>(join(stateDir, "remotes.json")),
  ]);
  const knownRemotes = await listKnownRemotes(checkoutDir, remotes, options);
  const ctx: InspectTargetContext = {
    checkoutDir,
    headCommit,
    installed,
    phone,
    remotes,
    knownRemotes,
  };

  const targets = await Promise.all(
    input.targets.map((target) => inspectTargetFreshness(target, ctx)),
  );

  return {
    available: true,
    headCommit,
    headRef,
    checkedAt,
    error: null,
    targets,
  };
}

function cleanStageChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.PASEO_HOME;
  delete env.PASEO_AGENT_ID;
  delete env.PASEO_WORKSPACE_ID;
  return env;
}

async function defaultRunStageSteps(
  steps: string[][],
  options: { cwd: string; logPath: string },
): Promise<{ ok: boolean; error: string | null }> {
  await mkdir(dirname(options.logPath), { recursive: true });
  const handle = await open(options.logPath, "w");
  const env = cleanStageChildEnv();
  try {
    for (const [command, ...args] of steps) {
      if (!command) continue;
      const code = await new Promise<number | null>((resolve) => {
        const child = spawn(command, args, {
          cwd: options.cwd,
          env,
          stdio: ["ignore", handle.fd, handle.fd],
        });
        child.on("error", () => resolve(null));
        child.on("close", resolve);
      });
      if (code !== 0) {
        const logText = await readFile(options.logPath, "utf8").catch(() => "");
        const lastLine = logText.trim().split("\n").at(-1);
        return { ok: false, error: lastLine || `${command} failed with code ${code}` };
      }
    }
    return { ok: true, error: null };
  } finally {
    await handle.close();
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForInFlightPhonePublish(
  stateDir: string,
  headCommit: string,
  options?: { pollMs?: number; timeoutMs?: number; isPidAliveFn?: (pid: number) => boolean },
): Promise<PhonePublishRecord | null> {
  const statePath = join(stateDir, "build", "phone-publish.json");
  const pollMs = options?.pollMs ?? DEFAULT_PHONE_PUBLISH_POLL_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_PHONE_PUBLISH_TIMEOUT_MS;
  const checkPid = options?.isPidAliveFn ?? isPidAlive;
  const deadline = Date.now() + timeoutMs;

  let record = await readJsonFile<PhonePublishRecord>(statePath);
  while (
    record?.status === "running" &&
    record.commit === headCommit &&
    typeof record.pid === "number" &&
    checkPid(record.pid) &&
    Date.now() < deadline
  ) {
    await sleep(pollMs);
    record = await readJsonFile<PhonePublishRecord>(statePath);
  }
  return record;
}

async function isStageTargetFreshOnDisk(
  targetName: string,
  ctx: {
    checkoutDir: string;
    headCommit: string;
    installed: InstalledRecord | null;
    phone: PhoneRecord | null;
    remotes: Record<string, InstalledRecord> | null;
  },
): Promise<boolean> {
  let installedCommit: string | null;
  let pathspecs: string[];
  if (targetName === "local") {
    installedCommit = ctx.installed?.commit ?? null;
    pathspecs = LOCAL_STAGE_PATHS;
  } else if (targetName === "mobile") {
    installedCommit = ctx.phone?.published?.commit ?? ctx.phone?.commit ?? null;
    pathspecs = SHARED_UI_PATHS;
  } else {
    installedCommit = ctx.remotes?.[targetName]?.commit ?? null;
    pathspecs = REMOTE_DAEMON_PATHS;
  }

  if (!installedCommit) return false;
  if (!(await gitCommitExists(ctx.checkoutDir, installedCommit))) return false;
  return (
    (await countCommitsBetween(ctx.checkoutDir, installedCommit, ctx.headCommit, pathspecs)) === 0
  );
}

const STAGE_SUCCESS_LINE_PATTERNS = [
  /^Installed /,
  /^Paseo already runs /,
  /^The iPhone already has /,
  /^Published to the iPhone\./,
];

async function extractStageUpdateError(
  logPath: string,
  failedTargets: readonly string[],
  headCommit: string,
  phonePublish: PhonePublishRecord | null,
): Promise<string> {
  if (
    failedTargets.includes("mobile") &&
    phonePublish?.status === "failed" &&
    phonePublish.error?.trim()
  ) {
    return phonePublish.error.trim();
  }

  const logText = await readFile(logPath, "utf8").catch(() => "");
  if (logText.trim()) {
    const rawLines = logText.replace(/\r/g, "").split("\n");
    let startIndex = 0;
    for (let i = rawLines.length - 1; i >= 0; i--) {
      if (/wall clock\s*$/.test(rawLines[i] ?? "")) {
        startIndex = i + 1;
        break;
      }
    }
    let summaryLines = rawLines.slice(startIndex).filter((line) => line.trim().length > 0);
    if (failedTargets.length === 1 && failedTargets[0] === "mobile") {
      const mobileIdx = summaryLines.findIndex((line) => /\b(iPhone|mobile)\b/i.test(line));
      if (mobileIdx >= 0) {
        summaryLines = summaryLines.slice(mobileIdx);
      }
    } else {
      summaryLines = summaryLines.filter(
        (line) => !STAGE_SUCCESS_LINE_PATTERNS.some((pattern) => pattern.test(line.trim())),
      );
    }

    if (summaryLines.length > 0) {
      return summaryLines.slice(0, 12).join("\n");
    }
  }

  return `Failed to update ${failedTargets.join(", ")} to ${headCommit.slice(0, 9)}.`;
}

const activeStageRuns = new Map<
  string,
  Promise<Omit<DaemonStageUpdateResponse["payload"], "requestId">>
>();

export async function runStageUpdate(
  input: { targets: string[]; ref?: string },
  options?: StageFreshnessOptions,
): Promise<Omit<DaemonStageUpdateResponse["payload"], "requestId">> {
  const checkoutDir = resolveCheckoutDir(options);
  const stateDir = resolveStateDir(options);
  const ref = input.ref?.trim() || resolveHeadRef(options);

  if (!(await hasStageCheckout(options))) {
    return { ok: false, error: "Stage checkout not found on this host.", stagedTargets: [] };
  }

  const remotes = await readJsonFile<Record<string, InstalledRecord>>(
    join(stateDir, "remotes.json"),
  );
  const allowedTargets = new Set<string>([
    "local",
    "mobile",
    ...(await listKnownRemotes(checkoutDir, remotes, options)),
  ]);
  const requestedTargets = [...new Set(input.targets.map((target) => target.trim()))].filter(
    Boolean,
  );
  if (requestedTargets.length === 0) {
    return { ok: false, error: "No stage targets specified.", stagedTargets: [] };
  }
  const invalid = requestedTargets.filter((target) => !allowedTargets.has(target));
  if (invalid.length > 0) {
    return {
      ok: false,
      error: `Unknown stage target(s): ${invalid.join(", ")}`,
      stagedTargets: [],
    };
  }

  // Only allow safe git ref names (e.g. origin/lg, lg, commit SHAs, branch names).
  if (!/^[a-zA-Z0-9._/@-]+$/.test(ref) || ref.startsWith("-")) {
    return { ok: false, error: `Invalid git ref: ${ref}`, stagedTargets: [] };
  }

  const dedupeKey = `${checkoutDir}::${ref}::${[...requestedTargets].sort().join(",")}`;
  const existing = activeStageRuns.get(dedupeKey);
  if (existing) return existing;

  const runner = options?.runSteps ?? defaultRunStageSteps;
  const steps: string[][] = [];
  if (!options?.skipFetch && ref === DEFAULT_HEAD_REF) {
    steps.push(["git", "fetch", "origin", "lg"]);
  }
  steps.push(["bun", ".lg/cli.ts", "stage", ...requestedTargets, ref, "--wait"]);

  const logPath = join(stateDir, "stage-update.log");
  const runPromise = runner(steps, {
    cwd: checkoutDir,
    logPath,
  })
    .then(async (result) => {
      if (!result.ok) {
        return { ok: false, error: result.error, stagedTargets: [] };
      }

      let headCommit: string;
      try {
        headCommit = await runGit(checkoutDir, ["rev-parse", "--verify", `${ref}^{commit}`]);
      } catch {
        return { ok: true, error: null, stagedTargets: requestedTargets };
      }

      let phonePublish: PhonePublishRecord | null = null;
      if (requestedTargets.includes("mobile")) {
        phonePublish = await waitForInFlightPhonePublish(stateDir, headCommit, {
          pollMs: options?.phonePublishPollMs,
          timeoutMs: options?.phonePublishTimeoutMs,
          isPidAliveFn: options?.isPidAlive,
        });
      }

      const [latestInstalled, latestPhone, latestRemotes] = await Promise.all([
        readJsonFile<InstalledRecord>(join(stateDir, "installed.json")),
        readJsonFile<PhoneRecord>(join(stateDir, "phone.json")),
        readJsonFile<Record<string, InstalledRecord>>(join(stateDir, "remotes.json")),
      ]);

      const verifyCtx = {
        checkoutDir,
        headCommit,
        installed: latestInstalled,
        phone: latestPhone,
        remotes: latestRemotes,
      };

      const stagedTargets: string[] = [];
      const failedTargets: string[] = [];
      for (const target of requestedTargets) {
        if (await isStageTargetFreshOnDisk(target, verifyCtx)) {
          stagedTargets.push(target);
        } else {
          failedTargets.push(target);
        }
      }

      if (failedTargets.length === 0) {
        return { ok: true, error: null, stagedTargets };
      }

      const error = await extractStageUpdateError(logPath, failedTargets, headCommit, phonePublish);
      return { ok: false, error, stagedTargets };
    })
    .finally(() => {
      activeStageRuns.delete(dedupeKey);
    });

  activeStageRuns.set(dedupeKey, runPromise);
  return runPromise;
}
