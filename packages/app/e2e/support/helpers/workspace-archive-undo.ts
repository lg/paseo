import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect } from "../fixtures";
import { daemonWsRoutePattern } from "./daemon-port";
import { getServerId } from "./server-id";
import { expectWorkspaceAbsentFromSidebar } from "./sidebar";

const ARCHIVE_SHORTCUT =
  process.platform === "darwin" ? "Meta+Shift+Backspace" : "Control+Shift+Backspace";

export function workspaceRow(page: Page, workspaceId: string) {
  return page.getByTestId(`sidebar-workspace-row-${getServerId()}:${workspaceId}`);
}

export function rowArchiveButton(page: Page, workspaceId: string) {
  return page.getByTestId(`sidebar-workspace-archive-button-${getServerId()}:${workspaceId}`);
}

export function rowKebab(page: Page, workspaceId: string) {
  return page.getByTestId(`sidebar-workspace-kebab-${getServerId()}:${workspaceId}`);
}

export async function workspaceTitleWidth(page: Page, workspaceId: string): Promise<number> {
  const box = await page
    .getByTestId(`sidebar-workspace-title-${getServerId()}:${workspaceId}`)
    .boundingBox();
  if (!box) throw new Error(`Title of ${workspaceId} is not laid out`);
  return box.width;
}

/** Archives a workspace with its row's hover button and waits for the row to leave the sidebar. */
export async function archiveFromRowButton(page: Page, workspaceId: string): Promise<void> {
  page.once("dialog", (dialog) => void dialog.accept());
  await workspaceRow(page, workspaceId).hover();
  await rowArchiveButton(page, workspaceId).click();
  await expectWorkspaceAbsentFromSidebar(page, workspaceId);
}

export async function pressArchiveShortcut(page: Page): Promise<void> {
  await page.keyboard.press(ARCHIVE_SHORTCUT);
}

export async function expectDirectoryPresence(directory: string, present: boolean): Promise<void> {
  await expect.poll(() => existsSync(directory), { timeout: 30_000 }).toBe(present);
}

export interface HeldArchiveRequest {
  waitForHeld(): Promise<void>;
  /** Sends the held request to the daemon naming a workspace it has no record of, so it refuses. */
  releaseForUnknownWorkspace(workspaceId: string): void;
}

/** Keeps the next archive request from reaching the daemon until the test releases it. */
export async function holdNextArchiveRequest(page: Page): Promise<HeldArchiveRequest> {
  let held: { request: SessionRequest; forward: (raw: string) => void } | null = null;
  await page.routeWebSocket(daemonWsRoutePattern(), (browser) => {
    const server = browser.connectToServer();
    browser.onMessage((message) => {
      const request = parseSessionRequest(message);
      if (!held && request?.type === "archive_workspace_request") {
        held = { request, forward: (raw) => server.send(raw) };
        return;
      }
      server.send(message);
    });
    server.onMessage((message) => browser.send(message));
  });
  return {
    waitForHeld: () => expect.poll(() => held !== null).toBe(true),
    releaseForUnknownWorkspace: (workspaceId) => {
      if (!held) throw new Error("No archive request is held");
      held.forward(JSON.stringify({ type: "session", message: { ...held.request, workspaceId } }));
    },
  };
}

interface SessionRequest {
  type: string;
  requestId: string;
  workspaceId: string;
}

function parseSessionRequest(message: string | Buffer): SessionRequest | null {
  try {
    const envelope = JSON.parse(typeof message === "string" ? message : message.toString("utf8"));
    return envelope?.type === "session" ? envelope.message : null;
  } catch {
    return null;
  }
}

export interface GatedTeardown {
  /** The `paseo.json` config whose worktree teardown parks until released. */
  paseoConfig: Record<string, unknown>;
  expectStarted(): Promise<void>;
  release(): void;
}

/** A worktree teardown that parks an archive mid-flight. */
export function createGatedTeardown(): GatedTeardown {
  const gateDir = mkdtempSync(path.join(tmpdir(), "archive-undo-gate-"));
  const startedPath = path.join(gateDir, "started");
  const releasePath = path.join(gateDir, "release");
  const teardown = `node -e "const fs=require('fs');fs.writeFileSync('${startedPath}','started');const timer=setInterval(()=>{if(fs.existsSync('${releasePath}'))clearInterval(timer)},20)"`;
  return {
    paseoConfig: { worktree: { teardown: [teardown] } },
    expectStarted: () => expectDirectoryPresence(startedPath, true),
    release: () => writeFileSync(releasePath, "release\n"),
  };
}
