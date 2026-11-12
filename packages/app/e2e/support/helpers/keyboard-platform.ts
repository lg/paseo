import type { Page } from "@playwright/test";

/**
 * Makes the page report Linux for both the user agent and `navigator.platform`, so the app
 * picks its non-Mac shortcuts on a macOS host too. A user agent alone leaves `navigator.platform`
 * as the host's. Call it before the app loads.
 */
export async function emulateLinuxKeyboardPlatform(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setUserAgentOverride", {
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    platform: "Linux x86_64",
  });
}
