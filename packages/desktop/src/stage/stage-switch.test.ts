import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runSwitchSteps } from "./stage-switch";

describe("runSwitchSteps", () => {
  let dir: string;
  let logPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "stage-switch-"));
    logPath = join(dir, "switch.log");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("runs every step in order and logs their output", async () => {
    const result = await runSwitchSteps(
      [
        ["sh", "-c", "echo first"],
        ["sh", "-c", "echo second >&2"],
      ],
      { cwd: dir, logPath },
    );
    expect(result).toEqual({ ok: true, error: null });
    expect(readFileSync(logPath, "utf8")).toBe("first\nsecond\n");
  });

  it("stops at the first failing step and reports its last line", async () => {
    const result = await runSwitchSteps(
      [
        ["sh", "-c", "echo building; echo 'Another run holds the lock' >&2; exit 1"],
        ["sh", "-c", "echo never"],
      ],
      { cwd: dir, logPath },
    );
    expect(result).toEqual({ ok: false, error: "Another run holds the lock" });
    expect(readFileSync(logPath, "utf8")).not.toContain("never");
  });

  it("reports a command that can't start", async () => {
    const result = await runSwitchSteps([["no-such-command-for-stage-switch"]], {
      cwd: dir,
      logPath,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("no-such-command-for-stage-switch");
  });
});
