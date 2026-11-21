import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Makes the home folder this worker's daemons run with, in place of the developer's. The Add
 * project search walks the daemon's home, and fixtures create folders there for it to find, so
 * neither reads nor writes the real one.
 */
export function createE2EUserHome(workerIndex: number): string {
  // Resolved, because the daemon reports real paths and macOS's temp folder is behind a symlink.
  const home = realpathSync(
    mkdtempSync(path.join(tmpdir(), `paseo-e2e-user-home-${workerIndex}-`)),
  );
  // Without a startup file, zsh opens its new-user setup in every terminal a test starts.
  writeFileSync(path.join(home, ".zshrc"), "");
  process.env.E2E_USER_HOME = home;
  return home;
}

/** The home folder of this worker's daemons, where a fixture puts what a home search should find. */
export function e2eUserHome(): string {
  const home = process.env.E2E_USER_HOME;
  if (!home) throw new Error("E2E_USER_HOME is not set. The worker fixture creates it.");
  return home;
}
