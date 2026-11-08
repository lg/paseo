import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DesktopCommandHandler } from "../settings/desktop-settings-commands.js";

// The fork's main checkout, which holds `.lg/cli.ts`, and the log of the last switch.
const CHECKOUT = join(homedir(), "proj", "paseo-lg");
const LOG = join(homedir(), ".paseo-lg", "switch.log");

// `stage` counts a build as head when it matches the local origin/lg ref, so the fetch comes
// first.
const SWITCH_STEPS = [
  ["git", "fetch", "origin", "lg"],
  ["bun", ".lg/cli.ts", "stage", "local", "mobile", "origin/lg"],
];

export interface StageSwitchResult {
  ok: boolean;
  error: string | null;
}

export interface StageSwitchStatus {
  running: boolean;
  error: string | null;
}

// Runs each step in `cwd` once the one before it succeeds, writing their output to `logPath`.
// A failure reports the log's last line, which is where `.lg/cli.ts` prints its error.
export async function runSwitchSteps(
  steps: string[][],
  options: { cwd: string; logPath: string },
): Promise<StageSwitchResult> {
  const log = openSync(options.logPath, "w");
  try {
    for (const [command, ...args] of steps) {
      const code = await new Promise<number | null>((resolve) => {
        const child = spawn(command, args, { cwd: options.cwd, stdio: ["ignore", log, log] });
        child.on("error", () => resolve(null));
        child.on("close", resolve);
      });
      if (code !== 0) {
        const lastLine = readFileSync(options.logPath, "utf8").trim().split("\n").at(-1);
        return { ok: false, error: lastLine || `${command} failed with code ${code}` };
      }
    }
    return { ok: true, error: null };
  } finally {
    closeSync(log);
  }
}

let running: Promise<StageSwitchResult> | null = null;
let lastError: string | null = null;

// Switches this Mac and the iPhone to origin/lg. A call while a switch runs waits for that one, so
// a reloaded window can pick its run back up.
export function createStageSwitchCommandHandlers(): Record<string, DesktopCommandHandler> {
  return {
    stage_switch_to_head: () => {
      running ??= runSwitchSteps(SWITCH_STEPS, { cwd: CHECKOUT, logPath: LOG }).then((result) => {
        running = null;
        lastError = result.error;
        return result;
      });
      return running;
    },
    stage_switch_status: (): StageSwitchStatus => ({ running: running !== null, error: lastError }),
  };
}
