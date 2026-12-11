import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { externalServicesEnabled } from "./e2e/support/external-services";

// Specs stay off GitHub unless PASEO_TEST_EXTERNAL_SERVICES=1. Each worker puts a GitHub emulator
// ahead of the real gh (installGithubEmulator in e2e/support/helpers/github-fixtures.ts). As a
// second guard, the real gh is logged out: it reads its logins from GH_CONFIG_DIR, and a directory
// that does not exist makes `gh auth status` fail without a network call. Workers and the daemons
// they start inherit it. The emulator never reads it.
if (!externalServicesEnabled()) {
  process.env.GH_CONFIG_DIR = path.join(tmpdir(), "paseo-test-no-gh-login");
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
}

// E2E_METRO_PORT is set dynamically by global-setup.ts after finding a free port
// This allows multiple test runs in parallel across different worktrees
const baseURL =
  process.env.E2E_BASE_URL ?? `http://localhost:${process.env.E2E_METRO_PORT ?? "8081"}`;
const relayDeploymentSpec = "**/relay-deployment-reconnect.real.spec.ts";

// Outside CI Playwright records a video and a trace for every test and throws them away when the
// test passes. E2E_NO_RECORDING=1 turns both off for runs that only need pass or fail, which takes
// about a tenth off a full run. Rerun a failing spec without it to get the recordings.
const recording = process.env.E2E_NO_RECORDING !== "1";

function traceMode(): "off" | "on-first-retry" | "retain-on-failure" {
  if (!recording) return "off";
  return process.env.CI ? "on-first-retry" : "retain-on-failure";
}

function videoMode(): "off" | "on" | "on-first-retry" | "retain-on-failure" {
  if (!recording) return "off";
  if (process.env.E2E_RECORD_VIDEO === "1") return "on";
  if (process.env.CI) return "on-first-retry";
  return "retain-on-failure";
}

const browserProjectUse = {
  ...devices["Desktop Chrome"],
  // Headless Chromium has no WebGL on macOS without SwiftShader, and macOS CoreAudio stalls
  // Web Audio's clock while the screen is locked without a null audio output.
  launchOptions: { args: ["--enable-unsafe-swiftshader", "--disable-audio-output"] },
};

// When E2E_PRIORITIZE_SLOW=1, schedule the longest and custom-workerHash specs ahead of the
// alphabetical browser project so 1-2 minute stragglers and 60s real-time waits start at t=0.
// Large hookless default-workerHash specs run fullyParallel so no single file pins one worker.
const prioritizeSlow = process.env.E2E_PRIORITIZE_SLOW === "1";
const prioritySerialSpecs = [
  "**/plugin-management.spec.ts",
  "**/turn-collapse.spec.ts",
  "**/agent-timeline-scroll-smoothness.spec.ts",
  "**/chat-outline.spec.ts",
  "**/import-session-flow.spec.ts",
  "**/subagent-origin-pane.spec.ts",
  "**/provider-settings-refresh.spec.ts",
  "**/agent-stream-closing-fence.spec.ts",
];
const priorityParallelSpecs = [
  "**/changes-pane.spec.ts",
  "**/agent-message-submission.spec.ts",
  "**/daemon-lifecycle.spec.ts",
  "**/viewed-agent-timelines.spec.ts",
  "**/onboarding.spec.ts",
  "**/composer-diff-stat.spec.ts",
  "**/agent-stream-ui.spec.ts",
  "**/chat-find.spec.ts",
  "**/creation-idempotency.spec.ts",
  "**/file-editing.spec.ts",
  "**/plugin-timeline.spec.ts",
  "**/plugin-composers-by-reference.spec.ts",
  "**/sidebar-workspace-mark-unread.spec.ts",
  "**/agent-skills-settings.spec.ts",
];

export default defineConfig({
  testDir: "./e2e/browser",
  globalSetup: "./e2e/support/global-setup.ts",
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  // Files run concurrently, while each worker owns its daemon state. Keeping a
  // spec on one worker avoids repeating its file-level setup across daemons.
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS ?? (process.env.CI ? "2" : "1")),
  // Workspace packages are already compiled. Tests import them at run time, so
  // on a cold cache every worker transpiles the same files and writes them into
  // Playwright's shared transform cache without locking. A worker that reads an
  // entry mid-write loads an empty module and fails with "does not provide an
  // export named".
  build: { external: ["**/packages/*/dist/**"] },
  retries: process.env.CI ? 1 : 0,
  // E2E_STATIC_DIR serves an exported production build in place of Metro (global-setup.ts). The
  // tests tagged @dev-build need what only the development build has, so that run leaves them out.
  grepInvert: process.env.E2E_STATIC_DIR ? /@dev-build/ : undefined,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: traceMode(),
    screenshot: "only-on-failure",
    video: videoMode(),
  },
  projects: [
    ...(prioritizeSlow
      ? [
          {
            name: "browser-priority-serial",
            testMatch: prioritySerialSpecs,
            fullyParallel: false,
            use: browserProjectUse,
          },
          {
            name: "browser-priority-parallel",
            testMatch: priorityParallelSpecs,
            fullyParallel: true,
            use: browserProjectUse,
          },
        ]
      : []),
    {
      name: "browser",
      testIgnore: [
        "**/*.real.spec.ts",
        ...(prioritizeSlow ? [...prioritySerialSpecs, ...priorityParallelSpecs] : []),
      ],
      use: browserProjectUse,
    },
    {
      name: "real-provider",
      testMatch: ["**/*.real.spec.ts"],
      testIgnore: [relayDeploymentSpec],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "relay-deployment",
      testMatch: [relayDeploymentSpec],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // Note: Metro is started by global-setup.ts on a dynamic port to allow parallel test runs
});
