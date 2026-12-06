import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { daemonWsRoutePattern } from "../support/helpers/daemon-port";

test.use({ colorScheme: "light" });

test("shows out-of-date pill in the left sidebar with per-target commits and actions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });

  const updateRequests: string[][] = [];
  let clawsUpdated = false;

  await page.routeWebSocket(daemonWsRoutePattern(), (ws) => {
    const server = ws.connectToServer();

    ws.onMessage((message) => {
      const raw = typeof message === "string" ? message : message.toString("utf8");
      try {
        const envelope = JSON.parse(raw) as {
          type?: string;
          message?: { type?: string; requestId?: string; targets?: string[] };
        };
        if (
          envelope.type === "session" &&
          envelope.message?.type === "daemon.stage.get_freshness.request" &&
          envelope.message.requestId
        ) {
          const targets = [
            {
              id: "ui",
              kind: "desktop_ui",
              label: "Window (UI)",
              stageTarget: "local",
              action: "reload",
              behindCount: 2,
              commits: [
                {
                  sha: "ee86e1e820000000000000000000000000000000",
                  shortSha: "ee86e1e",
                  subject: "feat(app): humanize sidebar schedule cadences",
                },
                {
                  sha: "a0c56d8310000000000000000000000000000000",
                  shortSha: "a0c56d8",
                  subject: "fix(app): adapt model picker helper to v0.18.2",
                },
              ],
            },
            {
              id: "srv-mac",
              kind: "local_daemon",
              label: "Mac",
              stageTarget: "local",
              action: "reload",
              behindCount: 2,
              commits: [
                {
                  sha: "1e0ce17750000000000000000000000000000000",
                  shortSha: "1e0ce17",
                  subject: "fix(plugin): skip unexposed ACP config options",
                },
                {
                  sha: "2e4ea80f50000000000000000000000000000000",
                  shortSha: "2e4ea80",
                  subject: "fix(plugins): defer legacy ask_question fallback",
                },
              ],
            },
            ...(clawsUpdated
              ? []
              : [
                  {
                    id: "srv-claws",
                    kind: "remote_daemon",
                    label: "claws",
                    stageTarget: "claws",
                    action: "update_and_reload",
                    behindCount: 4,
                    commits: [
                      {
                        sha: "1e0ce17750000000000000000000000000000000",
                        shortSha: "1e0ce17",
                        subject: "fix(plugin): skip unexposed ACP config options",
                      },
                      {
                        sha: "2e4ea80f50000000000000000000000000000000",
                        shortSha: "2e4ea80",
                        subject: "fix(plugins): defer legacy ask_question fallback",
                      },
                      {
                        sha: "fb0122b400000000000000000000000000000000",
                        shortSha: "fb0122b",
                        subject: "fix: update ACP deferred reply state",
                      },
                    ],
                  },
                ]),
          ];
          ws.send(
            JSON.stringify({
              type: "session",
              message: {
                type: "daemon.stage.get_freshness.response",
                payload: {
                  requestId: envelope.message.requestId,
                  available: true,
                  headCommit: "1e0ce17750000000000000000000000000000000",
                  headRef: "origin/lg",
                  checkedAt: "2026-12-02T20:00:00.000Z",
                  error: null,
                  targets,
                },
              },
            }),
          );
          return;
        }
        if (
          envelope.type === "session" &&
          envelope.message?.type === "daemon.stage.update.request" &&
          envelope.message.requestId
        ) {
          const requested = envelope.message.targets ?? [];
          updateRequests.push(requested);
          if (requested.includes("claws")) clawsUpdated = true;
          ws.send(
            JSON.stringify({
              type: "session",
              message: {
                type: "daemon.stage.update.response",
                payload: {
                  requestId: envelope.message.requestId,
                  ok: true,
                  error: null,
                  stagedTargets: requested,
                },
              },
            }),
          );
          return;
        }
      } catch {
        // Forward non-JSON frames unchanged.
      }
      server.send(message);
    });

    server.onMessage((message) => {
      const raw = typeof message === "string" ? message : message.toString("utf8");
      try {
        const envelope = JSON.parse(raw) as {
          type?: string;
          message?: {
            type?: string;
            payload?: { status?: string; features?: Record<string, unknown> };
          };
        };
        if (
          envelope.type === "session" &&
          envelope.message?.type === "status" &&
          envelope.message.payload?.status === "server_info"
        ) {
          envelope.message.payload.features = {
            ...envelope.message.payload.features,
            stageFreshness: true,
          };
          ws.send(JSON.stringify(envelope));
          return;
        }
      } catch {
        // Forward non-JSON frames unchanged.
      }
      ws.send(message);
    });
  });

  await gotoAppShell(page);
  const pill = page.getByTestId("out-of-date-pill");
  await expect(pill).toBeVisible();
  await expect(pill).toHaveText("Out of date");

  await pill.hover();
  const card = page.getByTestId("out-of-date-card");
  await expect(card).toBeVisible();

  const pillBox = await pill.boundingBox();
  const cardBox = await card.boundingBox();
  expect(pillBox).not.toBeNull();
  expect(cardBox).not.toBeNull();

  // Both the gap bridge and the card surface opt out of Electron titlebar drag regions.
  const bridge = page.getByTestId("out-of-date-card-bridge");
  await expect(bridge).toBeAttached();
  await expect(bridge).toHaveAttribute("data-window-no-drag", "");
  await expect(card).toHaveAttribute("data-window-no-drag", "");

  // Resting in the gap between the pill and the card keeps the card open past the grace timer.
  const gapY = (pillBox!.y + pillBox!.height + cardBox!.y) / 2;
  await page.mouse.move(pillBox!.x + pillBox!.width / 2, gapY, { steps: 3 });
  await page.waitForTimeout(250);
  await expect(card).toBeVisible();

  // Moving diagonally from the pill toward the right-side Reload button keeps the card open.
  await pill.hover();
  const reloadBox = await card.getByTestId("out-of-date-action-ui").boundingBox();
  expect(reloadBox).not.toBeNull();
  const diagonalX = pillBox!.x + pillBox!.width + 24;
  const diagonalY = pillBox!.y + pillBox!.height - 2;
  await page.mouse.move(diagonalX, diagonalY, { steps: 4 });
  await page.waitForTimeout(250);
  await expect(card).toBeVisible();
  await page.mouse.move(reloadBox!.x + reloadBox!.width / 2, reloadBox!.y + reloadBox!.height / 2, {
    steps: 4,
  });
  await expect(card).toBeVisible();

  await expect(card.getByTestId("out-of-date-target-ui")).toBeVisible();
  await expect(card.getByTestId("out-of-date-target-srv-mac")).toBeVisible();
  await expect(card.getByTestId("out-of-date-target-srv-claws")).toBeVisible();

  await expect(card.getByTestId("out-of-date-action-ui")).toHaveText("Reload");
  await expect(card.getByTestId("out-of-date-action-srv-mac")).toHaveText("Reload");
  await expect(card.getByTestId("out-of-date-action-srv-claws")).toHaveText("Update and reload");
  await expect(card.getByTestId("out-of-date-action-all")).toHaveText("Update and reload all");
  await expect(card.getByText("+1 more commit")).toBeVisible();

  if (process.env.PASEO_CAPTURE_AFTER_SHOT === "1") {
    await expect
      .poll(() =>
        card.evaluate((el) => {
          let node: HTMLElement | null = el as HTMLElement;
          while (node) {
            if (Number.parseFloat(getComputedStyle(node).opacity) < 0.99) return false;
            node = node.parentElement;
          }
          return true;
        }),
      )
      .toBe(true);
    await page.screenshot({ path: "/tmp/out-of-date-after-desktop.png" });
  }

  await card.getByTestId("out-of-date-action-srv-claws").click();
  await expect.poll(() => updateRequests).toEqual([["claws"]]);
  await expect(card.getByTestId("out-of-date-target-srv-claws")).toHaveCount(0);
  await expect(card.getByTestId("out-of-date-action-all")).toHaveText("Reload all");
});
