import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { externalServicesEnabled } from "../../test-utils/external-services.js";

const FAKE_GH_SCRIPT = fileURLToPath(new URL("./fake-github/gh.mjs", import.meta.url));

// Replaces GitHub for the rest of this test file's process: a fake `gh` goes first on PATH and
// git reads and writes github.com URLs in a temp directory, so the test and the daemon it starts
// run their real GitHub code paths against local state. Call it before anything probes `gh`.
// With PASEO_TEST_EXTERNAL_SERVICES=1 it does nothing and the test uses the real GitHub.
export function installFakeGitHub(): void {
  if (externalServicesEnabled()) return;

  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "paseo-fake-github-")));
  process.on("exit", () => rmSync(root, { recursive: true, force: true }));
  const binDir = path.join(root, "bin");
  const reposDir = path.join(root, "repos");
  mkdirSync(binDir);
  mkdirSync(reposDir);

  // The directory is baked into the launcher because the daemon does not pass every variable
  // on to the commands it runs.
  const launcher = path.join(binDir, "gh");
  writeFileSync(
    launcher,
    `#!/bin/sh\nPASEO_FAKE_GITHUB_DIR='${root}' exec '${process.execPath}' '${FAKE_GH_SCRIPT}' "$@"\n`,
  );
  chmodSync(launcher, 0o755);
  process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH ?? ""}`;

  // git appends these to its config, so every github.com remote resolves under reposDir.
  // The second form is the token URL the tests push through.
  const rewrites = [`https://github.com/`, `https://x-access-token:fake-token@github.com/`];
  const first = Number(process.env.GIT_CONFIG_COUNT ?? "0");
  rewrites.forEach((prefix, offset) => {
    process.env[`GIT_CONFIG_KEY_${first + offset}`] = `url.${reposDir}/.insteadOf`;
    process.env[`GIT_CONFIG_VALUE_${first + offset}`] = prefix;
  });
  process.env.GIT_CONFIG_COUNT = String(first + rewrites.length);
}
