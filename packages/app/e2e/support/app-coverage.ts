import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";

const APP_SCRIPT_PATH = "/_expo/static/js/";

/**
 * With E2E_COVERAGE_DIR set, records which functions of the app's scripts a test ran, as their
 * start offsets in each script. A tool outside the suite turns the offsets into the source files
 * each spec exercises, so a change to app source can pick the specs worth running.
 *
 * Without the variable the test runs untouched.
 */
export async function recordAppCoverage(
  page: Page,
  testInfo: TestInfo,
  runTest: () => Promise<void>,
): Promise<void> {
  const directory = process.env.E2E_COVERAGE_DIR;
  if (!directory) {
    await runTest();
    return;
  }

  const session = await page.context().newCDPSession(page);
  await session.send("Profiler.enable");
  // Ran or not, per function: the cheapest mode, and all the question needs.
  await session.send("Profiler.startPreciseCoverage", { callCount: false, detailed: false });

  await runTest();

  // A test that closed its page leaves nothing to ask.
  const coverage = await session.send("Profiler.takePreciseCoverage").catch(() => null);
  if (!coverage) return;
  const scripts = coverage.result
    .filter((script) => script.url.includes(APP_SCRIPT_PATH))
    .map((script) => ({
      path: new URL(script.url).pathname,
      starts: script.functions
        .filter((fn) => fn.ranges[0].count > 0)
        .map((fn) => fn.ranges[0].startOffset),
    }));
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, `${testInfo.testId}-${testInfo.retry}.json`),
    JSON.stringify({
      spec: path.relative(process.cwd(), testInfo.file),
      status: testInfo.status,
      scripts,
    }),
  );
}
